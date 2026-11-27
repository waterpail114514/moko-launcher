import { promises as fs } from 'node:fs'
import path from 'node:path'
import { Version, type ResolvedVersion } from '@xmcl/core'
import type { Loader } from '../shared/types'
import { within, noLinks } from './storage'
import { zipJson } from './archive'

export interface LocalGameVersion {
  id: string
  game: string
  loader: Loader
  loaderVersion?: string
  isolated: boolean
  contentRoot: string
}
export const localVersionKey = (root: string, version: string) => {
  const absolute = path.resolve(root)
  return (process.platform === 'win32' ? absolute.toLowerCase() : absolute) + '\0' + version
}
const contentEntries = [
  'mods',
  'config',
  'saves',
  'resourcepacks',
  'shaderpacks',
  'screenshots',
  'options.txt',
  'optionsof.txt',
  'servers.dat'
]
export { contentEntries }

function validName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 180 &&
    !/[\x00-\x1f/\\:*?"<>|]/.test(value) &&
    !/[. ]$/.test(value) &&
    value !== '.' &&
    value !== '..'
  )
}
async function isDirectory(value: string) {
  return (await fs.stat(value).catch(() => null))?.isDirectory() === true
}
export async function locateGame(directory: string): Promise<{ root: string; preferredVersion?: string }> {
  const selected = await fs.realpath(directory)
  if (await isDirectory(path.join(selected, 'versions'))) return { root: selected }
  if (await isDirectory(path.join(selected, '.minecraft/versions')))
    return { root: path.join(selected, '.minecraft') }
  if (path.basename(selected).toLowerCase() === 'versions') return { root: path.dirname(selected) }
  if (path.basename(path.dirname(selected)).toLowerCase() === 'versions')
    return { root: path.dirname(path.dirname(selected)), preferredVersion: path.basename(selected) }
  const found: string[] = []
  for (const child of (await fs.readdir(selected, { withFileTypes: true })).slice(0, 80)) {
    if (!child.isDirectory() || child.isSymbolicLink() || child.name.startsWith('.')) continue
    const folder = path.join(selected, child.name)
    if (await isDirectory(path.join(folder, '.minecraft/versions')))
      found.push(path.join(folder, '.minecraft'))
    else if (await isDirectory(path.join(folder, 'versions'))) found.push(folder)
  }
  if (found.length === 1) return { root: found[0] }
  if (found.length > 1) throw new Error('此文件夹内有多个游戏目录，请选择要导入的 .minecraft 文件夹')
  throw new Error('没有找到 versions 目录，请选择 .minecraft、启动器文件夹或具体版本文件夹')
}

async function metadata(root: string, id: string): Promise<any> {
  if (!validName(id)) throw new Error('版本目录名称含无效路径字符')
  const directory = within(root, `versions/${id}`)
  await noLinks(root, directory)
  const read = async (name: string) => {
    const file = within(directory, name)
    await noLinks(root, file)
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > 8 * 1024 ** 2) throw new Error('版本描述文件过大或格式无效')
    const value = JSON.parse(await fs.readFile(file, 'utf8'))
    if (
      !value ||
      typeof value !== 'object' ||
      (typeof value.mainClass !== 'string' && typeof value.inheritsFrom !== 'string')
    )
      throw new Error('缺少游戏版本描述')
    return value
  }
  try {
    return await read(id + '.json')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const candidates: any[] = []
  for (const file of (await fs.readdir(directory, { withFileTypes: true }))
    .filter((e) => e.isFile() && e.name.endsWith('.json'))
    .slice(0, 40)) {
    try {
      const value = await read(file.name)
      candidates.push(value)
    } catch {
      /* Ignore user caches and unrelated JSON. */
    }
  }
  const matching = candidates.filter((value) => value.id === id)
  if (matching.length === 1) return matching[0]
  if (candidates.length === 1) return candidates[0]
  throw new Error(
    candidates.length
      ? '目录内有多个游戏描述文件，请保留与版本文件夹同名的 JSON'
      : '没有找到有效的游戏版本 JSON'
  )
}
async function hierarchy(root: string, id: string) {
  const chain: { id: string; data: any }[] = [],
    visited = new Set<string>()
  let current: string | undefined = id
  while (current) {
    if (visited.has(current) || chain.length >= 32) throw new Error('游戏版本继承存在循环或层级过多')
    visited.add(current)
    const data = await metadata(root, current)
    chain.push({ id: current, data })
    current = data.inheritsFrom
  }
  return chain
}
function argument(data: any, name: string): string | undefined {
  const args = Array.isArray(data.arguments?.game)
    ? data.arguments.game
    : typeof data.minecraftArguments === 'string'
      ? data.minecraftArguments.split(/\s+/)
      : []
  const index = args.indexOf(name)
  return index >= 0 && typeof args[index + 1] === 'string' ? args[index + 1] : undefined
}
function details(chain: { id: string; data: any }[]) {
  const names = chain.flatMap(({ data }) => (data.libraries ?? []).map((lib: any) => String(lib.name ?? '')))
  const coordinate = (pattern: RegExp) => names.map((name) => pattern.exec(name)?.[1]).find(Boolean)
  const arg = (key: string) => chain.map(({ data }) => argument(data, key)).find(Boolean)
  const loader: Loader =
    names.some((n) => /^net\.neoforged(?:[.:])/.test(n)) || arg('--fml.neoForgeVersion')
      ? 'neoforge'
      : names.some((n) => /^net\.minecraftforge:/.test(n)) || arg('--fml.forgeVersion')
        ? 'forge'
        : names.some((n) => /^org\.quiltmc:quilt-loader:/.test(n))
          ? 'quilt'
          : names.some((n) => /^net\.fabricmc:fabric-loader:/.test(n))
            ? 'fabric'
            : 'vanilla'
  const forge = coordinate(/^net\.minecraftforge:(?:forge|fmlloader):([^:]+)/)
  const loaderVersion =
    loader === 'fabric'
      ? coordinate(/^net\.fabricmc:fabric-loader:([^:]+)/)
      : loader === 'quilt'
        ? coordinate(/^org\.quiltmc:quilt-loader:([^:]+)/)
        : loader === 'neoforge'
          ? (arg('--fml.neoForgeVersion') ?? coordinate(/^net\.neoforged:neoforge:([^:]+)/))
          : loader === 'forge'
            ? (arg('--fml.forgeVersion') ?? forge?.replace(/^[^-]+-/, ''))
            : undefined
  const base = chain[chain.length - 1]
  const game = [
    base.data.clientVersion,
    base.data._minecraftVersion,
    ...chain.flatMap(({ data }) => [data.clientVersion, data._minecraftVersion]),
    arg('--fml.mcVersion'),
    coordinate(/^net\.fabricmc:intermediary:([^:]+)/),
    forge?.split('-')[0],
    base.data.id
  ].find(
    (value) =>
      typeof value === 'string' &&
      /^(?:\d+\.\d+(?:\.\d+)?(?:[-_][A-Za-z0-9._+-]+)?|\d{2}w\d{2}[a-z]|[ab]\d+(?:\.\d+)+)$/.test(value)
  ) as string | undefined
  return { game, loader, loaderVersion }
}

