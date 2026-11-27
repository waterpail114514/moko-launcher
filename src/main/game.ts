import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execFile, type ChildProcess } from 'node:child_process'
import { launch, Version, generateArguments } from '@xmcl/core'
import type { Loader, GameVersion, Catalog, JavaInfo, MemoryAllocation } from '../shared/types'
import { Store, noLinks } from './storage'
import { Accounts } from './accounts'
import { JavaManager, javaMajorFor } from './java'
import { CatalogCache, jsonRequest, requestFetch, getDispatcher } from './network'
import type { TaskContext } from './tasks'
import { resolveLocalVersion } from './localGame'
import type { OfflineSkin } from './offlineSkin'
import { launchUsesHashedAssets, prepareFirstLaunchOptions } from './launchPreparation'
import { launchWithGameGpu } from './gameGpu'
import {
  runMinecraftTaskWithRecovery,
  minecraftDownloadRecoveryOptions
} from './vendor/modmind/minecraftTaskRecovery'
import {
  MINECRAFT_VERSION_MANIFEST_SOURCES,
  BMCLAPI_BASE_URL as MIRROR
} from './vendor/modmind/minecraftVersionManifest'
import { withToolInstallLock } from './vendor/modmind/managedToolInstall'
import { serverAddress } from './serverRelease'
import { allocateMemory, enabledModCount, validateMemory, withoutHeapArguments } from './memory'

const NEOFORGE_OFFICIAL_MAVEN = 'https://maven.neoforged.net/releases'
const NEOFORGE_CDN_MAVEN = 'https://neoforged.forgecdn.net/releases'
const NEOFORGE_QLU_MAVEN = 'https://mirrors4.qlu.edu.cn/bmclapi'

