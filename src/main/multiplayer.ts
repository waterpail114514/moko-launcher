import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  Instance,
  MultiplayerFile,
  MultiplayerRelease,
  ResourceVersion,
  SavedServer
} from '../shared/types'
import { Store, atomicJson, copyTree, noLinks, within } from './storage'
import { verifiedDownload, type DownloadSource } from './vendor/modmind/downloadService'
import { curseforgeDownloadSources, curseforgeFile } from './curseforge'
import { curseforgeKey } from './curseforgeKey'
import { jsonRequest, requestFetch } from './network'
import { readModMetadata } from './modMetadata'
import {
  fileHash,
  httpsUrl,
  matchesRuntime,
  parseMultiplayerFile,
  parseRelease,
  parseServerCard,
  readMultiplayerJson,
  releaseKey
} from './serverRelease'
import type { TaskContext } from './tasks'

export async function hashFile(file: string, algorithm = 'sha256', signal?: AbortSignal): Promise<string> {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk)
  return hash.digest('hex')
}

export class Multiplayer {
  constructor(
    private store: Store,
    private resolveModMind?: (
      file: MultiplayerFile,
      context: TaskContext,
      instance?: Instance
    ) => Promise<string>
  ) {}

  server(key: string): SavedServer {
    const saved = this.store.state.servers?.find((server) => server.key === key)
    if (!saved) throw new Error('服务器已移除')
    return saved
  }

  async save(value: unknown, key?: string, inputUrl?: string): Promise<SavedServer> {
    const previous = key ? this.server(key) : undefined
    const url = inputUrl ? httpsUrl(inputUrl) : undefined
    const card = parseServerCard(url ? await readMultiplayerJson(url) : value)
    const saved: SavedServer = {
      ...previous,
      key: previous?.key ?? randomUUID(),
      card,
      url
    }
    await this.store.update((state) => {
      const servers = (state.servers ??= [])
      const index = servers.findIndex((entry) => entry.key === saved.key)
      const linked = servers.findIndex((entry) =>
        url ? entry.url === url : !entry.url && entry.card.id === card.id
      )
      if (index !== -1 && linked !== -1 && index !== linked) throw new Error('该服务器已保存')
      const position = index === -1 ? linked : index
      if (position === -1) servers.push(saved)
      else {
        const old = servers[position]
        Object.assign(saved, {
          key: old.key,
          favorite: old.favorite,
          lastPlayed: old.lastPlayed,
          instanceId: old.instanceId
        })
        servers[position] = saved
      }
    })
    return saved
  }

  async updateServer(key: string): Promise<SavedServer> {
    const server = this.server(key)
    if (!server.url) return server
    const card = parseServerCard(await readMultiplayerJson(server.url))
    if (card.id !== server.card.id) throw new Error('链接上的服务器 ID 已更改，请重新添加')
    await this.store.update((state) => {
      const current = state.servers?.find((entry) => entry.key === key)
      if (!current || current.url !== server.url) throw new Error('服务器已更改，请重新打开')
      current.card = card
    })
    return this.server(key)
  }

  async preview(url?: string, signal?: AbortSignal): Promise<MultiplayerRelease | undefined> {
    return url ? parseRelease(await readMultiplayerJson(url, signal)) : undefined
  }