export async function resolveLocalVersion(
  root: string,
  id: string
): Promise<{
  version: ResolvedVersion
  game: string
  loader: Loader
  loaderVersion?: string
  clientJar: string
}> {
  const chain = await hierarchy(root, id),
    info = details(chain)
  const version = Version.resolve(
    root,
    chain.map((item) => Version.normalizeVersionJson(JSON.stringify({ ...item.data, id: item.id }), root))
  )
  const jarIds = [
    ...chain.map((item) => item.data.jar).filter(validName),
    ...[...chain].reverse().map((item) => item.id),
    info.game
  ].filter(validName)
  let clientJar = '',
    jarId = ''
  for (const name of new Set(jarIds)) {
    const file = within(root, `versions/${name}/${name}.jar`)
    await noLinks(root, file)
    const stat = await fs.stat(file).catch(() => null)
    if (stat?.isFile() && stat.size > 0) {
      clientJar = file
      jarId = name
      break
    }
  }
  if (!clientJar) throw new Error(`“${id}”缺少游戏 JAR，请先在原启动器中修复这个版本`)
  let game = info.game
  if (!game) {
    const embedded = await zipJson(clientJar, 'version.json').catch(() => null)
    if (typeof embedded?.id === 'string' && /^[A-Za-z0-9_.+\-]{1,80}$/.test(embedded.id)) game = embedded.id
  }
  if (!game) throw new Error(`“${id}”缺少真实 Minecraft 版本信息，请先在原启动器修复版本描述`)
  // XMCL uses this field for both the client JAR path and ${version_name}.
  // Java selection and instance compatibility continue to use the real `game` above.
  version.minecraftVersion = jarId
  return { ...info, game, version, clientJar }
}

export async function inspectLocalVersion(root: string, id: string): Promise<LocalGameVersion> {
  const resolved = await resolveLocalVersion(root, id),
    directory = within(root, `versions/${id}`)
  const setup = await fs.readFile(path.join(directory, 'PCL/Setup.ini'), 'utf8').catch(() => '')
  const explicit = /^VersionArgumentIndieV2\s*[:=]\s*(True|False)\s*$/im.exec(setup)?.[1].toLowerCase()
  let isolated = explicit === 'true'
  if (!explicit)
    for (const entry of contentEntries) {
      if (await fs.lstat(path.join(directory, entry)).catch(() => null)) {
        isolated = true
        break
      }
    }
  return {
    id,
    game: resolved.game,
    loader: resolved.loader,
    loaderVersion: resolved.loaderVersion,
    isolated,
    contentRoot: isolated ? directory : root
  }
}

export async function inspectLocalGame(directory: string) {
  const { root, preferredVersion } = await locateGame(directory),
    versions: LocalGameVersion[] = []
  for (const entry of (await fs.readdir(path.join(root, 'versions'), { withFileTypes: true })).slice(
    0,
    1000
  )) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !validName(entry.name)) continue
    try {
      versions.push(await inspectLocalVersion(root, entry.name))
    } catch {
      /* A partial install must not hide other usable versions. */
    }
  }
  if (preferredVersion && !versions.some((version) => version.id === preferredVersion))
    await inspectLocalVersion(root, preferredVersion)
  return { root, preferredVersion, versions }
}
