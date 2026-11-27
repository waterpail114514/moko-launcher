import { isIP } from 'node:net'
import { domainToASCII } from 'node:url'
import { createHash } from 'node:crypto'
import { validateRelativePath } from './filePath'
import type { Loader, MultiplayerFile, MultiplayerFileSource, MultiplayerRelease, ServerCard } from './types'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('联机清单格式无效')
  return value as Record<string, unknown>
}

function field(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value))
    throw new Error(`${label}格式无效`)
  return value.trim()
}

function version(value: unknown, label: string): string {
  const result = field(value, label, 120)
  if (!/^[\w.+-]+$/.test(result)) throw new Error(`${label}格式无效`)
  return result
}

export function httpsUrl(value: unknown): string {
  const url = new URL(field(value, '链接', 2048))
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('联机清单和下载链接需要使用 HTTPS')
  return url.href
}

export function serverAddress(input: unknown): { host: string; port?: number; value: string } {
  const address = field(input, '服务器地址', 280)
  let host = address,
    port: number | undefined
  const withPort = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(address)
  if (withPort) {
    host = withPort[1]
    port = Number(withPort[2])
    if (port < 1 || port > 65535) throw new Error('服务器端口需要在 1–65535 之间')
  }
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  const ip = isIP(host)
  if (!ip) {
    if (/[\\/@?#:%\s]/.test(host)) throw new Error('请输入服务器域名或 IP')
    host = domainToASCII(host).toLowerCase().replace(/\.$/, '')
    if (
      !host ||
      host.length > 253 ||
      !host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    )
      throw new Error('请输入服务器域名或 IP')
  }
  return { host, port, value: (ip === 6 ? `[${host}]` : host) + (port ? `:${port}` : '') }
}

export function parseServerCard(value: unknown): ServerCard {
  const raw = object(value)
  if (raw.schemaVersion !== 1) throw new Error('服务器卡片版本不受支持')
  const loader = raw.loader
  if (
    loader !== undefined &&
    (typeof loader !== 'string' || !['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'].includes(loader))
  )
    throw new Error('加载器类型无效')
  if (raw.loaderVersion !== undefined && (!loader || loader === 'vanilla'))
    throw new Error('加载器版本需要对应模组加载器')
  let compatibleVersions: string[] | undefined
  if (raw.compatibleVersions !== undefined) {
    if (!Array.isArray(raw.compatibleVersions) || raw.compatibleVersions.length > 100)
      throw new Error('兼容游戏版本列表无效')
    compatibleVersions = [...new Set(raw.compatibleVersions.map((item) => version(item, '兼容游戏版本')))]
  }
  const software = raw.software === undefined ? undefined : object(raw.software)
  return {
    schemaVersion: 1,
    id: version(raw.id, '服务器 ID'),
    name: field(raw.name, '服务器名称', 80),
    address: serverAddress(raw.address).value,
    ...(raw.releaseUrl ? { releaseUrl: httpsUrl(raw.releaseUrl) } : {}),
    ...(raw.description ? { description: field(raw.description, '简介', 500) } : {}),
    ...(raw.minecraft !== undefined ? { minecraft: version(raw.minecraft, 'Minecraft 版本') } : {}),
    ...(compatibleVersions ? { compatibleVersions } : {}),
    ...(loader !== undefined ? { loader: loader as Loader } : {}),
    ...(raw.loaderVersion !== undefined ? { loaderVersion: version(raw.loaderVersion, '加载器版本') } : {}),
    ...(software
      ? {
          software: {
            name: field(software.name, '服务端类型', 60),
            ...(software.version !== undefined ? { version: field(software.version, '服务端版本', 120) } : {})
          }
        }
      : {})
  }
}

function numericId(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) <= 0) throw new Error('CurseForge 文件编号无效')
  return Number(value)
}

