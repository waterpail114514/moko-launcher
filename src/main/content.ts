import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type {
  ContentKind,
  ContentFile,
  ResourceHit,
  ResourceVersion,
  ResourcePlan,
  NewResourcePlan,
  ResourcePlanNode,
  Catalog
} from '../shared/types'
import { Store, within, noLinks, moveFile } from './storage'
import { CatalogCache, jsonRequest, allowedUrl } from './network'
import { verifiedDownload } from './vendor/modmind/downloadService'
import { extractZip, zipJson } from './archive'
import type { TaskContext } from './tasks'
import { readModMetadata } from './modMetadata'
import { curseforgeFile, curseforgeDownloadSources } from './curseforge'
import { resolveResourcePlan, resourceFile } from './resourcePlan'
import { newestGames, resourceRuntime } from '../shared/installationRuntime'
const API = 'https://api.modrinth.com/v2'
export function contentKind(type: string): ContentKind {
  return type === 'resourcepack' ? 'resourcepacks' : type === 'shader' ? 'shaderpacks' : 'mods'
}
export class Content {
  constructor(
    private store: Store,
    private cache: CatalogCache,
    private secret: () => string
  ) {}
  async search(
    query: string,
    type: string,
    game?: string,
    loader?: string,
    offset = 0,
    options: { sort?: unknown; categories?: unknown } = {}
  ): Promise<Catalog<{ hits: ResourceHit[]; total_hits: number }>> {
    const facets: string[][] = [[`project_type:${type}`]]
    if (game) facets.push([`versions:${game}`])
    if (loader && loader !== 'vanilla' && type === 'mod') facets.push([`categories:${loader}`])
    if (loader && loader !== 'vanilla' && type === 'modpack') facets.push([`categories:${loader}`])
    const sort = options.sort ?? (query ? 'relevance' : 'downloads')
    if (!['relevance', 'downloads', 'follows', 'newest', 'updated'].includes(String(sort)))
      throw new Error('排序方式无效')
    const categories = options.categories ?? []
    if (
      !Array.isArray(categories) ||
      categories.length > 12 ||
      categories.some((value) => typeof value !== 'string' || !/^[a-z0-9-]{1,60}$/.test(value))
    )
      throw new Error('分类筛选无效')
    if (categories.length) facets.push(categories.map((value) => `categories:${value}`))
    if (loader && !['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'].includes(loader))
      throw new Error('加载器筛选无效')
    if (game && (game.length > 80 || !/^[\w.+-]+$/.test(game))) throw new Error('游戏版本筛选无效')
    const { resourceTranslation, translatedResourceQuery } = await import('../shared/modNames')
    const params = new URLSearchParams({
      query: translatedResourceQuery(query, type),
      index: String(sort),
      limit: '20',
      offset: String(Math.max(0, Math.min(offset, 10000))),
      facets: JSON.stringify(facets)
    })
    const result = await this.cache.get<{ hits: ResourceHit[]; total_hits: number }>(`search:${params}`, () =>
      jsonRequest(`${API}/search?${params}`)
    )
    return {
      ...result,
      data: {
        ...result.data,
        hits: result.data.hits.map((hit) => {
          const name = resourceTranslation(type, hit.slug, hit.title)
          return name ? { ...hit, localizedTitle: name.title, localizedDescription: name.description } : hit
        })
      }
    }
  }
  async versions(
    project: string,
    id?: string,
    signal?: AbortSignal,
    options: { game?: string; fresh?: boolean } = {}
  ): Promise<Catalog<ResourceVersion[]>> {
    const params = new URLSearchParams()
    const game = options.game ?? (id ? this.store.instance(id).minecraft : undefined)
    if (game) params.set('game_versions', JSON.stringify([game]))
    return this.cache.get(
      `resource:${project}:${params}`,
      () => jsonRequest(`${API}/project/${encodeURIComponent(project)}/version?${params}`, { signal }),
      options.fresh
    )
  }
  async project(project: string, signal?: AbortSignal): Promise<Catalog<ResourceHit>> {
    const result = await this.cache.get(`resource-project:${project}`, () =>
      jsonRequest<ResourceHit & { id: string }>(`${API}/project/${encodeURIComponent(project)}`, { signal })
    )
    const { title, description, body, slug, project_type, icon_url, downloads, author } = result.data
    const hit: ResourceHit = {
      title,
      description,
      body,
      slug,
      project_type,
      icon_url,
      downloads,
      author,
      project_id: (result.data as ResourceHit & { id: string }).id ?? project
    }
    const { resourceTranslation } = await import('../shared/modNames')
    const name = resourceTranslation(hit.project_type, hit.slug, hit.title)
    return {
      ...result,
      data: {
        ...hit,
        ...(name ? { localizedTitle: name.title, localizedDescription: name.description } : {})
      }
    }
  }
  async newPlan(
    project: string,
    version: string,
    game = '',
    loader = '',
    signal?: AbortSignal
  ): Promise<NewResourcePlan> {
    const info = (await this.project(project, signal)).data
    const selected = (await this.versions(project, undefined, signal)).data.find((v) => v.id === version)
    if (!selected || selected.project_id !== project) throw new Error('资源版本已变化，请刷新后重选')
    let iris: ResourceHit | undefined
    let irisVersion: ResourceVersion | undefined
    if (info.project_type === 'shader') {
      iris = (await this.project('iris', signal)).data
      const environments = (await this.versions(iris.project_id, undefined, signal)).data
      const compatibleGame = (game ? [game] : newestGames(selected.game_versions)).find((id) =>
        environments.some(
          (version) => version.game_versions.includes(id) && version.loaders.includes('fabric')
        )
      )
      if (!compatibleGame) throw new Error('这个光影版本没有匹配的 Iris / Fabric 环境，请选择其他发布版本')
      game = compatibleGame
      irisVersion = environments.find(
        (version) => version.game_versions.includes(game) && version.loaders.includes('fabric')
      )!
    }
    const runtime = resourceRuntime(selected, info.project_type, game, loader)
    const environment =
      iris && irisVersion ? { project: iris.project_id, version: irisVersion.id } : undefined
    const result = await this.plan(project, version, {
      game: runtime.minecraft,
      loader: runtime.loader,
      signal,
      environment
    })
    return { ...result, runtime, environment, name: info.localizedTitle ?? info.title }
  }
  async plan(
    project: string,
    version: string | undefined,
    options: {
      id?: string
      game?: string
      loader?: string
      signal?: AbortSignal
      fresh?: boolean
      environment?: { project: string; version: string }
    } = {}
  ): Promise<ResourcePlan> {
    const instance = options.id ? this.store.instance(options.id) : undefined
    const minecraft = options.game || instance?.minecraft
    const loader = options.loader || instance?.loader || 'vanilla'
    if (!minecraft || minecraft.length > 80 || !/^[\w.+-]+$/.test(minecraft))
      throw new Error('请选择游戏版本')
    if (!['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'].includes(loader)) throw new Error('加载器无效')
    let stale = false
    const projects = new Map<string, Promise<ResourceHit>>()
    const versions = new Map<string, Promise<ResourceVersion>>()
    const check = () => options.signal?.throwIfAborted()
    const getProject = (id: string) => {
      if (!projects.has(id))
        projects.set(
          id,
          this.project(id, options.signal).then((value) => {
            stale ||= value.stale
            return value.data
          })
        )
      return projects.get(id)!
    }
    const getVersion = (id: string) => {
      if (!versions.has(id))
        versions.set(
          id,
          this.cache
            .get(
              `resource-version:${id}`,
              () =>
                jsonRequest<ResourceVersion>(`${API}/version/${encodeURIComponent(id)}`, {
                  signal: options.signal
                }),
              options.fresh
            )
            .then((value) => {
              stale ||= value.stale
              if (value.data.project_id === project && options.environment)
                return {
                  ...value.data,
                  dependencies: [
                    ...value.data.dependencies,
                    {
                      project_id: options.environment.project,
                      version_id: options.environment.version,
                      dependency_type: 'required'
                    }
                  ]
                }
              return value.data
            })
        )
      return versions.get(id)!
    }
    const result = await resolveResourcePlan(
      project,
      version,
      { minecraft, loader },
      {
        project: getProject,
        version: getVersion,
        versions: async (id) => {
          // Detail filters can differ from the destination instance while browsing.
          const value = await this.versions(id, options.id, options.signal, {
            game: minecraft,
            fresh: options.fresh
          })
          stale ||= value.stale
          if (instance && id !== project) {
            const installed = Object.entries(instance.installedFiles ?? {}).find(
              ([p, entry]) => !p.endsWith('.disabled') && entry.projectId === id
            )
            const existing = value.data.find((v) => v.id === installed?.[1].versionId)
            if (existing) return [existing, ...value.data.filter((v) => v.id !== existing.id)]
          }
          return value.data
        },
        check,
        inspect: async (node: ResourcePlanNode) => {
          if (!instance) return
          const file = resourceFile(node.version)!
          const relative = `${node.kind}/${file.filename}`
          const existing = Object.entries(instance.installedFiles ?? {}).find(
            ([p, v]) =>
              p.startsWith(node.kind + '/') &&
              v.projectId === node.project.project_id &&
              !p.endsWith('.disabled')
          )
          const disabled = Object.entries(instance.installedFiles ?? {}).find(
            ([p, v]) =>
              p.startsWith(node.kind + '/') &&
              v.projectId === node.project.project_id &&
              p.endsWith('.disabled')
          )
          if (
            (disabled &&
              (await fs.stat(await this.store.gameFile(instance.id, disabled[0])).catch(() => false))) ||
            (await fs.stat(await this.store.gameFile(instance.id, relative + '.disabled')).catch(() => false))
          ) {
            node.status = 'disabled'
            return `${node.project.localizedTitle ?? node.project.title} 已禁用，请先在实例内容页启用或移走后重试`
          }
          if (existing) {
            const bytes = await fs
              .readFile(await this.store.gameFile(instance.id, existing[0]))
              .catch(() => null)
            if (bytes && createHash('sha512').update(bytes).digest('hex') !== existing[1].hash)
              return `${path.basename(existing[0])} 已被本地修改，请先保留或移走该文件再更新`
            if (bytes && existing[1].versionId === node.version.id && existing[0] === relative) {
              const algorithm = file.hashes.sha512 ? 'sha512' : 'sha1'
              if (createHash(algorithm).update(bytes).digest('hex') === file.hashes[algorithm])
                node.status = 'installed'
            } else if (bytes) node.status = 'update'
          }
          const destination = await this.store.gameFile(instance.id, relative)
          const bytes = await fs.readFile(destination).catch((error) => {
            if (error.code === 'ENOENT') return null
            throw error
          })
          if (bytes && (!existing || existing[0] !== relative)) {
            const algorithm = file.hashes.sha512 ? 'sha512' : 'sha1'
            if (createHash(algorithm).update(bytes).digest('hex') === file.hashes[algorithm])
              node.status = 'installed'
            else return `${file.filename} 已存在且内容不同，请先处理重复文件`
          }
        }
      }
    )
    if (instance) {
      for (const node of result.nodes)
        for (const dep of node.dependencies) {
          if (dep.type !== 'incompatible' || !dep.project) continue
          const conflict = Object.entries(instance.installedFiles ?? {}).find(
            ([p, value]) =>
              !p.endsWith('.disabled') &&
              value.projectId === dep.project!.project_id &&
              (!dep.versionId || value.versionId === dep.versionId)
          )
          if (
            conflict &&
            (await fs.stat(await this.store.gameFile(instance.id, conflict[0])).catch(() => false))
          )
            result.issues.push(`请先移走不兼容资源：${dep.project.localizedTitle ?? dep.project.title}`)
        }
    }
    return { ...result, stale }
  }
  async list(id: string, kind: ContentKind): Promise<ContentFile[]> {
    const directory = await this.store.gameFile(id, kind)
    const names = await fs.readdir(directory, { withFileTypes: true }).catch((e) => {
      if (e.code === 'ENOENT') return []
      throw e
    })
    const rows: ContentFile[] = []
    const files = names.filter((entry) => entry.isFile() && !entry.name.includes('.partial-'))
    if (!files.length) return rows
    const { modTranslation } = await import('../shared/modNames')
    for (let offset = 0; offset < files.length; offset += 6) {
      await Promise.all(
        files.slice(offset, offset + 6).map(async (entry) => {
          const info = await fs.stat(path.join(directory, entry.name))
          const metadata =
            kind === 'mods' && /\.jar(?:\.disabled)?$/i.test(entry.name)
              ? await readModMetadata(path.join(directory, entry.name))
              : {}
          const translated = modTranslation(...(metadata.modIds ?? []), metadata.title)
          rows.push({
            name: entry.name,
            enabled: !entry.name.endsWith('.disabled'),
            size: info.size,
            ...metadata,
            ...(translated
              ? { title: translated.title, originalTitle: metadata.title ?? translated.original }
              : {}),
            managed: this.store.instance(id).installedFiles?.[`${kind}/${entry.name}`]
          })
        })
      )
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name))
  }
  async batch(
    id: string,
    kind: ContentKind,
    names: string[],
    action: 'enable' | 'disable' | 'remove'
  ): Promise<{ changed: number }> {
    if (
      !names.length ||
      names.length > 1000 ||
      names.some((name) => typeof name !== 'string' || name.includes('/'))
    )
      throw new Error('请选择 1–1000 个有效文件')
    const operations: { from: string; to: string; name: string; next?: string }[] = []
    for (const name of new Set(names)) {
      const source = await this.store.gameFile(id, `${kind}/${name}`)
      if (!(await fs.lstat(source)).isFile()) throw new Error('请选择普通文件')
      const disabled = name.endsWith('.disabled')
      if ((action === 'enable' && !disabled) || (action === 'disable' && disabled)) continue
      const next = action === 'remove' ? undefined : disabled ? name.slice(0, -9) : name + '.disabled'
      const target = next
        ? await this.store.gameFile(id, `${kind}/${next}`)
        : within(this.store.root, `trash/files/${randomUUID()}-${name}`)
      if (await fs.lstat(target).catch(() => false)) throw new Error(`${next} 已存在，请先检查重复文件`)
      operations.push({ from: source, to: target, name, next })
    }
    const completed: typeof operations = []
    try {
      for (const item of operations) {
        await fs.mkdir(path.dirname(item.to), { recursive: true })
        await moveFile(item.from, item.to)
        completed.push(item)
      }
      await this.store.update((state) => {
        const metadata = state.instances.find((i) => i.id === id)!.installedFiles
        if (!metadata) return
        for (const item of operations) {
          const key = `${kind}/${item.name}`,
            value = metadata[key]
          delete metadata[key]
          if (value && item.next) metadata[`${kind}/${item.next}`] = value
        }
      })
      return { changed: operations.length }
    } catch (error) {
      for (const item of completed.reverse()) await moveFile(item.to, item.from)
      throw error
    }
  }
  async toggle(id: string, kind: ContentKind, name: string): Promise<void> {
    if (name.includes('/')) throw new Error('文件名无效')
    const source = await this.store.gameFile(id, `${kind}/${name}`),
      next = name.endsWith('.disabled') ? name.slice(0, -9) : name + '.disabled',
      dest = await this.store.gameFile(id, `${kind}/${next}`)
    if (await fs.stat(dest).catch(() => false)) throw new Error('目标文件已存在，请先检查重复文件')
    await fs.rename(source, dest)
    try {
      await this.store.update((s) => {
        const metadata = s.instances.find((i) => i.id === id)!.installedFiles
        if (metadata?.[`${kind}/${name}`]) {
          metadata[`${kind}/${next}`] = metadata[`${kind}/${name}`]
          delete metadata[`${kind}/${name}`]
        }
      })
    } catch (e) {
      await fs.rename(dest, source)
      throw e
    }
  }
  async remove(id: string, kind: ContentKind, name: string): Promise<void> {
    if (name.includes('/')) throw new Error('文件名无效')
    const file = await this.store.gameFile(id, `${kind}/${name}`),
      trash = within(this.store.root, `trash/files/${randomUUID()}-${name}`)
    await fs.mkdir(path.dirname(trash), { recursive: true })
    await moveFile(file, trash)
    try {
      await this.store.update((s) => {
        const i = s.instances.find((x) => x.id === id)!
        if (i.installedFiles) delete i.installedFiles[`${kind}/${name}`]
      })
    } catch (e) {
      await moveFile(trash, file)
      throw e
    }
  }
  async importFiles(id: string, kind: ContentKind, files: string[]): Promise<void> {
    for (const source of files) {
      const name = path.basename(source),
        expected = kind === 'mods' ? /\.jar$/i : /\.zip$/i
      if (!expected.test(name))
        throw new Error(kind === 'mods' ? '模组需要 .jar 文件' : '此类型需要 .zip 文件')
      if ((await fs.lstat(source)).isSymbolicLink()) throw new Error('请选择普通文件')
      const dest = await this.store.gameFile(id, `${kind}/${name}`)
      await fs.mkdir(path.dirname(dest), { recursive: true })
      await fs.copyFile(source, dest, fs.constants.COPYFILE_EXCL)
    }
  }
  async updates(id: string): Promise<{ file: string; current: string; version: ResourceVersion }[]> {
    const result = []
    for (const [file, managed] of Object.entries(this.store.instance(id).installedFiles ?? {})) {
      if (file.endsWith('.disabled')) continue
      const instance = this.store.instance(id)
      const version = (await this.versions(managed.projectId, id)).data.find(
        (v) => !file.startsWith('mods/') || v.loaders.includes(instance.loader)
      )
      if (version && version.id !== managed.versionId)
        result.push({ file, current: managed.versionId, version })
    }
    return result
  }
  async install(
    id: string,
    project: string,
    versionId: string | undefined,
    kind: ContentKind,
    context: TaskContext,
    environment?: { project: string; version: string }
  ): Promise<void> {
    const instance = this.store.instance(id)
    const resolved = await this.plan(project, versionId, {
      id,
      signal: context.signal,
      fresh: true,
      environment
    })
    if (resolved.issues.length) throw new Error(resolved.issues.join('；'))
    if (resolved.nodes.find((node) => node.project.project_id === project)?.kind !== kind)
      throw new Error('资源类型不匹配')
    const plan = resolved.nodes
      .filter((node) => node.status !== 'installed')
      .map((node) => {
        const file = resourceFile(node.version)!
        return { relative: `${node.kind}/${file.filename}`, version: node.version, file, kind: node.kind }
      })
    const stage = path.join(this.store.root, 'staging', randomUUID())
    await fs.mkdir(stage, { recursive: true })
    const originals = new Map<string, string | undefined>(),
      changed: string[] = []
    try {
      for (const [index, item] of plan.entries()) {
        context.signal.throwIfAborted()
        context.report(`正在下载 ${item.file.filename}（${index + 1}/${plan.length}）`)
        const hash = item.file.hashes.sha512
          ? { algorithm: 'sha512' as const, value: item.file.hashes.sha512 }
          : item.file.hashes.sha1
            ? { algorithm: 'sha1' as const, value: item.file.hashes.sha1 }
            : undefined
        if (!hash) throw new Error('资源缺少文件校验值')
        await verifiedDownload.download({
          sources: [{ id: 'modrinth', label: 'Modrinth', url: allowedUrl(item.file.url).href }],
          destination: within(stage, `new/${item.relative}`),
          expectedHash: hash,
          maxBytes: Math.max(item.file.size, 1),
          resume: true,
          signal: context.signal,
          trackActivity: false,
          onProgress: (p) => context.report(item.file.filename, p.downloaded, p.total)
        })
      }
      // Verify the complete plan before changing any existing mod or metadata.
      for (const item of plan) {
        const old = Object.entries(instance.installedFiles ?? {}).find(
          ([p, v]) =>
            p.startsWith(item.kind + '/') &&
            v.projectId === item.version.project_id &&
            !p.endsWith('.disabled')
        )
        if (old) {
          const original = await this.store.gameFile(id, old[0])
          const bytes = await fs.readFile(original).catch(() => null)
          if (bytes && createHash('sha512').update(bytes).digest('hex') !== old[1].hash)
            throw new Error(`${path.basename(old[0])} 已被本地修改，请先保留或移走该文件再更新`)
        }
        const destination = await this.store.gameFile(id, item.relative)
        if (await fs.stat(destination).catch(() => false)) {
          if (!old || old[0] !== item.relative)
            throw new Error(`${item.file.filename} 已存在，请先处理重复文件`)
        }
      }
      context.signal.throwIfAborted()
      for (const item of plan) {
        const old = Object.entries(instance.installedFiles ?? {}).find(
          ([p, v]) =>
            p.startsWith(item.kind + '/') &&
            v.projectId === item.version.project_id &&
            !p.endsWith('.disabled')
        )
        for (const relative of [...new Set([item.relative, ...(old ? [old[0]] : [])])]) {
          if (originals.has(relative)) continue
          const original = await this.store.gameFile(id, relative),
            backup = within(stage, `old/${relative}`)
          if (await fs.stat(original).catch(() => false)) {
            await fs.mkdir(path.dirname(backup), { recursive: true })
            await fs.copyFile(original, backup)
            originals.set(relative, backup)
          } else originals.set(relative, undefined)
        }
        const destination = await this.store.gameFile(id, item.relative)
        await fs.mkdir(path.dirname(destination), { recursive: true })
        await fs.copyFile(within(stage, `new/${item.relative}`), destination)
        changed.push(item.relative)
        if (old && old[0] !== item.relative) {
          await fs.unlink(await this.store.gameFile(id, old[0]))
          changed.push(old[0])
        }
      }
      await this.store.update((s) => {
        const i = s.instances.find((x) => x.id === id)!
        i.installedFiles ??= {}
        for (const item of plan) {
          for (const [p, v] of Object.entries(i.installedFiles))
            if (
              p.startsWith(item.kind + '/') &&
              v.projectId === item.version.project_id &&
              !p.endsWith('.disabled')
            )
              delete i.installedFiles[p]
          i.installedFiles[item.relative] = {
            projectId: item.version.project_id,
            versionId: item.version.id,
            hash: createHash('sha512')
              .update(requireRead(within(stage, `new/${item.relative}`)))
              .digest('hex')
          }
        }
      })
    } catch (e) {
      for (const relative of [...new Set(changed)].reverse()) {
        const dest = await this.store.gameFile(id, relative),
          backup = originals.get(relative)
        if (backup) await fs.copyFile(backup, dest)
        else await fs.rm(dest, { force: true })
      }
      throw e
    } finally {
      await noLinks(this.store.root, stage)
      if (path.resolve(stage).startsWith(path.resolve(this.store.root) + path.sep))
        await fs.rm(stage, { recursive: true, force: true })
    }
  }
  async importMrpack(file: string, id: string, context: TaskContext): Promise<void> {
    const index = await zipJson(file, 'modrinth.index.json')
    if (!index || index.game !== 'minecraft' || index.formatVersion !== 1 || !Array.isArray(index.files))
      throw new Error('这个文件不是有效的 Modrinth 整合包')
    for (const item of index.files) {
      context.signal.throwIfAborted()
      if (item.env?.client === 'unsupported') continue
      const destination = await this.store.gameFile(id, item.path)
      const hash = item.hashes?.sha512
        ? { algorithm: 'sha512' as const, value: item.hashes.sha512 }
        : item.hashes?.sha1
          ? { algorithm: 'sha1' as const, value: item.hashes.sha1 }
          : undefined
      if (!hash || !Array.isArray(item.downloads))
        throw new Error(`整合包文件缺少下载或校验信息：${item.path}`)
      await verifiedDownload.download({
        sources: item.downloads.map((url: string, n: number) => ({
          id: String(n),
          label: new URL(url).hostname,
          url
        })),
        destination,
        expectedHash: hash,
        maxBytes: Math.max(Number(item.fileSize) || 512 * 1024 ** 2, 1),
        resume: true,
        signal: context.signal,
        trackActivity: false,
        onProgress: (p) => context.report(item.path, p.downloaded, p.total)
      })
    }
    await extractZip(
      file,
      this.store.game(id),
      (name) =>
        name.startsWith('overrides/')
          ? name.slice(10)
          : name.startsWith('client-overrides/')
            ? name.slice(17)
            : undefined,
      context.signal
    )
  }
  async importCurseForge(file: string, id: string, context: TaskContext): Promise<void> {
    const key = this.secret()
    const manifest = await zipJson(file, 'manifest.json')
    if (!manifest?.files) throw new Error('CurseForge 清单格式无效')
    for (const item of manifest.files) {
      const officialFirst = this.store.state.settings.downloadSource === 'official',
        f = await curseforgeFile(
          Number(item.projectID),
          Number(item.fileID),
          officialFirst,
          context.signal,
          key
        )
      if (!f?.downloadUrl)
        throw new Error(`作品 ${item.projectID} 需要作者允许第三方下载；请从 CurseForge 下载后手动导入`)
      const hash = f.hashes?.find((h: any) => h.algo === 1)
      if (!hash) throw new Error('CurseForge 文件缺少 SHA-1 校验')
      await verifiedDownload.download({
        sources: curseforgeDownloadSources(f.downloadUrl, officialFirst, key),
        destination: await this.store.gameFile(id, `mods/${f.fileName}`),
        expectedHash: { algorithm: 'sha1', value: hash.value },
        maxBytes: f.fileLength,
        resume: true,
        signal: context.signal,
        onProgress: (p) => context.report(f.fileName, p.downloaded, p.total)
      })
    }
    await extractZip(
      file,
      this.store.game(id),
      (name) =>
        name.startsWith((manifest.overrides ?? 'overrides') + '/')
          ? name.slice((manifest.overrides ?? 'overrides').length + 1)
          : undefined,
      context.signal
    )
  }
}
// Read only staged, already hash-verified files during the synchronous store edit.
import { readFileSync as requireRead } from 'node:fs'
