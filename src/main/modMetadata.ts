import { parse as parseToml } from 'smol-toml'
import { promises as fs } from 'node:fs'
import type { ContentFile } from '../shared/types'
import { walkZip, readEntry } from './archive'

type Metadata = Pick<
  ContentFile,
  | 'title'
  | 'version'
  | 'description'
  | 'authors'
  | 'modIds'
  | 'dependencies'
  | 'minecraftRequirements'
  | 'icon'
  | 'metadataError'
>
const cache = new Map<string, { signature: string; metadata: Metadata }>()
const requirements = (value: unknown): string[] | undefined => {
  const values = (Array.isArray(value) ? value : [value])
    .filter((v): v is string => typeof v === 'string' && v.length <= 240)
    .slice(0, 24)
  return values.length ? values : undefined
}
const clean = (value: unknown, limit = 240): string | undefined =>
  typeof value === 'string'
    ? value
        .replace(/[\u0000-\u0008\u000b-\u001f]/g, '')
        .trim()
        .slice(0, limit) || undefined
    : undefined

/** Reads descriptors only. Mod classes, scripts and bundled code are never executed. */
export async function readModMetadata(file: string): Promise<Metadata> {
  const info = await fs.stat(file),
    signature = `${info.size}:${info.mtimeMs}`
  const previous = cache.get(file)
  if (previous?.signature === signature) return previous.metadata
  let metadata: Metadata = {}
  try {
    const descriptors = new Map<string, string>()
    const wanted = new Set([
      'fabric.mod.json',
      'quilt.mod.json',
      'META-INF/mods.toml',
      'META-INF/neoforge.mods.toml',
      'mcmod.info',
      'META-INF/MANIFEST.MF'
    ])
    await walkZip(file, async (zip, entry) => {
      if (wanted.has(entry.fileName))
        descriptors.set(entry.fileName, (await readEntry(zip, entry, 1024 ** 2)).toString('utf8'))
    })
    let iconPath: string | undefined
    if (descriptors.has('fabric.mod.json') || descriptors.has('quilt.mod.json')) {
      const quilt = !descriptors.has('fabric.mod.json')
      const json = JSON.parse(descriptors.get(quilt ? 'quilt.mod.json' : 'fabric.mod.json')!)
      const mod = quilt ? json.quilt_loader : json,
        details = quilt ? (mod.metadata ?? {}) : mod
      const authors = details.authors ?? Object.keys(details.contributors ?? {})
      metadata = {
        title: clean(details.name ?? mod.id),
        version: clean(mod.version),
        description: clean(details.description, 1200),
        minecraftRequirements: requirements(
          quilt
            ? Array.isArray(mod.depends)
              ? mod.depends.find((v: any) => v?.id === 'minecraft')?.versions
              : undefined
            : mod.depends?.minecraft
        ),
        authors: Array.isArray(authors)
          ? authors
              .map((x: any) => clean(typeof x === 'string' ? x : x?.name))
              .filter(Boolean)
              .slice(0, 20)
              .join(', ')
          : undefined,
        modIds: [
          clean(mod.id),
          ...(Array.isArray(mod.provides)
            ? mod.provides.map((x: any) => clean(typeof x === 'string' ? x : x?.id))
            : [])
        ].filter((x): x is string => Boolean(x)),
        dependencies: quilt
          ? Array.isArray(mod.depends)
            ? mod.depends
                .map((x: any) => clean(x?.id))
                .filter((x: string | undefined): x is string => Boolean(x))
            : []
          : Object.keys(mod.depends ?? {}).slice(0, 80)
      }
      const icon = details.icon
      iconPath =
        typeof icon === 'string'
          ? icon
          : typeof icon === 'object' && icon
            ? (Object.values(icon).find((x) => typeof x === 'string') as string | undefined)
            : undefined
    } else if (descriptors.has('META-INF/neoforge.mods.toml') || descriptors.has('META-INF/mods.toml')) {
      const data: any = parseToml(
        descriptors.get('META-INF/neoforge.mods.toml') ?? descriptors.get('META-INF/mods.toml')!
      )
      const mods = Array.isArray(data.mods) ? data.mods : [],
        first = mods[0] ?? {}
      const manifestVersion = /^Implementation-Version:\s*(.+)$/m
        .exec(descriptors.get('META-INF/MANIFEST.MF') ?? '')?.[1]
        ?.trim()
      metadata = {
        title: clean(first.displayName ?? first.modId),
        version: clean(first.version === '${file.jarVersion}' ? manifestVersion : first.version),
        description: clean(first.description, 1200),
        minecraftRequirements: requirements(
          Object.values(data.dependencies ?? {}).flatMap((rows: any) =>
            Array.isArray(rows) ? rows.filter((v) => v.modId === 'minecraft').map((v) => v.versionRange) : []
          )
        ),
        authors: clean(first.authors),
        modIds: mods
          .map((x: any) => clean(x.modId))
          .filter((x: string | undefined): x is string => Boolean(x)),
        dependencies: [
          ...new Set<string>(
            Object.values(data.dependencies ?? {}).flatMap((rows: any) =>
              Array.isArray(rows)
                ? rows
                    .filter((x) => x.mandatory || x.type === 'required')
                    .map((x) => clean(x.modId))
                    .filter((value): value is string => Boolean(value))
                : []
            )
          )
        ]
      }
      iconPath = typeof first.logoFile === 'string' ? first.logoFile : undefined
    } else if (descriptors.has('mcmod.info')) {
      const data = JSON.parse(descriptors.get('mcmod.info')!),
        mod = (Array.isArray(data) ? data : data.modList)?.[0]
      if (mod) {
        metadata = {
          title: clean(mod.name ?? mod.modid),
          version: clean(mod.version),
          description: clean(mod.description, 1200),
          minecraftRequirements: requirements(mod.mcversion),
          authors: Array.isArray(mod.authorList)
            ? mod.authorList
                .map((x: unknown) => clean(x))
                .filter(Boolean)
                .join(', ')
            : undefined,
          modIds: [clean(mod.modid)].filter((x): x is string => Boolean(x))
        }
        iconPath = clean(mod.logoFile)
      }
    }
    if (iconPath && !iconPath.includes('..') && !iconPath.startsWith('/')) {
      await walkZip(file, async (zip, entry) => {
        if (entry.fileName !== iconPath || entry.uncompressedSize > 64 * 1024) return
        const bytes = await readEntry(zip, entry, 64 * 1024)
        const type = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          ? 'image/png'
          : bytes[0] === 255 && bytes[1] === 216
            ? 'image/jpeg'
            : undefined
        if (type) metadata.icon = `data:${type};base64,${bytes.toString('base64')}`
      })
    }
  } catch {
    metadata = { metadataError: '暂时无法读取模组信息，可以打开目录检查文件。' }
  }
  cache.set(file, { signature, metadata })
  while (cache.size > 256) cache.delete(cache.keys().next().value!)
  return metadata
}
