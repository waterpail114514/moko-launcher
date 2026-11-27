import packageInfo from '../../package.json'
import { validateMemory } from './memory'
import { promises as fs } from 'node:fs'
import type { LauncherAppUpdater } from './appUpdate'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import type { ContentKind, Loader, LogLine, Snapshot, ResourceVersion, Instance } from '../shared/types'
import { Store, atomicJson, noLinks, within } from './storage'
import { Tasks } from './tasks'
import type { TaskContext } from './tasks'
import { Accounts, type Vault } from './accounts'
import { JavaManager } from './java'
import { Game } from './game'
import { listGameGpus, resetGameGpu, validateGameGpu, withGameGpu } from './gameGpu'
import { Instances } from './instances'
import { Content } from './content'
import { CatalogCache, jsonRequest } from './network'
import { extractZip, createZip, walkZip, readEntry } from './archive'
import { verifiedDownload } from './vendor/modmind/downloadService'
import { setDiagnosticSink } from './downloadAdapter'
import { CreationLibrary, type CreationLocations } from './creationLibrary'
import { Artwork, type ArtworkSlot, type ImageCodec } from './artwork'
import { LocalDiscovery, type DiscoveryLocations } from './localDiscovery'
import { curseforgeKey } from './curseforgeKey'
import { AccountSkins, type SkinCodec } from './accountSkins'
import { OfflineSkin } from './offlineSkin'
import { importBackgroundMedia, removeBackgroundMedia } from './appearanceMedia'
import {
  normalizeBackground,
  normalizeCustomThemeColors,
  themePresets,
  type BackgroundMedia
} from '../shared/vendor/modmind/appTheme'
import { Multiplayer, hashFile } from './multiplayer'
import { FriendRooms, parseSharedNode } from './friendRooms'
import { MultiplayerDirectory } from './multiplayerDirectory'
import { ModMindAccounts } from './modmindAccount'
import { ModMindWorks } from './modmindWorks'
import { communityRuntime } from '../shared/installationRuntime'
import { readModMindLocalSession } from './modmindLocalSession'
import { BucketTransport } from './bucketTransport'
import { createClaimHelper } from './claimHelper'
import type { ServerClaim } from '../shared/types'
import { parsePublicRoom } from '../shared/multiplayerDirectory'
import { matchesServerRuntime } from '../shared/multiplayerRuntime'
import {
  fileHash,
  matchesRuntime,
  parseRelease,
  parseServerCard,
  releaseKey,
  selectedReleaseFiles
} from './serverRelease'
function text(input: Record<string, unknown>, key: string, optional = false): string {
  const value = input[key]
  if (optional && value === undefined) return ''
  if (typeof value !== 'string' || (!optional && !value) || value.length > 8192)
    throw new Error(`${key} 参数无效`)
  return value
}
function kind(input: Record<string, unknown>): ContentKind {
  const v = text(input, 'kind')
  if (!['mods', 'resourcepacks', 'shaderpacks'].includes(v)) throw new Error('内容类型无效')
  return v as ContentKind
}
export class LauncherService {
  appUpdater?: LauncherAppUpdater
  readonly store: Store
  readonly tasks: Tasks
  readonly accounts: Accounts
  readonly skins: AccountSkins
  readonly offlineSkin: OfflineSkin
  readonly java: JavaManager
  readonly game: Game
  readonly instances: Instances
  readonly content: Content
  readonly creations: CreationLibrary
  readonly artwork: Artwork
  readonly localGames: LocalDiscovery
  readonly multiplayer: Multiplayer
  readonly friendRooms: FriendRooms
  readonly directory: MultiplayerDirectory
  readonly modmind: ModMindAccounts
  readonly works: ModMindWorks
  private hostingId?: string
  readonly logs: LogLine[] = []
  constructor(
    readonly root: string,
    vault: Vault,
    private notify: (type: string, data?: unknown) => void = () => {},
    locations?: CreationLocations & DiscoveryLocations,
    imageCodec?: ImageCodec,
    skinOptions?: { codec: SkinCodec; agentPath: string }
  ) {
    const changed = () => notify('state.changed')
    this.modmind = new ModMindAccounts(root, vault, changed, {
      localSession: locations?.appData
        ? () => readModMindLocalSession(path.join(locations.appData, 'modmind'), vault)
        : undefined
    })
    this.store = new Store(root, changed)
    this.skins = new AccountSkins(this.store, skinOptions?.codec)
    this.accounts = new Accounts(this.store, vault, notify, {
      previewPclSkin: (session) => this.skins.previewPcl(session),
      prepareSkin: (id, texture, root, signal) => this.skins.prepareOfficial(id, texture, root, signal)
    })
    this.offlineSkin = new OfflineSkin(
      this.skins,
      skinOptions?.agentPath ?? path.resolve('assets/runtime/authlib-injector-1.2.8.jar')
    )
    this.java = new JavaManager(this.store, { appData: locations?.appData }, changed)
    const cache = new CatalogCache(root)
    this.game = new Game(this.store, this.java, this.accounts, cache, this.log, changed, this.offlineSkin)
    this.artwork = new Artwork(this.store, imageCodec)
    this.instances = new Instances(this.store, this.artwork)
    this.creations = new CreationLibrary(this.instances, locations)
    this.localGames = new LocalDiscovery(
      this.store,
      locations,
      () => this.notify('state.changed'),
      (directory) =>
        this.instances
          .connectDiscovered(directory)
          .catch((error) => this.log(`接入本地游戏失败：${String(error)}`, 'warn'))
    )
    this.content = new Content(this.store, cache, curseforgeKey)
    this.works = new ModMindWorks(this.modmind.native, this.store, this.instances)
    this.multiplayer = new Multiplayer(this.store, (file, context, instance) =>
      this.works.resolve(file, context, instance)
    )
    this.directory = new MultiplayerDirectory(changed, new BucketTransport(this.modmind))
    this.modmind.beforeLogout = () => this.directory.stop()
    this.friendRooms = new FriendRooms(root, () => {
      changed()
      if (this.friendRooms.room?.phase !== 'ready') void this.directory.stop()
    })
    this.tasks = new Tasks(this.store, changed, this.log)
    this.tasks.handlers.set('communityInstall', async (input, context) => {
      const checkAccount = () => {
        context.signal.throwIfAborted()
        if (this.modmind.native.publicState.accountId !== input.accountId)
          throw new Error('ModMind 账号已切换，请重新提交安装')
      }
      checkAccount()
      const file = await this.works.file(
        text(input, 'workId'),
        text(input, 'versionId'),
        text(input, 'artifact', true),
        context
      )
      checkAccount()
      const origin = {
        projectId: text(input, 'workId'),
        fileId: text(input, 'versionId'),
        artifact: file.artifact.artifact,
        hash: file.artifact.sha256
      }
      if (file.artifact.kind === 'mod') {
        const id = text(input, 'id'),
          instance = this.store.instance(id)
        if (
          instance.loader === 'vanilla' ||
          (file.artifact.loader && instance.loader !== file.artifact.loader)
        )
          throw new Error('作品加载器与游戏不匹配，请选择对应实例')
        if (input.newInstance === true) {
          communityRuntime(
            file.artifact,
            file.prepared.work.compatibility,
            [],
            instance.minecraft,
            instance.loader
          )
          checkAccount()
          await this.installNewContent(
            id,
            { ...context, signal: AbortSignal.any([context.signal, this.modmind.native.signal]) },
            async () => {
              checkAccount()
              await this.importCommunityMod(id, file, origin, checkAccount)
            }
          )
          return
        }
        await this.importCommunityMod(id, file, origin, checkAccount)
      } else {
        let id = text(input, 'id', true)
        if (!id) {
          const pack = await this.instances.inspectPack(file.path)
          checkAccount()
          const instance = await this.instances.create(
            file.prepared.work.name,
            pack.minecraft,
            pack.loader,
            pack.loaderVersion
          )
          id = input.id = instance.id
          await context.claimInstance?.(id)
          await this.store.update((state) => {
            const job = state.jobs.find((job) => job.input.requestId === input.requestId)
            if (job) job.input.id = id
            const item = state.instances.find((item) => item.id === id)!
            item.communityPack = origin
            item.pack = { kind: 'importPack', input: { path: file.path }, complete: false }
          })
        } else if (this.store.instance(id).communityPack?.hash !== origin.hash)
          throw new Error('整合包安装目标已变化，请重新提交')
        checkAccount()
        await this.installPack(id, file.path, {
          ...context,
          signal: AbortSignal.any([context.signal, this.modmind.native.signal])
        })
      }
    })
    this.tasks.handlers.set('multiplayerInstall', (input, c) => this.prepareMultiplayer(input, c))
    this.tasks.handlers.set('install', async (input, c) => {
      const id = text(input, 'id')
      try {
        await this.game.install(id, c, input.allowJava !== false)
      } catch (e) {
        await this.store.update((s) => {
          const i = s.instances.find((x) => x.id === id)
          if (i) i.status = 'error'
        })
        throw e
      }
    })
    this.tasks.handlers.set('java', async (input, c) => this.java.install(Number(input.major), c))
    this.tasks.handlers.set('clone', async (input, c) => this.instances.clone(text(input, 'id'), c))
    this.tasks.handlers.set('importDirectory', async (input, c) => {
      await this.instances.importDirectory(
        text(input, 'path'),
        text(input, 'version'),
        text(input, 'name', true),
        c
      )
      await this.localGames.list(true)
    })
    this.tasks.handlers.set('backup', async (input, c) => {
      await this.instances.backup(text(input, 'id'), c)
    })
    this.tasks.handlers.set('restore', async (input, c) =>
      this.instances.restore(text(input, 'id'), text(input, 'name'), c)
    )
    this.tasks.handlers.set('export', async (input, c) =>
      this.instances.export(text(input, 'id'), text(input, 'path'), c)
    )
    this.tasks.handlers.set('resource', async (input, c) => {
      const id = text(input, 'id'),
        project = text(input, 'project')
      if (input.newInstance === true) {
        const instance = this.store.instance(id)
        const plan = await this.content.newPlan(
          project,
          text(input, 'version'),
          instance.minecraft,
          instance.loader,
          c.signal
        )
        if (plan.issues.length) throw new Error(plan.issues.join('；'))
        await this.installNewContent(id, c, async () => {
          await this.content.install(id, project, text(input, 'version'), kind(input), c, plan.environment)
        })
      } else
        await this.content.install(id, project, text(input, 'version', true) || undefined, kind(input), c)
    })
    this.tasks.handlers.set('importPack', async (input, c) =>
      this.installPack(text(input, 'id'), text(input, 'path'), c)
    )
    this.tasks.handlers.set('remotePack', async (input, c) => {
      const version = await jsonRequest<ResourceVersion>(
          `https://api.modrinth.com/v2/version/${encodeURIComponent(text(input, 'version'))}`
        ),
        file = version.files.find((x) => x.primary) ?? version.files[0]
      if (!file?.hashes.sha512) throw new Error('整合包缺少有效文件与校验值')
      await this.loadProjectArtwork(text(input, 'id'), version.project_id, c.signal)
      const destination = path.join(this.root, 'pack-cache', version.id + '.mrpack')
      await verifiedDownload.download({
        sources: [{ id: 'modrinth', label: 'Modrinth', url: file.url }],
        destination,
        expectedHash: { algorithm: 'sha512', value: file.hashes.sha512 },
        maxBytes: file.size,
        resume: true,
        signal: c.signal,
        trackActivity: false,
        onProgress: (p) => c.report('正在下载整合包', p.downloaded, p.total)
      })
      await this.installPack(text(input, 'id'), destination, c)
      await this.store.update((s) => {
        s.instances.find((x) => x.id === input.id)!.source = {
          projectId: version.project_id,
          versionId: version.id
        }
      })
    })
    this.tasks.handlers.set('packUrl', async (input, c) => {
      const url = new URL(text(input, 'url'))
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('安装链接需要 HTTPS')
      const destination = path.join(this.root, 'pack-cache', randomUUID() + '.mrpack')
      await verifiedDownload.download({
        sources: [{ id: 'modmind', label: url.hostname, url: url.href }],
        destination,
        maxBytes: 512 * 1024 ** 2,
        signal: c.signal,
        trackActivity: false,
        validate: async (file) => {
          await this.instances.inspectPack(file)
        },
        onProgress: (p) => c.report('正在下载作品整合包', p.downloaded, p.total)
      })
      const detail = await this.instances.inspectPack(destination),
        instance = await this.instances.create(
          detail.name,
          detail.minecraft,
          detail.loader,
          detail.loaderVersion
        )
      await c.claimInstance?.(instance.id)
      await this.store.update((s) => {
        s.instances.find((x) => x.id === instance.id)!.pack = {
          kind: 'importPack',
          input: { path: destination },
          complete: false
        }
      })
      await this.installPack(instance.id, destination, c)
    })
    for (const kind of ['resource', 'communityInstall']) {
      const handler = this.tasks.handlers.get(kind)!
      this.tasks.handlers.set(kind, async (input, context) => {
        try {
          await handler(input, context)
        } catch (error) {
          if (input.newInstance === true && typeof input.id === 'string')
            await this.store.update((s) => {
              const item = s.instances.find((i) => i.id === input.id)
              if (item) item.status = 'error'
            })
          throw error
        }
      })
    }
  }
  private async installNewContent(
    id: string,
    context: TaskContext,
    install: () => Promise<void>
  ): Promise<void> {
    try {
      context.signal.throwIfAborted()
      await this.game.install(id, context)
      await this.store.update((s) => {
        s.instances.find((i) => i.id === id)!.status = 'new'
      })
      context.signal.throwIfAborted()
      await install()
      context.signal.throwIfAborted()
      await this.store.update((s) => {
        const item = s.instances.find((i) => i.id === id)!
        item.status = 'ready'
        if (item.contentInstall) item.contentInstall.complete = true
      })
    } catch (error) {
      await this.store.update((s) => {
        s.instances.find((i) => i.id === id)!.status = 'error'
      })
      throw error
    }
  }
  private async importCommunityMod(
    id: string,
    file: Awaited<ReturnType<ModMindWorks['file']>>,
    origin: NonNullable<Instance['communityPack']>,
    check: () => void
  ): Promise<void> {
    const relative = 'mods/' + file.artifact.name
    const target = await this.store.gameFile(id, relative)
    if ((await hashFile(target).catch(() => '')) !== origin.hash) {
      check()
      await this.content.importFiles(id, 'mods', [file.path])
    }
    check()
    await this.store.update((s) => {
      ;(s.instances.find((i) => i.id === id)!.communityFiles ??= {})[relative] = origin
    })
  }
  log = (text: string, level: 'info' | 'error' | 'warn' = 'info', instanceId?: string): void => {
    const line = { time: Date.now(), level, text: text.slice(0, 16384), instanceId }
    this.logs.push(line)
    if (this.logs.length > 1500) this.logs.splice(0, this.logs.length - 1500)
    this.notify('log', line)
  }
  async init({ discoverLocal = true } = {}): Promise<void> {
    await this.store.init()
    for (const item of this.store.state.instances.filter((instance) => instance.multiplayer?.temporary)) {
      const pid = item.multiplayer?.pid
      if (pid) {
        try {
          process.kill(pid, 0)
          continue
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue
        }
      }
      await this.cleanTemporary(item.id).catch((error) => this.log(String(error), 'warn'))
    }
    await this.accounts.init()
    await this.modmind.init()
    setDiagnosticSink((e) => {
      if (e.level === 'warning' || e.level === 'error')
        this.log(e.message, e.level === 'error' ? 'error' : 'warn')
    })
    this.log('Moko Launcher 已就绪')
    if (discoverLocal) this.discoverLocalGames()
  }
  discoverLocalGames(): void {
    void this.localGames.list().catch((error) => this.log(String(error), 'warn'))
  }
  snapshot(): Snapshot {
    return {
      ...structuredClone(this.store.state),
      root: this.root,
      version: packageInfo.version,
      running: Object.fromEntries(
        [...this.game.processes].map(([id, r]) => [
          id,
          { pid: r.child.pid, startedAt: r.startedAt, maxMemory: r.memory?.maxMemory }
        ])
      ),
      logs: [...this.logs],
      java: [...this.java.found],
      javaStatus: this.java.status,
      scanningLocal: this.localGames.scanning,
      friendRoom: this.friendRooms.room,
      publicRoomStatus: this.directory.status,
      modmindAccount: this.modmind.state
    }
  }
  private idle(id: string): void {
    const item = this.store.instance(id)
    if (this.tasks.busy(id)) throw new Error('实例有任务正在执行，请等待完成或取消')
    if (this.game.processes.has(id)) throw new Error('请先关闭这个实例的游戏')
    if (
      item.local &&
      this.store.state.instances.some(
        (other) =>
          other.id !== id &&
          other.local &&
          this.store.game(other.id).toLowerCase() === this.store.game(id).toLowerCase() &&
          this.game.processes.has(other.id)
      )
    )
      throw new Error('这个游戏目录中的其他版本正在运行，请先关闭游戏')
  }
  private async loadProjectArtwork(id: string, project: string, signal: AbortSignal) {
    if (!this.artwork.enabled || this.store.instance(id).artwork?.project) return
    try {
      const detail = await jsonRequest<{ icon_url?: string }>(
        `https://api.modrinth.com/v2/project/${encodeURIComponent(project)}`,
        { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) }
      )
      if (detail.icon_url) await this.artwork.project(id, detail.icon_url, signal)
    } catch {
      /* Optional project artwork uses the bundled fallback when offline. */
    }
  }
  private async installPack(
    id: string,
    file: string,
    c: TaskContext,
    inspectAs?: Awaited<ReturnType<Instances['inspectPack']>>
  ): Promise<void> {
    const detail = inspectAs ?? (await this.instances.inspectPack(file))
    if (this.artwork.enabled && !this.store.instance(id).artwork?.project) {
      try {
        await walkZip(file, async (zip, entry) => {
          if (
            ['icon.png', 'instance.png'].includes(entry.fileName) &&
            entry.uncompressedSize <= 12 * 1024 ** 2
          )
            await this.artwork.save(id, 'project', await readEntry(zip, entry, 12 * 1024 ** 2))
        })
      } catch {
        /* A missing or damaged optional icon keeps the bundled default. */
      }
    }
    await this.store.update((s) =>
      Object.assign(s.instances.find((x) => x.id === id)!, {
        minecraft: detail.minecraft,
        loader: detail.loader,
        loaderVersion: detail.loaderVersion,
        status: 'new'
      })
    )
    try {
      await this.game.install(id, c)
      if (detail.format === 'modrinth') await this.content.importMrpack(file, id, c)
      else if (detail.format === 'curseforge') await this.content.importCurseForge(file, id, c)
      else
        await extractZip(
          file,
          this.store.game(id),
          (name) =>
            name.startsWith('.minecraft/')
              ? name.slice(11)
              : name.startsWith('minecraft/')
                ? name.slice(10)
                : undefined,
          c.signal
        )
      await this.store.update((s) => {
        const instance = s.instances.find((x) => x.id === id)!
        instance.status = 'ready'
        if (instance.pack) instance.pack.complete = true
      })
    } catch (e) {
      await this.store.update((s) => {
        s.instances.find((x) => x.id === id)!.status = 'error'
      })
      throw e
    }
  }
  private async cleanTemporary(id: string): Promise<void> {
    const instance = this.store.state.instances.find((item) => item.id === id)
    if (!instance?.multiplayer?.temporary || this.game.processes.has(id)) return
    await this.instances.remove(id)
    await this.instances.purge(id)
  }
  private async playMultiplayer(id: string, address: string, saved?: string, room = false) {
    if (room && (this.friendRooms.room?.phase !== 'ready' || this.friendRooms.room.address !== address))
      throw new Error('房间已断开，请重新加入')
    const result = await this.game.launch(id, false, address)
    const child = this.game.processes.get(id)?.child
    if (child && room) this.friendRooms.attachGame(child)
    if (this.store.instance(id).multiplayer?.temporary) {
      const clean = () => void this.cleanTemporary(id).catch((error) => this.log(String(error), 'warn'))
      if (child && child.exitCode === null && child.signalCode === null) {
        child.once('exit', clean)
        child.once('error', clean)
        if (child.pid)
          await this.store
            .update((state) => {
              const profile = state.instances.find((item) => item.id === id)?.multiplayer
              if (profile) profile.pid = child.pid
            })
            .catch((error) => this.log(String(error), 'warn'))
      } else clean()
    }
    if (saved)
      await this.store
        .update((state) => {
          const server = state.servers?.find((entry) => entry.key === saved)
          if (server) {
            server.lastPlayed = Date.now()
            if (state.instances.find((item) => item.id === id)?.multiplayer?.temporary !== true)
              server.instanceId = id
          }
        })
        .catch((error) => this.log(String(error), 'warn'))
    return result
  }
  private async prepareMultiplayer(input: Record<string, unknown>, context: TaskContext): Promise<void> {
    const key = text(input, 'key', true),
      room = input.room === true
    const server = key ? this.multiplayer.server(key) : undefined
    const active = room ? this.friendRooms.room : undefined
    if (room && (active?.role !== 'guest' || active.phase !== 'ready' || !active.address))
      throw new Error('请先连接好友房间')
    if (room && active?.code !== text(input, 'roomCode')) throw new Error('好友房间已更改，请重新加入')
    const address = server?.card.address ?? active?.address
    if (!address) throw new Error('未找到联机地址')
    const currentUrl = server?.card.releaseUrl ?? active?.releaseUrl
    if (currentUrl !== text(input, 'releaseUrl')) throw new Error('联机版本已变更，请重新预览')
    const release = parseRelease(await this.multiplayer.preview(currentUrl, context.signal))
    if (releaseKey(release) !== text(input, 'releaseKey')) throw new Error('联机版本已变更，请重新预览')
    const full = input.full === true || release.clientPack?.mode === 'required'
    if (full && !release.clientPack) throw new Error('未提供完整整合包')
    const selected = Array.isArray(input.selected) ? [...new Set(input.selected)] : []
    if (selected.some((item) => typeof item !== 'string')) throw new Error('可选内容格式无效')
    const baseId = text(input, 'base', true)
    if (baseId) {
      const base = this.store.instance(baseId)
      if (!matchesRuntime(base, release)) throw new Error('当前实例的游戏或加载器版本与联机清单不同')
      await context.claimInstance?.(baseId)
    }
    const temporary = input.temporary === true
    const profile = this.multiplayer.profile(key || currentUrl, release, full, selected as string[], baseId)
    const files = selectedReleaseFiles(release, selected as string[])
    let instance: Instance | undefined
    let created = false
    try {
      if (!temporary) {
        const candidate = this.multiplayer.reusable(profile, release)
        if (candidate) {
          this.idle(candidate.id)
          await context.claimInstance?.(candidate.id)
          const identical = await Promise.all(
            files.map(async (file) => {
              const hash = fileHash(file)
              const target = await this.store.gameFile(candidate.id, file.path)
              return (await hashFile(target, hash.algorithm, context.signal).catch(() => '')) === hash.value
            })
          )
          if (identical.every(Boolean)) instance = candidate
        }
      }
      if (!instance) {
        const title = (server?.card.name ?? '好友联机') + (temporary ? ' · 临时' : ' · ' + release.releaseId)
        instance = await this.instances.create(
          title.slice(0, 80),
          release.minecraft,
          release.loader,
          release.loaderVersion
        )
        created = true
        const id = instance.id
        await context.claimInstance?.(id)
        await this.store.update((state) => {
          const target = state.instances.find((item) => item.id === id)!
          target.multiplayer = { profile, temporary }
          if (baseId) {
            const base = this.store.instance(baseId)
            Object.assign(target, {
              memory: base.memory,
              memoryMode: base.memoryMode,
              width: base.width,
              height: base.height,
              javaPath: base.javaPath
            })
          }
        })
        if (full) {
          const packed = await this.multiplayer.download(release.clientPack!.file, context, 1024 ** 3)
          const detail = await this.instances.inspectPack(packed)
          if (!matchesRuntime(detail, release))
            throw new Error('完整整合包与联机清单的游戏或加载器版本不一致')
          await this.installPack(id, packed, context, detail)
        } else await this.game.install(id, context)
        await this.multiplayer.applyFiles(id, files, context, baseId || undefined)
        await this.multiplayer.removeSupersededPackMods(id, files, context.signal)
        if (baseId) await this.multiplayer.addPersonalFiles(baseId, id, context)
      }
      context.signal.throwIfAborted()
      await this.playMultiplayer(instance.id, address, key || undefined, room)
    } catch (error) {
      if (created && instance && !this.game.processes.has(instance.id)) {
        await this.instances
          .remove(instance.id)
          .then(() => this.instances.purge(instance!.id))
          .catch((cleanupError) => this.log(String(cleanupError), 'warn'))
      }
      throw error
    }
  }
  async invoke(command: string, input: Record<string, unknown> = {}): Promise<any> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('操作参数格式无效')
    if (command.startsWith('app.update.')) {
      if (!this.appUpdater) throw new Error('应用更新服务尚未就绪')
      if (Object.keys(input).some((key) => key !== 'confirmed')) throw new Error('更新参数无效')
      return this.appUpdater.invoke(command.slice('app.update.'.length), input.confirmed === true)
    }
    if (command === 'creation.list') return this.creations.list(input.refresh === true)
    if (command === 'creation.directory') return (await this.creations.project(text(input, 'id'))).path
    if (command === 'creation.install') {
      const { project, artifact } = await this.creations.artifact(text(input, 'id'), text(input, 'artifact'))
      if (artifact.kind === 'modpack')
        return this.invoke('pack.import', { path: artifact.path, name: project.name })
      if (artifact.kind === 'other') throw new Error('此作品成品用于其他平台，请从项目目录取用')
      const target = this.store.instance(text(input, 'target'))
      if (
        artifact.kind === 'mods' &&
        (target.minecraft !== project.minecraft || target.loader !== project.loader)
      )
        throw new Error('请选择游戏版本和加载器匹配的实例')
      await this.invoke('content.import', { id: target.id, kind: artifact.kind, files: [artifact.path] })
      return { instance: this.store.instance(target.id) }
    }
    switch (command) {
      case 'server.claim.helper': {
        const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
        const template =
          resources && !resources.endsWith('electron\\dist\\resources')
            ? path.join(resources, 'claim/moko-claim-helper.jar')
            : path.resolve('assets/runtime/moko-claim-helper.jar')
        return createClaimHelper(input.claim as ServerClaim, text(input, 'path'), template)
      }
      case 'modmind.login':
      case 'modmind.openLogin':
        return this.modmind.openNativeLogin()
      case 'modmind.refresh':
        return this.modmind.refresh()
      case 'modmind.logout':
        await this.directory.stop()
        return this.modmind.logout()
      case 'modmind.community.state':
        return this.works.state()
      case 'modmind.community.terms':
        return this.works.terms()
      case 'modmind.community.acceptTerms':
        return this.works.acceptTerms(text(input, 'version'))
      case 'modmind.works.list': {
        if (input.scope !== undefined && !['mine', 'verified'].includes(String(input.scope)))
          throw new Error('作品范围无效')
        return this.works.list(
          text(input, 'query', true),
          text(input, 'category', true) || undefined,
          text(input, 'cursor', true) || undefined,
          input.scope !== 'verified'
        )
      }
      case 'modmind.works.detail':
        return this.works.detail(text(input, 'workId'))
      case 'modmind.works.prepare':
        return this.works.preview(text(input, 'workId'), text(input, 'versionId'), text(input, 'requestId'))
      case 'modmind.works.cancel':
        return this.works.cancelPreview(text(input, 'requestId'))
      case 'modmind.works.file':
        return this.works.multiplayerFile(
          text(input, 'workId'),
          text(input, 'versionId'),
          text(input, 'artifact', true)
        )
      case 'modmind.works.install': {
        const accountId = this.modmind.native.publicState.accountId
        if (!this.modmind.native.connected || !accountId) throw new Error('请先使用 ModMind 登录连接作品库')
        let id = text(input, 'id', true)
        if (input.newInstance === true) {
          if (id) throw new Error('新建游戏时请留空实例 id')
          const prepared = await this.works.prepare(text(input, 'workId'), text(input, 'versionId'))
          const artifact = prepared.artifacts.find((a) => a.artifact === text(input, 'artifact', true))
          if (!artifact || artifact.kind !== 'mod') throw new Error('请选择模组成品，整合包使用独立安装')
          const versions = text(input, 'game', true) ? [] : (await this.game.versions()).data
          const runtime = communityRuntime(
            artifact,
            prepared.work.compatibility,
            versions,
            text(input, 'game', true),
            text(input, 'loader', true)
          )
          if (this.modmind.native.publicState.accountId !== accountId)
            throw new Error('ModMind 账号已切换，请重新提交安装')
          const instance = await this.instances.create(
            text(input, 'name', true) || prepared.work.name.slice(0, 80),
            runtime.minecraft,
            runtime.loader
          )
          id = instance.id
        }
        if (id) this.idle(id)
        const request = {
          accountId,
          workId: text(input, 'workId'),
          versionId: text(input, 'versionId'),
          artifact: text(input, 'artifact', true),
          ...(id ? { id } : {}),
          ...(input.newInstance === true ? { newInstance: true } : {}),
          requestId: randomUUID()
        }
        if (input.newInstance === true)
          await this.store.update((s) => {
            s.instances.find((i) => i.id === id)!.contentInstall = {
              kind: 'communityInstall',
              input: request,
              complete: false
            }
          })
        const task = await this.tasks.start('communityInstall', '安装 ModMind 作品', request, id || undefined)
        return input.newInstance === true ? { instance: this.store.instance(id), task } : task
      }
      case 'directory.list':
        return this.directory.list(input.rooms === true)
      case 'server.publish': {
        const card = parseServerCard(input.card)
        await this.modmind.requireIdentity()
        const id = text(input, 'id', true)
        if (!id) return this.directory.transport.execute('server.publish', { card, revision: input.revision })
        this.idle(id)
        return this.tasks.exclusive(id, async () => {
          const release = await this.multiplayer.exportRelease(this.store.instance(id), input)
          return this.directory.transport.execute('server.publish', {
            card,
            release,
            revision: input.revision
          })
        })
      }
      case 'multiplayer.publish': {
        await this.modmind.requireIdentity()
        const id = text(input, 'id')
        this.idle(id)
        return this.tasks.exclusive(id, async () => {
          const release = await this.multiplayer.exportRelease(this.store.instance(id), input)
          return this.directory.transport.execute('release.publish', { release })
        })
      }
      case 'servers.mine':
      case 'server.claim':
      case 'server.verify':
      case 'server.unpublish':
      case 'server.invite':
      case 'server.accept':
      case 'server.revoke':
        await this.modmind.requireIdentity()
        return this.directory.transport.execute(command, input)
      case 'server.save':
        return this.multiplayer.save(input.card, text(input, 'key', true), text(input, 'url', true))
      case 'server.refresh':
        return this.multiplayer.updateServer(text(input, 'key'))
      case 'server.export': {
        const card = this.multiplayer.server(text(input, 'key')).card
        await atomicJson(text(input, 'path'), card)
        return card
      }
      case 'server.favorite':
      case 'server.remove': {
        const key = text(input, 'key')
        this.multiplayer.server(key)
        return this.store.update((state) => {
          const servers = (state.servers ??= [])
          const index = servers.findIndex((entry) => entry.key === key)
          if (index < 0) return
          if (command === 'server.remove') servers.splice(index, 1)
          else servers[index].favorite = input.favorite === true
        })
      }
      case 'multiplayer.preview': {
        const key = text(input, 'key', true)
        const releaseUrl = key
          ? this.multiplayer.server(key).card.releaseUrl
          : this.friendRooms.room?.releaseUrl
        const release = await this.multiplayer.preview(releaseUrl)
        return release && { release, releaseUrl, key: releaseKey(release) }
      }
      case 'multiplayer.export': {
        const id = text(input, 'id')
        this.idle(id)
        return this.tasks.exclusive(id, () =>
          this.multiplayer.exportRelease(this.store.instance(id), input, text(input, 'path'))
        )
      }
      case 'multiplayer.resources.search': {
        const instance = this.store.instance(text(input, 'id')),
          query = text(input, 'query', true)
        if (input.provider === 'curseforge') return this.multiplayer.searchCurseForge(instance, query)
        const results = await this.content.search(query, 'mod', instance.minecraft, instance.loader)
        return results.data.hits.map((hit) => ({
          id: hit.project_id,
          title: hit.localizedTitle || hit.title,
          icon: hit.icon_url,
          description: hit.description
        }))
      }
      case 'multiplayer.resources.versions': {
        const instance = this.store.instance(text(input, 'id')),
          project = text(input, 'project')
        if (input.provider === 'curseforge') return this.multiplayer.curseForgeVersions(instance, project)
        const results = await this.content.versions(project, instance.id)
        return results.data
          .filter((version) => version.loaders.includes(instance.loader))
          .slice(0, 30)
          .flatMap((version) => {
            const file = version.files.find((entry) => entry.primary) ?? version.files[0]
            if (!file?.hashes.sha512 || !file.filename.endsWith('.jar')) return []
            return [
              {
                name: version.name,
                dependencies: version.dependencies
                  .filter((dep) => dep.dependency_type === 'required')
                  .map((dep) => dep.project_id ?? dep.version_id)
                  .filter(Boolean),
                file: {
                  path: 'mods/' + file.filename,
                  sha512: file.hashes.sha512,
                  source: { provider: 'modrinth', projectId: version.project_id, versionId: version.id }
                }
              }
            ]
          })
      }
      case 'multiplayer.play': {
        const key = text(input, 'key', true),
          room = input.room === true
        const saved = key ? this.multiplayer.server(key) : undefined
        const active = room ? this.friendRooms.room : undefined
        if (room && (active?.role !== 'guest' || active.phase !== 'ready'))
          throw new Error('请先连接好友房间')
        const address = saved?.card.address ?? active?.address
        if (!address) throw new Error('请选择要加入的服务器或好友房间')
        if (saved?.card.releaseUrl || active?.releaseUrl) {
          if (!input.releaseKey) throw new Error('请先预览联机内容')
          if (
            this.store.state.jobs.some(
              (job) =>
                job.kind === 'multiplayerInstall' &&
                job.status === 'running' &&
                job.input.key === input.key &&
                job.input.room === input.room
            )
          )
            throw new Error('正在准备这个联机实例')
          return this.tasks.start('multiplayerInstall', '准备联机实例', {
            key: key || undefined,
            room,
            releaseKey: text(input, 'releaseKey'),
            releaseUrl: text(input, 'releaseUrl'),
            roomCode: active?.code,
            full: input.full === true,
            temporary: input.temporary === true,
            selected: input.selected,
            base: input.base
          })
        }
        const id = text(input, 'id')
        this.idle(id)
        if (saved && !matchesServerRuntime(this.store.instance(id), saved.card))
          throw new Error('请选择与服务器游戏版本和加载器匹配的实例')
        return this.tasks.exclusive(id, () => this.playMultiplayer(id, address, key || undefined, room))
      }
      case 'friend.host': {
        this.friendRooms.assertAvailable()
        const id = text(input, 'id')
        const node = parseSharedNode(text(input, 'node', true))
        const account = this.store.state.accounts.find(
          (entry) => entry.id === this.store.state.selectedAccount
        )
        if (!account) throw new Error('请先选择游戏账号')
        const releaseUrl = text(input, 'releaseUrl', true)
        if (releaseUrl) {
          const release = await this.multiplayer.preview(releaseUrl)
          if (!release || !matchesRuntime(this.store.instance(id), release))
            throw new Error('房主实例与邀请清单的游戏或加载器版本不同')
        }
        let game = this.game.processes.get(id)?.child
        if (!game) {
          this.idle(id)
          await this.tasks.exclusive(id, () => this.game.launch(id))
          game = this.game.processes.get(id)?.child
        }
        if (!game) throw new Error('游戏已退出，请重新启动后开房')
        this.hostingId = id
        this.friendRooms.start('host', account.name, undefined, releaseUrl || undefined, game, node)
        return
      }
      case 'friend.public': {
        if (input.visible !== true) return this.directory.stop()
        const room = this.friendRooms.room
        if (!this.hostingId || room?.role !== 'host' || room.phase !== 'ready' || !room.code)
          throw new Error('房间开放后才能公开')
        if (this.directory.status) throw new Error('房间已经开启公开展示')
        await this.modmind.requireIdentity()
        const instance = this.store.instance(this.hostingId)
        const entry = parsePublicRoom({
          code: room.code,
          name: text(input, 'name'),
          minecraft: instance.minecraft,
          loader: instance.loader,
          players: room.members?.length || 1,
          releaseUrl: room.releaseUrl,
          node: room.node
        })
        this.directory.start(() => {
          const current = this.friendRooms.room
          if (current?.phase !== 'ready' || current.code !== entry.code) return undefined
          return { ...entry, players: Math.min(256, current.members?.length || 1) }
        })
        return
      }
      case 'friend.join': {
        const account = this.store.state.accounts.find(
          (entry) => entry.id === this.store.state.selectedAccount
        )
        if (!account) throw new Error('请先选择游戏账号')
        this.friendRooms.start(
          'guest',
          account.name,
          text(input, 'invite'),
          undefined,
          undefined,
          text(input, 'node', true)
        )
        return
      }
      case 'friend.leave':
        await Promise.all([this.directory.stop(), this.friendRooms.leave()])
        return
      case 'state':
        return this.snapshot()
      case 'versions':
        return this.game.versions(input.refresh === true)
      case 'loaders': {
        const loader = text(input, 'loader') as Loader
        if (!['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'].includes(loader))
          throw new Error('加载器无效')
        return this.game.loaders(text(input, 'game'), loader)
      }
      case 'instance.create': {
        const i = await this.instances.create(
          text(input, 'name'),
          text(input, 'game'),
          (text(input, 'loader', true) || 'vanilla') as Loader,
          text(input, 'loaderVersion', true)
        )
        return {
          instance: i,
          task:
            input.install === false
              ? undefined
              : await this.tasks.start(
                  'install',
                  `安装 ${i.name}`,
                  { id: i.id, allowJava: input.allowJava !== false },
                  i.id
                )
        }
      }
      case 'instance.select': {
        const id = text(input, 'id')
        this.store.instance(id)
        await this.store.update((s) => {
          s.selectedInstance = id
        })
        return
      }
      case 'instance.patch': {
        const id = text(input, 'id')
        this.idle(id)
        const { id: _, ...changes } = input
        return this.instances.patch(id, changes)
      }
      case 'instance.remove': {
        const id = text(input, 'id')
        this.idle(id)
        return this.instances.remove(id)
      }
      case 'instance.trash':
        return this.instances.trash()
      case 'instance.restore':
        return this.instances.undelete(text(input, 'id'))
      case 'instance.purge':
        if (input.confirmed !== true) throw new Error('永久删除需要明确确认')
        return this.instances.purge(text(input, 'id'))
      case 'instance.emptyTrash':
        if (input.confirmed !== true) throw new Error('清空回收站需要明确确认')
        for (const item of await this.instances.trash()) await this.instances.purge(item.id)
        return
      case 'instance.clone':
      case 'instance.install':
      case 'instance.backup':
      case 'instance.restoreBackup':
      case 'instance.export': {
        const id = text(input, 'id')
        this.idle(id)
        const item = this.store.instance(id)
        if (command === 'instance.install' && item.contentInstall?.complete === false)
          return this.tasks.start(
            item.contentInstall.kind,
            `继续安装 ${item.name}`,
            { ...item.contentInstall.input, id },
            id
          )
        if (command === 'instance.install' && item.pack?.complete === false)
          return this.tasks.start(
            item.pack.kind,
            `继续安装整合包 ${item.name}`,
            { ...item.pack.input, id },
            id
          )
        const map: Record<string, string> = {
          'instance.clone': 'clone',
          'instance.install': 'install',
          'instance.backup': 'backup',
          'instance.restoreBackup': 'restore',
          'instance.export': 'export'
        }
        if (command === 'instance.restoreBackup' && input.confirmed !== true)
          throw new Error('恢复备份需要明确确认')
        return this.tasks.start(
          map[command],
          `${command === 'instance.clone' ? '复制' : command === 'instance.backup' ? '备份' : command === 'instance.restoreBackup' ? '恢复' : command === 'instance.export' ? '导出' : '安装 / 修复'} ${item.name}`,
          input,
          id
        )
      }
      case 'instance.backups':
        return this.instances.backups(text(input, 'id'))
      case 'instance.inspect': {
        const result = await this.instances.inspectDirectory(text(input, 'path'))
        await this.localGames.remember(result)
        return result
      }
      case 'instance.discover':
        return this.localGames.list(input.refresh === true)
      case 'instance.artwork': {
        const id = text(input, 'id'),
          slot = text(input, 'slot') as ArtworkSlot
        this.store.instance(id)
        return this.tasks.exclusive(id, () =>
          this.artwork.set(id, slot, input.reset === true ? undefined : text(input, 'path'))
        )
      }
      case 'instance.artwork.project': {
        const id = text(input, 'id'),
          item = this.store.instance(id)
        if (item.source) await this.loadProjectArtwork(id, item.source.projectId, AbortSignal.timeout(9000))
        return
      }
      case 'instance.import':
        return this.tasks.start('importDirectory', '导入本地游戏', input)
      case 'game.memory':
        return this.game.memory(text(input, 'id'), input)
      case 'game.launch': {
        const id = text(input, 'id')
        this.idle(id)
        return this.tasks.exclusive(id, () => this.game.launch(id, input.dryRun === true))
      }
      case 'game.stop':
        return this.game.stop(text(input, 'id'))
      case 'account.offline':
        return this.accounts.addOffline(text(input, 'name'))
      case 'account.microsoft':
        return this.accounts.beginLogin()
      case 'account.pcl.inspect':
        return this.accounts.inspectPcl()
      case 'account.pcl.sync':
        return this.accounts.syncPcl(text(input, 'uuid'))
      case 'account.pcl.cancel':
        return this.accounts.cancelPclSync()
      case 'account.patch':
        return this.skins.patch(text(input, 'id'), input)
      case 'account.skin.preview':
        return this.skins.preview(text(input, 'path'))
      case 'account.skin.refresh':
        return this.skins.refresh(text(input, 'id'), input.refresh === true)
      case 'account.cancel':
        return this.accounts.cancelLogin()
      case 'account.remove':
        return this.accounts.remove(text(input, 'id'))
      case 'account.select': {
        const id = text(input, 'id')
        if (!this.store.state.accounts.some((x) => x.id === id)) throw new Error('账号不存在')
        return this.store.update((s) => {
          s.selectedAccount = id
        })
      }
      case 'java.scan':
        return this.java.scan(input.refresh !== false)
      case 'java.add': {
        const executable = text(input, 'path')
        await this.store.update((s) => {
          if (!s.settings.javaPaths.includes(executable)) s.settings.javaPaths.push(executable)
        })
        return this.java.pathsChanged()
      }
      case 'java.install': {
        const major = Number(input.major)
        if (![8, 16, 17, 21, 25].includes(major)) throw new Error('Java 版本无效')
        return this.tasks.start('java', `安装 Java ${major}`, { major })
      }
      case 'task.cancel':
        return this.tasks.cancel(text(input, 'id'))
      case 'task.retry':
        return this.tasks.retry(text(input, 'id'))
      case 'resources.search': {
        const type = text(input, 'type')
        if (!['mod', 'modpack', 'resourcepack', 'shader'].includes(type)) throw new Error('资源类型无效')
        return this.content.search(
          text(input, 'query', true),
          type,
          text(input, 'game', true) || undefined,
          text(input, 'loader', true) || undefined,
          Number(input.offset) || 0,
          { sort: input.sort, categories: input.categories }
        )
      }
      case 'resources.versions':
        return this.content.versions(text(input, 'project'), text(input, 'id', true) || undefined)
      case 'resources.project':
        return this.content.project(text(input, 'project'))
      case 'resources.plan':
        return this.content.plan(text(input, 'project'), text(input, 'version', true) || undefined, {
          id: text(input, 'id', true) || undefined,
          game: text(input, 'game', true) || undefined,
          loader: text(input, 'loader', true) || undefined
        })
      case 'resources.newPlan':
        return this.content.newPlan(
          text(input, 'project'),
          text(input, 'version'),
          text(input, 'game', true),
          text(input, 'loader', true)
        )
      case 'resources.install': {
        if (input.newInstance === true) {
          if (text(input, 'id', true)) throw new Error('新建游戏时请留空实例 id')
          const plan = await this.content.newPlan(
            text(input, 'project'),
            text(input, 'version'),
            text(input, 'game', true),
            text(input, 'loader', true)
          )
          if (plan.issues.length) throw new Error(plan.issues.join('；'))
          const root = plan.nodes.find((node) => node.project.project_id === plan.root)!
          if (kind(input) !== root.kind) throw new Error('资源类型与安装目录不匹配')
          const instance = await this.instances.create(
            text(input, 'name', true) || plan.name.slice(0, 80),
            plan.runtime.minecraft,
            plan.runtime.loader
          )
          const request = {
            id: instance.id,
            project: root.project.project_id,
            version: root.version.id,
            kind: root.kind,
            newInstance: true
          }
          await this.store.update((s) => {
            s.instances.find((i) => i.id === instance.id)!.contentInstall = {
              kind: 'resource',
              input: request,
              complete: false
            }
          })
          return {
            instance,
            task: await this.tasks.start('resource', `新建并安装 ${instance.name}`, request, instance.id)
          }
        }
        const id = text(input, 'id')
        this.idle(id)
        kind(input)
        return this.tasks.start('resource', '安装 / 更新资源', input, id)
      }
      case 'content.list':
        return this.content.list(text(input, 'id'), kind(input))
      case 'content.batch': {
        const id = text(input, 'id')
        this.idle(id)
        const action = text(input, 'action')
        if (!['enable', 'disable', 'remove'].includes(action) || !Array.isArray(input.names))
          throw new Error('批量操作参数无效')
        return this.tasks.exclusive(id, () =>
          this.content.batch(
            id,
            kind(input),
            input.names as string[],
            action as 'enable' | 'disable' | 'remove'
          )
        )
      }
      case 'content.toggle':
      case 'content.remove': {
        const id = text(input, 'id')
        this.idle(id)
        return this.tasks.exclusive(id, () =>
          command === 'content.toggle'
            ? this.content.toggle(id, kind(input), text(input, 'name'))
            : this.content.remove(id, kind(input), text(input, 'name'))
        )
      }
      case 'content.import': {
        const id = text(input, 'id')
        this.idle(id)
        if (!Array.isArray(input.files) || input.files.some((x) => typeof x !== 'string'))
          throw new Error('文件列表无效')
        return this.tasks.exclusive(id, () =>
          this.content.importFiles(id, kind(input), input.files as string[])
        )
      }
      case 'content.updates':
        return this.content.updates(text(input, 'id'))
      case 'pack.inspect':
        return this.instances.inspectPack(text(input, 'path'))
      case 'pack.url': {
        const url = new URL(text(input, 'url'))
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('安装链接需要 HTTPS')
        return this.tasks.start('packUrl', '安装 ModMind 作品', { url: url.href })
      }
      case 'pack.import': {
        const file = text(input, 'path'),
          detail = await this.instances.inspectPack(file),
          i = await this.instances.create(
            text(input, 'name', true) || detail.name,
            detail.minecraft,
            detail.loader,
            detail.loaderVersion
          )
        await this.store.update((s) => {
          s.instances.find((x) => x.id === i.id)!.pack = {
            kind: 'importPack',
            input: { path: file },
            complete: false
          }
        })
        return {
          instance: i,
          task: await this.tasks.start('importPack', `导入 ${i.name}`, { id: i.id, path: file }, i.id)
        }
      }
      case 'pack.remote': {
        const project = text(input, 'project'),
          version = await jsonRequest<ResourceVersion>(
            `https://api.modrinth.com/v2/version/${encodeURIComponent(text(input, 'version'))}`
          )
        if (version.project_id !== project) throw new Error('整合包版本不匹配')
        const loader = (version.loaders.find((x) => ['fabric', 'quilt', 'forge', 'neoforge'].includes(x)) ??
          'vanilla') as Loader
        const i = await this.instances.create(text(input, 'name'), version.game_versions[0], loader)
        await this.store.update((s) => {
          const item = s.instances.find((x) => x.id === i.id)!
          item.pack = { kind: 'remotePack', input: { version: version.id }, complete: false }
          item.source = { projectId: version.project_id, versionId: version.id }
        })
        return {
          instance: i,
          task: await this.tasks.start(
            'remotePack',
            `安装 ${i.name}`,
            { id: i.id, version: version.id },
            i.id
          )
        }
      }
      case 'settings.save':
        return this.saveSettings(input)
      case 'game.gpus':
        return listGameGpus()
      case 'appearance.background.import': {
        const media = await importBackgroundMedia(text(input, 'path'), this.root)
        try {
          await this.setBackgroundMedia(media)
        } catch (error) {
          await removeBackgroundMedia(this.root, media.file).catch(() => {})
          throw error
        }
        return media
      }
      case 'appearance.background.remove':
        return this.setBackgroundMedia(null)
      case 'diagnostics.export':
        return this.diagnostics(text(input, 'path'))
      default:
        throw new Error(`未知操作：${command}`)
    }
  }
  private async saveSettings(input: Record<string, unknown>): Promise<void> {
    const { themePreset, customThemeColors, background, ...settings } = input
    const allowed = [
      'theme',
      'memory',
      'memoryMode',
      'gameGpu',
      'downloadSource',
      'closeOnLaunch',
      'enableMcp',
      'mcpPort'
    ]
    if (Object.keys(settings).some((x) => !allowed.includes(x))) throw new Error('设置包含未知字段')
    validateMemory(input)
    if (input.memory !== undefined && input.memoryMode === undefined) settings.memoryMode = 'manual'
    if (input.theme !== undefined && !['light', 'dark', 'system'].includes(String(input.theme)))
      throw new Error('外观选项无效')
    if (
      themePreset !== undefined &&
      themePreset !== 'moko' &&
      !themePresets.some((preset) => preset.id === themePreset)
    )
      throw new Error('配色预设无效')
    if (
      background !== undefined &&
      (!background ||
        typeof background !== 'object' ||
        Array.isArray(background) ||
        Object.keys(background).some((key) => !['opacity', 'blur', 'fit', 'paused'].includes(key)))
    )
      throw new Error('背景设置无效')
    if (
      input.downloadSource !== undefined &&
      !['auto', 'official', 'mirror'].includes(String(input.downloadSource))
    )
      throw new Error('下载源无效')
    for (const key of ['closeOnLaunch', 'enableMcp'])
      if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new Error('开关格式无效')
    if (
      input.mcpPort !== undefined &&
      (!Number.isSafeInteger(input.mcpPort) || Number(input.mcpPort) < 1024 || Number(input.mcpPort) > 65535)
    )
      throw new Error('MCP 端口范围为 1024–65535')
    const save = () =>
      this.store.update(({ settings: current }) => {
        Object.assign(current, settings)
        if (themePreset !== undefined) current.themePreset = themePreset as typeof current.themePreset
        if (customThemeColors !== undefined)
          current.customThemeColors = normalizeCustomThemeColors(customThemeColors)
        if (background !== undefined)
          current.background = normalizeBackground({ ...current.background, ...(background as object) })
      })
    if (input.gameGpu === undefined) await save()
    else
      await withGameGpu(async () => {
        await validateGameGpu(input.gameGpu)
        if (input.gameGpu === 'system') await resetGameGpu(this.root)
        await save()
      })
    this.notify('settings.changed')
  }
  private async setBackgroundMedia(media: BackgroundMedia | null): Promise<void> {
    let previous: string | undefined
    await this.store.update(({ settings }) => {
      const background = normalizeBackground(settings.background)
      previous = background.media?.file
      settings.background = { ...background, media }
    })
    if (previous) await removeBackgroundMedia(this.root, previous).catch(() => {})
  }
  private async diagnostics(destination: string): Promise<void> {
    const stage = path.join(this.root, 'diagnostics', randomUUID())
    await fs.mkdir(stage, { recursive: true })
    try {
      await atomicJson(path.join(stage, 'report.json'), {
        version: packageInfo.version,
        platform: process.platform,
        arch: process.arch,
        os: os.release(),
        memory: os.totalmem(),
        instances: this.store.state.instances,
        java: await this.java.scan(false),
        tasks: this.store.state.jobs.map(({ input, ...j }) => j),
        logs: this.logs
      })
      await createZip(stage, destination)
    } finally {
      await noLinks(this.root, stage)
      if (path.resolve(stage).startsWith(path.resolve(this.root) + path.sep))
        await fs.rm(stage, { recursive: true, force: true })
    }
  }
  async shutdown(): Promise<void> {
    await this.modmind.shutdown()
    this.accounts.cancelLogin()
    this.accounts.cancelPclSync()
    await Promise.all([this.directory.stop(), this.friendRooms.leave()])
    await this.offlineSkin.close()
    await this.tasks.shutdown()
    if (this.localGames.scanning) await this.localGames.list().catch(() => {})
    await verifiedDownload.shutdown()
  }
}