  async identifyModrinth(
    instance: Instance,
    relative: string,
    sha512: string
  ): Promise<MultiplayerFile | undefined> {
    const response = await requestFetch(`https://api.modrinth.com/v2/version_file/${sha512}?algorithm=sha512`)
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 404) return undefined
      throw new Error(`查询 Modrinth 文件失败 HTTP ${response.status}`)
    }
    const version = (await response.json()) as ResourceVersion
    if (
      !version.game_versions.includes(instance.minecraft) ||
      !version.loaders.includes(instance.loader) ||
      !version.files.some((file) => file.hashes.sha512?.toLowerCase() === sha512)
    )
      return undefined
    return parseMultiplayerFile({
      path: relative,
      sha512,
      source: { provider: 'modrinth', projectId: version.project_id, versionId: version.id }
    })
  }

  async searchCurseForge(
    instance: Instance,
    query: string
  ): Promise<{ id: string; title: string; icon?: string; description?: string }[]> {
    const loader = { vanilla: 0, forge: 1, fabric: 4, quilt: 5, neoforge: 6 }[instance.loader]
    const params = new URLSearchParams({
      gameId: '432',
      classId: '6',
      gameVersion: instance.minecraft,
      modLoaderType: String(loader),
      searchFilter: query.trim().slice(0, 120),
      pageSize: '20'
    })
    const result = await jsonRequest<{
      data: { id: number; name: string; logo?: { thumbnailUrl?: string }; summary?: string }[]
    }>(`https://api.curseforge.com/v1/mods/search?${params}`, {
      headers: { 'x-api-key': curseforgeKey() }
    })
    return result.data.map(({ id, name, logo, summary }) => ({
      id: String(id),
      title: name,
      icon: logo?.thumbnailUrl,
      description: summary
    }))
  }

  async curseForgeVersions(instance: Instance, project: string) {
    if (!/^\d{1,12}$/.test(project)) throw new Error('CurseForge 项目编号无效')
    const loader = { vanilla: 0, forge: 1, fabric: 4, quilt: 5, neoforge: 6 }[instance.loader]
    const params = new URLSearchParams({
      gameVersion: instance.minecraft,
      modLoaderType: String(loader),
      pageSize: '30'
    })
    const result = await jsonRequest<{
      data: {
        id: number
        modId: number
        fileName: string
        displayName: string
        downloadUrl?: string
        hashes?: { algo: number; value: string }[]
        dependencies?: { modId: number; relationType: number }[]
      }[]
    }>(`https://api.curseforge.com/v1/mods/${project}/files?${params}`, {
      headers: { 'x-api-key': curseforgeKey() }
    })
    return result.data.flatMap((file) => {
      const sha1 = file.hashes?.find(({ algo }) => algo === 1)?.value
      if (!file.downloadUrl || !sha1 || file.modId !== Number(project)) return []
      return [
        {
          name: file.displayName,
          dependencies: (file.dependencies ?? [])
            .filter(({ relationType }) => relationType === 3)
            .map(({ modId }) => String(modId)),
          file: parseMultiplayerFile({
            path: 'mods/' + file.fileName,
            sha1,
            source: { provider: 'curseforge', projectId: file.modId, fileId: file.id }
          })
        }
      ]
    })
  }

  async download(file: MultiplayerFile, context: TaskContext, maxBytes = 512 * 1024 ** 2): Promise<string> {
    if (file.source.provider === 'modmind') {
      if (!this.resolveModMind) throw new Error('请在新版 Moko 中下载 ModMind 作品')
      return this.resolveModMind(file, context)
    }
    const hash = fileHash(file),
      source = file.source
    const destination = within(this.store.root, `pack-cache/multiplayer/${hash.algorithm}-${hash.value}`)
    await noLinks(this.store.root, destination)
    if ((await hashFile(destination, hash.algorithm, context.signal).catch(() => '')) === hash.value)
      return destination
    let sources: DownloadSource[]
    if (source.provider === 'modrinth') {
      const version = await jsonRequest<ResourceVersion>(
        `https://api.modrinth.com/v2/version/${encodeURIComponent(source.versionId)}`,
        { signal: context.signal }
      )
      const match =
        version.project_id === source.projectId &&
        version.files.find((entry) => entry.hashes[hash.algorithm]?.toLowerCase() === hash.value)
      if (!match) throw new Error(`Modrinth 已找不到清单指定的文件 ${file.path}`)
      sources = [{ id: 'modrinth', label: 'Modrinth', url: httpsUrl(match.url) }]
    } else if (source.provider === 'curseforge') {
      const official = this.store.state.settings.downloadSource === 'official'
      const item = await curseforgeFile(source.projectId, source.fileId, official, context.signal)
      if (!item?.downloadUrl) throw new Error(`CurseForge 文件需要手动下载：${file.path}`)
      sources = curseforgeDownloadSources(item.downloadUrl, official)
    } else if (source.provider === 'https') {
      sources = [{ id: 'https', label: new URL(source.url).hostname, url: source.url }]
    } else throw new Error('这个文件需要 ModMind 社区的下载接口')
    await verifiedDownload.download({
      destination,
      expectedHash: hash,
      sources,
      maxBytes,
      resume: true,
      signal: context.signal,
      trackActivity: false,
      onProgress: (progress) => context.report(file.path, progress.downloaded, progress.total)
    })
    return destination
  }

  async applyFiles(id: string, files: MultiplayerFile[], context: TaskContext, base?: string): Promise<void> {
    for (const file of files) {
      context.signal.throwIfAborted()
      const target = await this.store.gameFile(id, file.path)
      const hash = fileHash(file)
      if ((await hashFile(target, hash.algorithm, context.signal).catch(() => '')) === hash.value) continue
      const local = base ? await this.store.gameFile(base, file.path) : undefined
      const source =
        local && (await hashFile(local, hash.algorithm, context.signal).catch(() => '')) === hash.value
          ? local
          : await this.download(file, context)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.copyFile(source, target)
    }
  }

  async removeSupersededPackMods(id: string, files: MultiplayerFile[], signal: AbortSignal): Promise<void> {
    const selected = new Set(
      files.filter((file) => file.path.startsWith('mods/')).map((file) => file.path.slice(5))
    )
    if (!selected.size) return
    const mods = await this.store.gameFile(id, 'mods')
    const names = await fs.readdir(mods)
    const selectedIds = new Map<string, string>()
    for (const name of selected) {
      signal.throwIfAborted()
      for (const modId of (await readModMetadata(within(mods, name))).modIds ?? []) {
        if (selectedIds.has(modId)) throw new Error(`联机清单包含重复的模组 ${modId}`)
        selectedIds.set(modId, name)
      }
    }
    for (const name of names) {
      signal.throwIfAborted()
      if (selected.has(name) || !/\.jar$/i.test(name)) continue
      const target = await this.store.gameFile(id, 'mods/' + name)
      if (!(await fs.lstat(target)).isFile()) continue
      const ids = (await readModMetadata(target)).modIds ?? []
      if (!ids.some((modId) => selectedIds.has(modId))) continue
      if (ids.some((modId) => !selectedIds.has(modId)))
        throw new Error(`完整整合包中的 ${name} 同时包含其他模组，请由服主调整清单`)
      await fs.unlink(target)
    }
  }

  async addPersonalFiles(base: string, target: string, context: TaskContext): Promise<void> {
    const mods = await this.store.gameFile(target, 'mods')
    const installed = await fs.readdir(mods, { withFileTypes: true }).catch(() => [])
    const ids = new Set<string>()
    for (const entry of installed.filter((entry) => entry.isFile() && /\.jar$/i.test(entry.name)))
      for (const id of (await readModMetadata(path.join(mods, entry.name))).modIds ?? []) ids.add(id)
    const personalMods = await this.store.gameFile(base, 'mods')
    const entries = await fs.readdir(personalMods, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.filter((entry) => entry.isFile() && /\.jar$/i.test(entry.name))) {
      context.signal.throwIfAborted()
      const file = path.join(personalMods, entry.name),
        out = within(mods, entry.name)
      const metadata = await readModMetadata(file)
      if (metadata.metadataError || !metadata.modIds?.length || metadata.modIds.some((id) => ids.has(id)))
        continue
      if (
        await fs.lstat(out).then(
          () => true,
          () => false
        )
      )
        continue
      await fs.mkdir(mods, { recursive: true })
      await fs.copyFile(file, out, fs.constants.COPYFILE_EXCL)
      for (const id of metadata.modIds) ids.add(id)
    }
    for (const name of ['options.txt', 'config', 'resourcepacks', 'shaderpacks']) {
      const from = await this.store.gameFile(base, name),
        to = await this.store.gameFile(target, name)
      if (
        await fs.lstat(from).then(
          () => true,
          () => false
        )
      )
        await this.copyMissing(from, to, context.signal)
    }
  }

  private async copyMissing(from: string, to: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const source = await fs.lstat(from)
    if (source.isSymbolicLink()) return
    const dest = await fs.lstat(to).catch(() => undefined)
    if (!dest) return copyTree(from, to, signal)
    if (source.isDirectory() && dest.isDirectory())
      for (const name of await fs.readdir(from))
        await this.copyMissing(path.join(from, name), path.join(to, name), signal)
  }

  async exportRelease(
    instance: Instance,
    input: Record<string, unknown>,
    destination?: string
  ): Promise<MultiplayerRelease> {
    if (!Array.isArray(input.files) || input.files.length > 2500) throw new Error('请选择要导出的模组和配置')
    const requiredMods: MultiplayerFile[] = [],
      optionalMods: MultiplayerFile[] = []
    const requiredFiles: MultiplayerFile[] = [],
      optionalFiles: MultiplayerFile[] = []
    for (const raw of input.files) {
      if (!raw || typeof raw.path !== 'string') throw new Error('请选择有效的实例文件')
      const relative = raw.path as string
      let file: MultiplayerFile
      if (raw.remote) {
        file = parseMultiplayerFile(raw.remote)
        if (file.path !== relative || !relative.startsWith('mods/')) throw new Error('在线模组文件无效')
      } else {
        const target = await this.store.gameFile(instance.id, relative)
        const stat = await fs.lstat(target)
        if (!stat.isFile()) throw new Error(`无法读取 ${relative}`)
        const managed = instance.installedFiles?.[relative]
        const community = instance.communityFiles?.[relative]
        if (community && !raw.url && (await hashFile(target)) !== community.hash)
          throw new Error(`${relative} 已在本地修改，请重新选择作品成品或提供下载地址`)
        const source = raw.url
          ? { provider: 'https', url: httpsUrl(raw.url) }
          : community
            ? {
                provider: 'modmind',
                projectId: community.projectId,
                fileId: community.fileId,
                ...(community.artifact ? { artifact: community.artifact } : {})
              }
            : managed
              ? { provider: 'modrinth', projectId: managed.projectId, versionId: managed.versionId }
              : undefined
        if (!source) {
          const detected = /^mods\/[^/]+\.jar$/i.test(relative)
            ? await this.identifyModrinth(instance, relative, await hashFile(target, 'sha512'))
            : undefined
          if (!detected) throw new Error(`请为 ${relative} 提供 HTTPS 文件地址`)
          file = detected
        } else {
          file = parseMultiplayerFile({
            path: relative,
            source,
            ...(source.provider === 'modrinth'
              ? { sha512: await hashFile(target, 'sha512') }
              : { sha256: await hashFile(target) })
          })
          if (
            source.provider === 'modrinth' &&
            managed?.hash.length === 128 &&
            file.sha512 !== managed.hash.toLowerCase()
          )
            throw new Error(`${relative} 已在本地修改，请提供该文件自己的 HTTPS 下载地址`)
        }
      }
      const list = relative.startsWith('mods/')
        ? raw.required === false
          ? optionalMods
          : requiredMods
        : raw.required === false
          ? optionalFiles
          : requiredFiles
      list.push(file)
    }
    await this.resolveDependencies(instance, requiredMods, optionalMods)
    const release = parseRelease({
      schemaVersion: 1,
      releaseId: input.releaseId,
      minecraft: instance.minecraft,
      loader: instance.loader,
      loaderVersion: instance.loaderVersion,
      requiredMods,
      optionalMods,
      requiredFiles,
      optionalFiles,
      ...(input.clientPack ? { clientPack: input.clientPack } : {})
    })
    if (destination) await atomicJson(destination, release)
    return release
  }

  private async resolveDependencies(
    instance: Instance,
    required: MultiplayerFile[],
    optional: MultiplayerFile[]
  ): Promise<void> {
    const key = (file: MultiplayerFile) => {
      const source = file.source
      return source.provider === 'modrinth' ||
        source.provider === 'curseforge' ||
        source.provider === 'modmind'
        ? `${source.provider}:${source.projectId}`
        : file.path
    }
    const files = new Map<string, MultiplayerFile>()
    for (const file of [...required, ...optional]) {
      if (files.has(key(file))) throw new Error(`同一个项目只能选择一个文件：${file.path}`)
      files.set(key(file), file)
    }
    const visited = new Set<string>()
    const walk = async (file: MultiplayerFile, needed: boolean) => {
      const identity = key(file)
      if (visited.has(identity)) return
      if (visited.size >= 2500) throw new Error('模组依赖数量超过上限')
      visited.add(identity)
      const source = file.source
      const list = needed ? required : optional
      if (needed && optional.includes(file)) optional.splice(optional.indexOf(file), 1)
      if (!list.includes(file)) list.push(file)
      if (source.provider === 'modmind') {
        if (!this.resolveModMind) throw new Error('请在新版 Moko 中制作 ModMind 作品清单')
        await this.resolveModMind(file, { signal: new AbortController().signal, report() {} }, instance)
      }
      if (source.provider === 'modrinth') {
        const request = (id: string) =>
          jsonRequest<ResourceVersion>(`https://api.modrinth.com/v2/version/${encodeURIComponent(id)}`)
        const version = await request(source.versionId)
        if (
          version.project_id !== source.projectId ||
          !version.game_versions.includes(instance.minecraft) ||
          !version.loaders.includes(instance.loader)
        )
          throw new Error(`模组与当前游戏版本或加载器不兼容：${file.path}`)
        for (const dep of version.dependencies.filter((entry) => entry.dependency_type === 'required')) {
          if (!dep.version_id && !dep.project_id) throw new Error(`请手动补齐 ${file.path} 的必需依赖`)
          const exact = dep.version_id ? await request(dep.version_id) : undefined
          const project = dep.project_id ?? exact!.project_id
          const existing = files.get('modrinth:' + project)
          if (existing?.source.provider === 'modrinth' && exact && existing.source.versionId !== exact.id)
            throw new Error(`模组依赖版本冲突：${existing.path}`)
          let selected = existing
          if (!selected) {
            const params = new URLSearchParams({
              game_versions: JSON.stringify([instance.minecraft]),
              loaders: JSON.stringify([instance.loader])
            })
            const choice =
              exact ??
              (
                await jsonRequest<ResourceVersion[]>(
                  `https://api.modrinth.com/v2/project/${encodeURIComponent(project)}/version?${params}`
                )
              )[0]
            const entry = choice?.files.find((value) => value.primary) ?? choice?.files[0]
            if (!entry?.hashes.sha512) throw new Error(`找不到 ${file.path} 的兼容依赖`)
            selected = parseMultiplayerFile({
              path: 'mods/' + entry.filename,
              sha512: entry.hashes.sha512,
              source: { provider: 'modrinth', projectId: choice.project_id, versionId: choice.id }
            })
            files.set(key(selected), selected)
          }
          file.requires = [...new Set([...(file.requires ?? []), selected.path])]
          await walk(selected, needed)
        }
      }
      if (source.provider === 'curseforge') {
        const info = await curseforgeFile(source.projectId, source.fileId, true, AbortSignal.timeout(20000))
        if (!info?.downloadUrl || !info.gameVersions?.includes(instance.minecraft))
          throw new Error(`CurseForge 模组不可下载或游戏版本不同：${file.path}`)
        for (const dep of (info.dependencies ?? []).filter(
          (item: { relationType: number }) => item.relationType === 3
        )) {
          let selected = files.get('curseforge:' + dep.modId)
          if (!selected) {
            selected = (await this.curseForgeVersions(instance, String(dep.modId)))[0]?.file
            if (!selected) throw new Error(`找不到 ${file.path} 的兼容依赖`)
            files.set(key(selected), selected)
          }
          file.requires = [...new Set([...(file.requires ?? []), selected.path])]
          await walk(selected, needed)
        }
      }
    }
    for (const file of [...required]) await walk(file, true)
    // Optional files and their dependencies are an opt-in set in the release.
    for (const file of [...optional]) await walk(file, false)
  }

  profile(
    scope: string,
    release: MultiplayerRelease,
    full: boolean,
    selected: string[],
    base?: string
  ): string {
    return createHash('sha256')
      .update(JSON.stringify([scope, releaseKey(release), full, selected.sort(), base]))
      .digest('hex')
  }

  reusable(profile: string, release: MultiplayerRelease): Instance | undefined {
    return this.store.state.instances.find(
      (item) =>
        item.multiplayer?.profile === profile &&
        !item.multiplayer.temporary &&
        item.status === 'ready' &&
        matchesRuntime(item, release)
    )
  }
}