async function readNeoForgeCatalog(url: string): Promise<string[]> {
  const response = await requestFetch(url, { signal: AbortSignal.timeout(8000) })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(`HTTP ${response.status}`)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.length
      if (size > 2 * 1024 ** 2) throw new Error('目录过大')
      chunks.push(chunk.value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  const xml = Buffer.concat(chunks).toString('utf8')
  const list =
    /^\s*(?:<\?xml[^>]*\?>\s*)?<metadata(?:\s[^>]*)?>[\s\S]*?<versions>([\s\S]*?)<\/versions>[\s\S]*<\/metadata>\s*$/.exec(
      xml
    )?.[1] ?? ''
  const versions = [...list.matchAll(/<version>\s*([\w.+-]+)\s*<\/version>/g)].map((match) => match[1])
  if (!versions.length) throw new Error('目录格式异常')
  return versions
}

export class Game {
  readonly processes = new Map<
    string,
    { child: ChildProcess; startedAt: number; memory?: MemoryAllocation }
  >()
  constructor(
    readonly store: Store,
    readonly java: JavaManager,
    private accounts: Accounts,
    readonly cache: CatalogCache,
    private log: (text: string, level?: 'info' | 'error' | 'warn', id?: string) => void,
    private changed: () => void,
    private offlineSkin?: OfflineSkin
  ) {}
  async versions(refresh = false): Promise<Catalog<GameVersion[]>> {
    return this.cache.get(
      'minecraft-versions',
      async () => {
        const sources = [...MINECRAFT_VERSION_MANIFEST_SOURCES]
        if (this.store.state.settings.downloadSource === 'official') sources.reverse()
        const failures: string[] = []
        for (const source of sources)
          try {
            const data = await jsonRequest<{ versions: GameVersion[] }>(source.url, {
              signal: AbortSignal.timeout(10000)
            })
            if (!Array.isArray(data.versions)) throw new Error('版本列表格式异常')
            return data.versions
          } catch (e) {
            failures.push(source.label + ': ' + String(e))
          }
        throw new Error('获取版本列表失败：' + failures.join('；'))
      },
      refresh
    )
  }
  async loaders(game: string, loader: Loader): Promise<Catalog<string[]>> {
    if (loader === 'vanilla') return { data: [], cached: false, stale: false }
    return this.cache.get(`loaders:${game}:${loader}`, async () => {
      if (loader === 'fabric' || loader === 'quilt') {
        const host = loader === 'fabric' ? 'https://meta.fabricmc.net' : 'https://meta.quiltmc.org'
        const result = await jsonRequest<any[]>(`${host}/v2/versions/loader/${encodeURIComponent(game)}`)
        return result.map((x) => x.loader?.version).filter(Boolean)
      }
      if (loader === 'forge') {
        const rows = await jsonRequest<any[]>(`${MIRROR}/forge/minecraft/${encodeURIComponent(game)}`)
        return [...new Set<string>(rows.map((x) => x.version))].reverse()
      }
      return this.neoForgeVersions(game)
    })
  }
  private async neoForgeVersions(game: string): Promise<string[]> {
    const legacy = game === '1.20.1'
    const artifact = legacy ? 'forge' : 'neoforge'
    const [major, minor, patch = '0'] = game.split('.')
    const prefix = legacy ? '1.20.1-' : major === '1' ? `${minor}.${patch}.` : `${major}.${minor}.`
    const mirrors = [`${MIRROR}/maven`, ...(legacy ? [] : [NEOFORGE_QLU_MAVEN]), NEOFORGE_CDN_MAVEN]
    const failures: string[] = []
    for (const host of this.hosts([NEOFORGE_OFFICIAL_MAVEN], mirrors)) {
      const label = new URL(host).hostname
      try {
        const versions = await readNeoForgeCatalog(`${host}/net/neoforged/${artifact}/maven-metadata.xml`)
        const matches = versions.filter((version) => version.startsWith(prefix))
        if (matches.length || host === NEOFORGE_OFFICIAL_MAVEN) return matches.reverse()
        failures.push(`${label} 缺少 ${game} 的版本`)
      } catch (error) {
        const message =
          error instanceof Error
            ? error.name === 'TimeoutError'
              ? '请求超时'
              : error instanceof TypeError
                ? '网络请求失败'
                : error.message
            : String(error)
        failures.push(`${label} ${message}`)
      }
    }
    throw new Error(`NeoForge 版本列表获取失败：${failures.join('；')}`)
  }
  private hosts(official: string[], mirror: string[]): string[] {
    return this.store.state.settings.downloadSource === 'official'
      ? [...official, ...mirror]
      : [...mirror, ...official]
  }
  private options(attempt: number) {
    const maven = this.hosts(['https://libraries.minecraft.net'], [`${MIRROR}/maven`]),
      assets = this.hosts(['https://resources.download.minecraft.net'], [`${MIRROR}/assets`])
    return {
      dispatcher: getDispatcher(),
      fetch: requestFetch,
      assetsHost: attempt % 2 ? assets : [...assets].reverse(),
      mavenHost: attempt % 2 ? maven : [...maven].reverse(),
      assetsDownloadConcurrency: 4,
      librariesDownloadConcurrency: 4,
      useHashForAssetsIndex: true,
      ...minecraftDownloadRecoveryOptions(attempt)
    }
  }
  async install(id: string, context: TaskContext, allowJava = true): Promise<void> {
    let instance = this.store.instance(id)
    if (instance.local) await this.store.ensureGame(id)
    if (this.processes.has(id)) throw new Error('请先关闭此实例的游戏')
    const {
      installTask,
      installDependenciesTask,
      installFabric,
      installQuiltVersion,
      installForgeTask,
      installNeoForgedTask
    } = await import('@xmcl/installer')
    let java
    try {
      java = await this.java.resolve(instance.minecraft, instance.javaPath)
    } catch (e) {
      if (!allowJava) throw e
      await this.java.install(javaMajorFor(instance.minecraft), context)
      java = await this.java.resolve(instance.minecraft, instance.javaPath)
    }
    const javaPath = java.path,
      resourceRoot = path.join(this.store.root, 'runtime')
    if (instance.local) {
      await this.store.ensureGame(id)
      const originalRoot = instance.resourceRoot!,
        resolved = await resolveLocalVersion(originalRoot, instance.versionId!)
      await withToolInstallLock(originalRoot, context.signal, async () => {
        await runMinecraftTaskWithRecovery({
          signal: context.signal,
          createTask: (attempt) => installDependenciesTask(resolved.version, this.options(attempt)),
          onUpdate: (task) => context.report('正在校验原目录的游戏依赖', task.progress, task.total),
          onRetry: (attempt) => context.report(`正在切换下载源重试（${attempt}/3）`)
        })
      })
      await this.store.update((state) => {
        const item = state.instances.find((item) => item.id === id)!
        item.status = 'ready'
        item.unavailable = undefined
      })
      return
    }
    await withToolInstallLock(resourceRoot, context.signal, async () => {
      context.report('正在获取 Minecraft 安装清单')
      const versions = await this.versions()
      const metadata = versions.data.find((x) => x.id === instance.minecraft)
      if (!metadata) throw new Error(`版本列表没有 ${instance.minecraft}，请刷新后重试`)
      const run = <T>(title: string, createTask: (attempt: number) => import('@xmcl/task').Task<T>) =>
        runMinecraftTaskWithRecovery({
          signal: context.signal,
          createTask,
          onUpdate: (task) => context.report(title, task.progress, task.total),
          onRetry: (attempt) => context.report(`正在切换下载源重试（${attempt}/3）`)
        })
      let resolved = await run('正在下载游戏与公共资源', (attempt) =>
        installTask(metadata, resourceRoot, {
          ...this.options(attempt),
          json: this.hosts(
            [metadata.url],
            [`${MIRROR}/version/${encodeURIComponent(instance.minecraft)}/json`]
          ),
          client: (version) =>
            this.hosts(version.downloads.client ? [version.downloads.client.url] : [], [
              `${MIRROR}/version/${encodeURIComponent(instance.minecraft)}/client`
            ])
        })
      )
      let versionId = instance.minecraft
      if (instance.loader !== 'vanilla') {
        const loaderVersion =
          instance.loaderVersion ?? (await this.loaders(instance.minecraft, instance.loader)).data[0]
        if (!loaderVersion) throw new Error(`没有找到适用于 ${instance.minecraft} 的 ${instance.loader} 版本`)
        context.report(`正在安装 ${instance.loader} ${loaderVersion}`)
        if (instance.loader === 'fabric')
          versionId = await installFabric({
            minecraft: resourceRoot,
            minecraftVersion: instance.minecraft,
            version: loaderVersion,
            signal: context.signal,
            fetch: requestFetch
          })
        else if (instance.loader === 'quilt')
          versionId = await installQuiltVersion({
            minecraft: resourceRoot,
            minecraftVersion: instance.minecraft,
            version: loaderVersion,
            side: 'client',
            signal: context.signal,
            fetch: requestFetch
          })
        else if (instance.loader === 'forge') {
          const normalized = loaderVersion.replace(
            new RegExp('^' + instance.minecraft.replaceAll('.', '\\.') + '-'),
            ''
          )
          const artifact = `${instance.minecraft}-${normalized}`
          versionId = await run('正在安装 Forge', (attempt) =>
            installForgeTask(
              {
                mcversion: instance.minecraft,
                version: normalized,
                installer: {
                  path: `https://maven.minecraftforge.net/net/minecraftforge/forge/${artifact}/forge-${artifact}-installer.jar`
                }
              },
              resourceRoot,
              {
                ...this.options(attempt),
                java: javaPath,
                side: 'client',
                mavenHost: this.hosts(['https://maven.minecraftforge.net'], [`${MIRROR}/maven`])
              }
            )
          )
        } else
          versionId = await run('正在安装 NeoForge', (attempt) =>
            installNeoForgedTask(
              instance.minecraft === '1.20.1' ? 'forge' : 'neoforge',
              loaderVersion,
              resourceRoot,
              {
                ...this.options(attempt),
                java: javaPath,
                side: 'client',
                mavenHost: this.hosts([NEOFORGE_OFFICIAL_MAVEN], [`${MIRROR}/maven`])
              }
            )
          )
        resolved = await Version.parse(resourceRoot, versionId)
        await run('正在校验加载器资源与依赖', (attempt) =>
          installDependenciesTask(resolved, this.options(attempt))
        )
        await this.store.update((s) => {
          s.instances.find((x) => x.id === id)!.loaderVersion = loaderVersion
        })
      }
      context.signal.throwIfAborted()
      await fs.mkdir(this.store.game(id), { recursive: true })
      await this.store.update((s) =>
        Object.assign(s.instances.find((x) => x.id === id)!, {
          status:
            s.instances.find((x) => x.id === id)!.pack?.complete === false ||
            s.instances.find((x) => x.id === id)!.contentInstall?.complete === false
              ? 'new'
              : 'ready',
          versionId,
          resourceRoot
        })
      )
    })
  }
  async memory(id: string, input: Record<string, unknown> = {}, java?: JavaInfo): Promise<MemoryAllocation> {
    validateMemory(input, true)
    const instance = { ...this.store.instance(id) }
    if (input.memoryMode !== undefined) instance.memoryMode = input.memoryMode as typeof instance.memoryMode
    if (input.memory !== undefined) instance.memory = input.memory as number
    const gamePath = await this.store.ensureGame(id)
    await noLinks(gamePath, path.join(gamePath, 'mods'))
    const selectedJava =
      java ??
      (instance.javaPath
        ? this.java.found.find((entry) => entry.path === instance.javaPath)
        : this.java.found.find((entry) => entry.major === javaMajorFor(instance.minecraft)))
    return allocateMemory(instance, this.store.state.settings, await enabledModCount(gamePath), selectedJava)
  }
  async launch(
    id: string,
    dryRun = false,
    address?: string
  ): Promise<{
    pid?: number
    java: string
    version: string
    gamePath?: string
    argumentCount?: number
    memory?: MemoryAllocation
  }> {
    const instance = this.store.instance(id)
    if (instance.pack?.complete === false) throw new Error('整合包尚未安装完成，请先继续安装整合包')
    if (instance.contentInstall?.complete === false)
      throw new Error('资源和游戏环境尚未安装完成，请先继续安装')
    if (this.processes.has(id)) throw new Error('这个实例已经在运行')
    if (instance.status !== 'ready' || !instance.versionId)
      throw new Error('实例尚未安装完成，请先安装或修复')
    const { account, accessToken } = await this.accounts.forLaunch(),
      java = await this.java.resolve(instance.minecraft, instance.javaPath)
    const resourceRoot = instance.resourceRoot ?? path.join(this.store.root, 'runtime')
    const { version } = await resolveLocalVersion(resourceRoot, instance.versionId)
    const gamePath = await this.store.ensureGame(id)
    const memory = await this.memory(id, {}, java)
    const skinArguments = (await this.offlineSkin?.arguments(account, dryRun)) ?? []
    if (!instance.local) await fs.mkdir(gamePath, { recursive: true })
    const target = address ? serverAddress(address) : undefined
    const quickPlay = version.arguments.game.some((arg) =>
      typeof arg === 'string'
        ? arg === '--quickPlayMultiplayer'
        : (Array.isArray(arg.value) ? arg.value : [arg.value]).includes('--quickPlayMultiplayer')
    )
    const options = {
      gamePath,
      resourcePath: resourceRoot,
      version,
      javaPath: java.path,
      gameProfile: { id: account.uuid, name: account.name },
      accessToken,
      userType: account.kind === 'microsoft' ? ('mojang' as const) : ('legacy' as const),
      launcherName: 'Moko Launcher',
      launcherBrand: 'Moko',
      ...(target &&
        (quickPlay
          ? { quickPlayMultiplayer: target.value }
          : { server: { ip: target.host, port: target.port } })),
      minMemory: Math.min(512, memory.maxMemory),
      maxMemory: memory.maxMemory,
      resolution: { width: instance.width, height: instance.height },
      extraJVMArgs: [...withoutHeapArguments(instance.jvmArgs), ...skinArguments],
      nativeRoot: instance.local
        ? path.join(this.store.root, 'instances', id, '.natives')
        : path.join(gamePath, '.natives'),
      useHashAssetsIndex: await launchUsesHashedAssets(resourceRoot, version),
      extraExecOption: { cwd: gamePath, windowsHide: true }
    }
    if (dryRun) {
      const args = await generateArguments(options)
      return { java: java.path, version: instance.versionId, gamePath, argumentCount: args.length, memory }
    }
    if (!instance.local) await prepareFirstLaunchOptions(gamePath)
    this.log(
      `${memory.mode === 'auto' ? '自动' : '手动'}分配游戏内存 ${memory.maxMemory} MB · 系统可用 ${memory.availableMemory} MB · 已启用模组 ${memory.modCount} 个`,
      'info',
      id
    )
    if (memory.limited)
      this.log(
        `已按${memory.javaLimited ? ' 32 位 Java 上限' : '当前可用内存'}调整分配量，预计需求 ${memory.targetMemory} MB`,
        'warn',
        id
      )
    if (memory.maxMemory > memory.availableMemory)
      this.log('手动分配量超过当前可用内存，可切换自动分配或关闭其他程序', 'warn', id)
    const child = await launchWithGameGpu(this.store, java.path, () => launch(options)),
      startedAt = Date.now()
    this.processes.set(id, { child, startedAt, memory })
    this.changed()
    const secret = accessToken === '0' ? undefined : accessToken
    let pending = ''
    const receive = (chunk: Buffer) => {
      pending += chunk.toString('utf8')
      const lines = pending.split(/\r?\n/)
      pending = lines.pop()!.slice(-32768)
      for (const text of lines) this.log(secret ? text.replaceAll(secret, '[已隐藏凭据]') : text, 'info', id)
    }
    child.stdout?.on('data', receive)
    child.stderr?.on('data', receive)
    child.once('error', (error) => {
      this.processes.delete(id)
      this.log(error.message, 'error', id)
      this.changed()
    })
    child.once('exit', (code) => {
      this.processes.delete(id)
      if (pending) this.log(secret ? pending.replaceAll(secret, '[已隐藏凭据]') : pending, 'info', id)
      this.log(`游戏已退出，退出码 ${code ?? '未知'}`, code ? 'error' : 'info', id)
      void this.store
        .update((s) => {
          const i = s.instances.find((x) => x.id === id)
          if (i) i.playTime += Math.floor((Date.now() - startedAt) / 1000)
        })
        .catch((e) => this.log(String(e), 'error', id))
      this.changed()
    })
    await this.store
      .update((s) => {
        s.instances.find((x) => x.id === id)!.lastPlayed = startedAt
      })
      .catch((error) => this.log(`游戏已启动，记录启动时间失败：${String(error)}`, 'warn', id))
    this.log(`已启动 ${instance.name} · PID ${child.pid}`, 'info', id)
    return { pid: child.pid, java: java.path, version: instance.versionId, memory }
  }
  async stop(id: string): Promise<void> {
    const record = this.processes.get(id)
    if (!record?.child.pid) throw new Error('此实例当前没有运行')
    if (process.platform === 'win32')
      await new Promise<void>((resolve, reject) =>
        execFile('taskkill', ['/PID', String(record.child.pid), '/T', '/F'], { windowsHide: true }, (e) =>
          e ? reject(e) : resolve()
        )
      )
    else record.child.kill('SIGTERM')
  }
}