export function parseMultiplayerFile(value: unknown): MultiplayerFile {
  const raw = object(value),
    origin = object(raw.source)
  let source: MultiplayerFileSource
  switch (origin.provider) {
    case 'modrinth':
      source = {
        provider: 'modrinth',
        projectId: version(origin.projectId, '项目 ID'),
        versionId: version(origin.versionId, '版本 ID')
      }
      break
    case 'curseforge':
      source = {
        provider: 'curseforge',
        projectId: numericId(origin.projectId),
        fileId: numericId(origin.fileId)
      }
      break
    case 'https':
      source = { provider: 'https', url: httpsUrl(origin.url) }
      break
    case 'modmind':
      if (origin.artifact !== undefined) validateRelativePath(field(origin.artifact, '作品成品路径', 240))
      source = {
        provider: 'modmind',
        projectId: version(origin.projectId, '项目 ID'),
        fileId: version(origin.fileId, '文件 ID'),
        ...(origin.artifact !== undefined ? { artifact: field(origin.artifact, '作品成品路径', 240) } : {})
      }
      break
    default:
      throw new Error('文件来源不受支持')
  }
  const target = field(raw.path, '文件路径', 240)
  validateRelativePath(target)
  if (/[<>"|?*]/.test(target)) throw new Error('文件路径格式无效')
  const file: MultiplayerFile = { path: target, source }
  if (raw.requires !== undefined) {
    if (!Array.isArray(raw.requires) || raw.requires.length > 200) throw new Error('模组依赖清单格式无效')
    file.requires = [...new Set(raw.requires.map((value) => field(value, '依赖路径', 240)))]
  }
  for (const [key, length] of [
    ['sha512', 128],
    ['sha256', 64],
    ['sha1', 40]
  ] as const) {
    if (raw[key] === undefined) continue
    const hash = field(raw[key], '校验值', length).toLowerCase()
    if (hash.length !== length || !/^[0-9a-f]+$/.test(hash)) throw new Error('校验值格式无效')
    file[key] = hash
  }
  if (!file.sha512 && !file.sha256 && !file.sha1) throw new Error(`${target} 缺少文件校验值`)
  return file
}

export function parseRelease(value: unknown): MultiplayerRelease {
  const raw = object(value)
  if (raw.schemaVersion !== 1) throw new Error('整合包清单版本不受支持')
  const loader = raw.loader
  if (
    loader !== 'vanilla' &&
    loader !== 'fabric' &&
    loader !== 'forge' &&
    loader !== 'neoforge' &&
    loader !== 'quilt'
  )
    throw new Error('加载器类型无效')
  const seen = new Set<string>()
  const files = (key: string, mods: boolean) => {
    const list = raw[key] ?? []
    if (!Array.isArray(list) || list.length > 2500) throw new Error('整合包文件列表格式无效')
    return list.map((item) => {
      const file = parseMultiplayerFile(item)
      const key = file.path.toLowerCase()
      const valid = mods
        ? /^mods\/[^/]+\.jar$/i.test(file.path)
        : /^(config|defaultconfigs|kubejs|scripts|resourcepacks|shaderpacks)\//.test(file.path) ||
          file.path === 'options.txt'
      if (!valid || seen.has(key)) throw new Error(`联机清单包含无效或重复的文件路径 ${file.path}`)
      if (!mods && file.requires?.length) throw new Error('依赖关系只能在模组之间声明')
      seen.add(key)
      return file
    })
  }
  const release: MultiplayerRelease = {
    schemaVersion: 1,
    releaseId: version(raw.releaseId, '发行版本'),
    minecraft: version(raw.minecraft, 'Minecraft 版本'),
    loader,
    loaderVersion: loader === 'vanilla' ? undefined : version(raw.loaderVersion, '加载器版本'),
    requiredMods: files('requiredMods', true),
    optionalMods: files('optionalMods', true),
    requiredFiles: files('requiredFiles', false),
    optionalFiles: files('optionalFiles', false)
  }
  if (raw.clientPack !== undefined) {
    const pack = object(raw.clientPack)
    if (pack.mode !== 'required' && pack.mode !== 'optional') throw new Error('整合包安装要求无效')
    const file = parseMultiplayerFile(pack.file)
    if (!/^[^/]+\.(?:mrpack|zip)$/i.test(file.path) || file.requires?.length)
      throw new Error('完整客户端包需要 .mrpack 或 ZIP 文件，依赖请列入模组清单')
    release.clientPack = { mode: pack.mode, file }
  }
  const modPaths = new Set([...release.requiredMods, ...release.optionalMods].map((file) => file.path))
  for (const file of [...release.requiredMods, ...release.optionalMods])
    if (file.requires?.some((dependency) => !modPaths.has(dependency)))
      throw new Error(`${file.path} 的依赖未列入清单`)
  return release
}

export function selectedReleaseFiles(release: MultiplayerRelease, selected: string[]): MultiplayerFile[] {
  const optional = [...release.optionalMods, ...release.optionalFiles]
  const byPath = new Map(
    [...release.requiredMods, ...release.requiredFiles, ...optional].map((file) => [file.path, file])
  )
  const paths = new Set([...release.requiredMods, ...release.requiredFiles].map((file) => file.path))
  for (const item of selected) {
    if (!optional.some((file) => file.path === item)) throw new Error('可选内容已变化，请重新选择')
    paths.add(item)
  }
  for (const file of paths) for (const dependency of byPath.get(file)?.requires ?? []) paths.add(dependency)
  return [...paths].map((file) => byPath.get(file)!)
}

export function fileHash(file: MultiplayerFile) {
  if (file.sha512) return { algorithm: 'sha512' as const, value: file.sha512 }
  if (file.sha256) return { algorithm: 'sha256' as const, value: file.sha256 }
  return { algorithm: 'sha1' as const, value: file.sha1! }
}

export function releaseKey(release: MultiplayerRelease): string {
  return createHash('sha256').update(JSON.stringify(release)).digest('hex')
}

export function matchesRuntime(
  item: { minecraft: string; loader: Loader; loaderVersion?: string },
  release: MultiplayerRelease
) {
  return (
    item.minecraft === release.minecraft &&
    item.loader === release.loader &&
    (release.loader === 'vanilla' || item.loaderVersion === release.loaderVersion)
  )
}
