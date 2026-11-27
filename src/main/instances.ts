import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Backup, Instance, Loader } from '../shared/types'
import { Store, copyTree, within, noLinks, atomicJson } from './storage'
import { zipJson, extractZip, createZip } from './archive'
import type { TaskContext } from './tasks'
import { contentEntries, inspectLocalGame, inspectLocalVersion, localVersionKey } from './localGame'
import type { Artwork } from './artwork'
import { validateMemory } from './memory'
export class Instances {
  constructor(
    readonly store: Store,
    private artwork?: Artwork
  ) {}
  async create(
    name: string,
    minecraft: string,
    loader: Loader = 'vanilla',
    loaderVersion?: string
  ): Promise<Instance> {
    if (!name.trim() || name.trim().length > 80) throw new Error('实例名称需要 1–80 个字符')
    if (!/^[A-Za-z0-9_.+\-]{1,80}$/.test(minecraft)) throw new Error('Minecraft 版本号格式无效')
    if (!['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'].includes(loader))
      throw new Error('加载器类型无效')
    if (loaderVersion && !/^[A-Za-z0-9_.+\-]{1,120}$/.test(loaderVersion))
      throw new Error('加载器版本号格式无效')
    const item: Instance = {
      id: randomUUID(),
      name: name.trim(),
      minecraft,
      loader,
      loaderVersion: loaderVersion || undefined,
      status: 'new',
      createdAt: Date.now(),
      favorite: false,
      playTime: 0,
      memory: this.store.state.settings.memory,
      memoryMode: 'inherit',
      width: 1280,
      height: 720,
      jvmArgs: []
    }
    const folder = within(this.store.root, `instances/${item.id}/game`)
    await noLinks(this.store.root, folder)
    await fs.mkdir(folder, { recursive: true })
    await this.store.update((s) => {
      s.instances.push(item)
      s.selectedInstance = item.id
    })
    return item
  }
  async patch(id: string, input: Record<string, unknown>): Promise<void> {
    this.store.instance(id)
    const allowed = ['name', 'memory', 'memoryMode', 'width', 'height', 'javaPath', 'jvmArgs', 'favorite']
    if (Object.keys(input).some((k) => !allowed.includes(k))) throw new Error('实例设置包含未知字段')
    validateMemory(input, true)
    if (
      input.name !== undefined &&
      (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80)
    )
      throw new Error('实例名称无效')
    for (const [key, min, max] of [
      ['width', 640, 7680],
      ['height', 360, 4320]
    ] as const)
      if (
        input[key] !== undefined &&
        (!Number.isSafeInteger(input[key]) || Number(input[key]) < min || Number(input[key]) > max)
      )
        throw new Error(`${key} 超出范围`)
    if (input.favorite !== undefined && typeof input.favorite !== 'boolean') throw new Error('收藏设置无效')
    if (input.javaPath !== undefined && (typeof input.javaPath !== 'string' || input.javaPath.length > 2000))
      throw new Error('Java 路径无效')
    if (
      input.jvmArgs !== undefined &&
      (!Array.isArray(input.jvmArgs) ||
        input.jvmArgs.length > 64 ||
        input.jvmArgs.some((x) => typeof x !== 'string' || x.length > 2000 || /[\r\n\0]/.test(x)))
    )
      throw new Error('JVM 参数格式无效')
    const changes = { ...input }
    if (input.memory !== undefined && input.memoryMode === undefined) changes.memoryMode = 'manual'
    await this.store.update((s) => Object.assign(s.instances.find((x) => x.id === id)!, changes))
  }
  async clone(id: string, context: TaskContext): Promise<void> {
    const original = this.store.instance(id),
      sourceGame = await this.store.ensureGame(id),
      item = await this.create(
        original.name + ' 副本',
        original.minecraft,
        original.loader,
        original.loaderVersion
      )
    await context.claimInstance?.(item.id)
    context.report('正在复制实例内容')
    try {
      if (original.local) {
        for (const entry of contentEntries) {
          const source = path.join(sourceGame, entry)
          if (await fs.lstat(source).catch(() => null))
            await copyTree(source, within(this.store.game(item.id), entry), context.signal)
        }
      } else await copyTree(sourceGame, this.store.game(item.id), context.signal)
      if (original.artwork) {
        const originalArt = within(this.store.root, `instances/${id}/artwork`)
        await noLinks(this.store.root, originalArt)
        if (await fs.stat(originalArt).catch(() => null))
          await copyTree(originalArt, within(this.store.root, `instances/${item.id}/artwork`), context.signal)
      }
      await this.store.update((s) =>
        Object.assign(s.instances.find((x) => x.id === item.id)!, {
          ...original,
          local: undefined,
          unavailable: undefined,
          id: item.id,
          name: item.name,
          createdAt: item.createdAt,
          lastPlayed: undefined,
          playTime: 0,
          favorite: false
        })
      )
    } catch (e) {
      await this.store.update((s) => {
        s.instances.find((x) => x.id === item.id)!.status = 'error'
      })
      throw e
    }
  }
  async remove(id: string): Promise<void> {
    const item = this.store.instance(id),
      source = within(this.store.root, `instances/${id}`),
      dest = within(this.store.root, `trash/instances/${id}`)
    await noLinks(this.store.root, source)
    await noLinks(this.store.root, dest)
    await atomicJson(path.join(source, 'instance.json'), item)
    await fs.mkdir(path.dirname(dest), { recursive: true })
    await fs.rename(source, dest)
    try {
      await this.store.update((s) => {
        s.instances = s.instances.filter((x) => x.id !== id)
        if (item.origin === 'local' && item.resourceRoot && item.versionId) {
          s.dismissedLocalGames ??= []
          const key = localVersionKey(item.resourceRoot, item.versionId)
          if (!s.dismissedLocalGames.some((entry) => localVersionKey(entry.root, entry.version) === key))
            s.dismissedLocalGames.push({ root: item.resourceRoot, version: item.versionId })
        }
        if (s.selectedInstance === id) s.selectedInstance = s.instances[0]?.id
      })
    } catch (e) {
      await fs.rename(dest, source)
      throw e
    }
  }
  async trash(): Promise<Instance[]> {
    const dir = path.join(this.store.root, 'trash/instances'),
      names = await fs.readdir(dir).catch(() => []),
      items: Instance[] = []
    for (const name of names)
      if (/^[a-f0-9-]{36}$/.test(name)) {
        const item = await fs
          .readFile(within(dir, `${name}/instance.json`), 'utf8')
          .then((s) => JSON.parse(s))
          .catch(() => null)
        if (item?.id === name) items.push(item)
      }
    return items
  }
  async undelete(id: string): Promise<void> {
    const item = (await this.trash()).find((x) => x.id === id)
    if (!item || this.store.state.instances.some((x) => x.id === id))
      throw new Error('回收站实例不存在或已恢复')
    const source = within(this.store.root, `trash/instances/${id}`),
      dest = within(this.store.root, `instances/${id}`)
    await noLinks(this.store.root, source)
    await noLinks(this.store.root, dest)
    await fs.rename(source, dest)
    try {
      await this.store.update((s) => {
        s.instances.push(item)
        s.selectedInstance = id
        if (item.resourceRoot && item.versionId)
          s.dismissedLocalGames = s.dismissedLocalGames?.filter(
            (entry) =>
              localVersionKey(entry.root, entry.version) !==
              localVersionKey(item.resourceRoot!, item.versionId!)
          )
      })
    } catch (e) {
      await fs.rename(dest, source)
      throw e
    }
  }
  async purge(id: string): Promise<void> {
    const removed = (await this.trash()).find((item) => item.id === id)
    if (this.store.state.instances.some((item) => item.id === id) || !removed)
      throw new Error('回收站实例不存在或已恢复')
    const root = within(this.store.root, 'trash/instances'),
      target = within(root, id)
    await noLinks(this.store.root, target)
    // Only Moko-owned metadata/content is removed. Linked game directories stay in place.
    if (path.dirname(path.resolve(target)) !== path.resolve(root)) throw new Error('回收站路径无效')
    if (removed.origin === 'local' && removed.resourceRoot && removed.versionId)
      await this.store.update((state) => {
        state.dismissedLocalGames ??= []
        if (
          !state.dismissedLocalGames.some(
            (entry) =>
              localVersionKey(entry.root, entry.version) ===
              localVersionKey(removed.resourceRoot!, removed.versionId!)
          )
        )
          state.dismissedLocalGames.push({ root: removed.resourceRoot!, version: removed.versionId! })
      })
    await fs.rm(target, { recursive: true, force: true })
  }
  async inspectDirectory(directory: string) {
    return inspectLocalGame(directory)
  }
  async connectDiscovered(directory: Awaited<ReturnType<typeof inspectLocalGame>>) {
    const key = (root: string, version: string) => localVersionKey(root, version),
      dismissed = new Set(
        (this.store.state.dismissedLocalGames ?? []).map((entry) => key(entry.root, entry.version))
      )
    for (const item of await this.trash())
      if (item.origin === 'local' && item.resourceRoot && item.versionId)
        dismissed.add(key(item.resourceRoot, item.versionId))
    const existing = new Set(
        this.store.state.instances
          .filter((item) => item.resourceRoot && item.versionId)
          .map((item) => key(item.resourceRoot!, item.versionId!))
      ),
      additions: Instance[] = []
    for (const version of directory.versions) {
      const identity = key(directory.root, version.id)
      if (existing.has(identity) || dismissed.has(identity)) continue
      await noLinks(directory.root, version.contentRoot)
      const item: Instance = {
        id: randomUUID(),
        name: version.id.slice(0, 80),
        minecraft: version.game,
        loader: version.loader,
        loaderVersion: version.loaderVersion,
        versionId: version.id,
        resourceRoot: directory.root,
        local: { gamePath: version.contentRoot },
        origin: 'local',
        status: 'ready',
        createdAt: Date.now(),
        favorite: false,
        playTime: 0,
        memory: this.store.state.settings.memory,
        memoryMode: 'inherit',
        width: 1280,
        height: 720,
        jvmArgs: []
      }
      const folder = within(this.store.root, `instances/${item.id}/game`)
      await noLinks(this.store.root, folder)
      await fs.mkdir(folder, { recursive: true })
      additions.push(item)
    }
    if (!additions.length) return
    await this.store.update((state) => {
      for (const item of additions) {
        const identity = key(directory.root, item.versionId!)
        if (
          state.instances.some(
            (entry) =>
              entry.resourceRoot && entry.versionId && key(entry.resourceRoot, entry.versionId) === identity
          ) ||
          state.dismissedLocalGames?.some((entry) => key(entry.root, entry.version) === identity)
        )
          continue
        state.instances.push(item)
        state.selectedInstance ??= item.id
      }
    })
  }
  async importDirectory(
    directory: string,
    version: string,
    name: string,
    context: TaskContext
  ): Promise<void> {
    const inspected = await this.inspectDirectory(directory),
      target = inspected.versions.find((x) => x.id === version)
    if (!target) throw new Error('请选择含完整 versions 目录的 .minecraft 文件夹与有效版本')
    const current = await inspectLocalVersion(inspected.root, version)
    context.signal.throwIfAborted()
    const existing = this.store.state.instances.find(
      (item) =>
        item.local &&
        item.versionId === version &&
        path.resolve(item.resourceRoot!).toLowerCase() === path.resolve(inspected.root).toLowerCase()
    )
    const item =
      existing ??
      (await this.create((name || version).slice(0, 80), current.game, current.loader, current.loaderVersion))
    await context.claimInstance?.(item.id)
    context.report('正在接入原游戏目录')
    try {
      await noLinks(inspected.root, current.contentRoot)
      context.signal.throwIfAborted()
      await this.store.update((s) => {
        Object.assign(s.instances.find((x) => x.id === item.id)!, {
          versionId: version,
          resourceRoot: inspected.root,
          origin: 'local',
          local: { gamePath: current.contentRoot },
          unavailable: undefined,
          status: 'ready'
        })
        s.dismissedLocalGames = s.dismissedLocalGames?.filter(
          (entry) => localVersionKey(entry.root, entry.version) !== localVersionKey(inspected.root, version)
        )
        s.localDirectories ??= []
        if (
          !s.localDirectories.some(
            (directory) => directory.root.toLowerCase() === inspected.root.toLowerCase()
          )
        )
          s.localDirectories.push({
            root: inspected.root,
            versionCount: inspected.versions.length,
            available: true,
            checkedAt: Date.now()
          })
      })
      for (const relative of ['PCL/Logo.png', 'icon.png', 'instance.png']) {
        const icon = path.join(current.contentRoot, relative)
        const info = await fs.stat(icon).catch(() => null)
        if (!info?.isFile() || info.size > 12 * 1024 ** 2) continue
        await noLinks(inspected.root, icon)
        if (this.artwork) await this.artwork.save(item.id, 'project', await fs.readFile(icon)).catch(() => {})
        break
      }
    } catch (e) {
      await this.store.update((s) => {
        s.instances.find((x) => x.id === item.id)!.status = 'error'
      })
      throw e
    }
  }
  async inspectPack(file: string): Promise<{
    name: string
    minecraft: string
    loader: Loader
    loaderVersion?: string
    format: 'modrinth' | 'curseforge' | 'multimc'
  }> {
    const index = await zipJson(file, 'modrinth.index.json')
    if (index) {
      if (index.game !== 'minecraft' || index.formatVersion !== 1 || !index.dependencies?.minecraft)
        throw new Error('整合包清单格式无效')
      const entries: [string, Loader][] = [
        ['fabric-loader', 'fabric'],
        ['quilt-loader', 'quilt'],
        ['forge', 'forge'],
        ['neoforge', 'neoforge']
      ]
      const found = entries.find(([key]) => index.dependencies[key])
      return {
        name: index.name,
        minecraft: index.dependencies.minecraft,
        loader: found?.[1] ?? 'vanilla',
        loaderVersion: found ? index.dependencies[found[0]] : undefined,
        format: 'modrinth'
      }
    }
    const cf = await zipJson(file, 'manifest.json')
    if (cf?.minecraft?.version) {
      const l = cf.minecraft.modLoaders?.find((x: any) => x.primary) ?? cf.minecraft.modLoaders?.[0]
      const [kind, ...rest] = (l?.id ?? 'vanilla').split('-')
      return {
        name: cf.name,
        minecraft: cf.minecraft.version,
        loader:
          kind === 'fabric'
            ? 'fabric'
            : kind === 'neoforge'
              ? 'neoforge'
              : kind === 'forge'
                ? 'forge'
                : 'vanilla',
        loaderVersion: rest.join('-') || undefined,
        format: 'curseforge'
      }
    }
    const mmc = await zipJson(file, 'mmc-pack.json')
    if (mmc?.components) {
      const mc = mmc.components.find((x: any) => x.uid === 'net.minecraft')
      const component = mmc.components.find((x: any) =>
        [
          'net.fabricmc.fabric-loader',
          'org.quiltmc.quilt-loader',
          'net.minecraftforge',
          'net.neoforged'
        ].includes(x.uid)
      )
      return {
        name: path.basename(file, '.zip'),
        minecraft: mc?.version,
        loader:
          component?.uid === 'net.fabricmc.fabric-loader'
            ? 'fabric'
            : component?.uid === 'org.quiltmc.quilt-loader'
              ? 'quilt'
              : component?.uid === 'net.neoforged'
                ? 'neoforge'
                : component
                  ? 'forge'
                  : 'vanilla',
        loaderVersion: component?.version,
        format: 'multimc'
      }
    }
    throw new Error('支持 .mrpack、CurseForge 和 MultiMC / Prism 实例 ZIP')
  }
  async backups(id: string): Promise<Backup[]> {
    this.store.instance(id)
    const dir = within(this.store.root, `backups/${id}`),
      files = await fs.readdir(dir).catch(() => [])
    return (
      await Promise.all(
        files
          .filter((x) => x.endsWith('.zip'))
          .map(async (name) => {
            const s = await fs.stat(within(dir, name))
            return { name, size: s.size, createdAt: s.mtimeMs }
          })
      )
    ).sort((a, b) => b.createdAt - a.createdAt)
  }
  async backup(id: string, context: TaskContext): Promise<string> {
    const item = this.store.instance(id),
      game = await this.store.ensureGame(id)
    const file = within(
      this.store.root,
      `backups/${id}/${new Date().toISOString().replace(/[:.]/g, '-')}.zip`
    )
    context.report('正在备份存档、配置与实例内容')
    await createZip(
      game,
      file,
      (p) =>
        item.local
          ? (contentEntries as readonly string[]).includes(p.split('/')[0])
          : !['.natives', 'logs', 'crash-reports'].includes(p.split('/')[0]),
      context.signal
    )
    return file
  }
  async restore(id: string, name: string, context: TaskContext): Promise<void> {
    if (name.includes('/')) throw new Error('备份名称无效')
    const archive = within(this.store.root, `backups/${id}/${name}`)
    if (!(await this.backups(id)).some((x) => x.name === name)) throw new Error('备份不存在')
    await this.backup(id, context)
    if (this.store.instance(id).local) {
      const game = await this.store.ensureGame(id),
        stage = await this.store.gameFile(id, '.moko-restore-' + randomUUID()),
        old = await this.store.gameFile(id, '.moko-previous-' + randomUUID())
      context.report('正在校验和恢复原目录的存档与内容')
      await extractZip(
        archive,
        stage,
        (entry) => ((contentEntries as readonly string[]).includes(entry.split('/')[0]) ? entry : undefined),
        context.signal
      )
      context.signal.throwIfAborted()
      await fs.mkdir(old)
      const moved: { target: string; previous: string; restored: boolean; existed: boolean }[] = []
      try {
        for (const entry of contentEntries) {
          const target = await this.store.gameFile(id, entry),
            previous = within(old, entry),
            next = within(stage, entry),
            existed = Boolean(await fs.lstat(target).catch(() => null)),
            record = { target, previous, restored: false, existed }
          if (existed) await fs.rename(target, previous)
          moved.push(record)
          if (await fs.lstat(next).catch(() => null)) {
            await fs.rename(next, target)
            record.restored = true
          }
        }
      } catch (error) {
        for (const record of moved.reverse()) {
          if (record.restored) await fs.rename(record.target, within(stage, path.basename(record.target)))
          if (record.existed) await fs.rename(record.previous, record.target)
        }
        throw error
      }
      if (path.dirname(stage) !== game) throw new Error('恢复临时目录无效')
      await noLinks(game, stage)
      await fs.rm(stage, { recursive: true, force: true })
      return
    }
    const instanceDir = path.dirname(this.store.game(id)),
      stage = path.join(instanceDir, '.restore-' + randomUUID()),
      old = path.join(instanceDir, '.previous-' + randomUUID()),
      game = this.store.game(id)
    await noLinks(this.store.root, stage)
    await noLinks(this.store.root, old)
    context.report('正在校验和恢复备份')
    await extractZip(archive, stage, undefined, context.signal)
    context.signal.throwIfAborted()
    await fs.rename(game, old)
    try {
      await fs.rename(stage, game)
    } catch (e) {
      await fs.rename(old, game)
      throw e
    }
    // Previous files stay recoverable in the instance folder until explicitly cleaned.
  }
  async export(id: string, destination: string, context: TaskContext): Promise<void> {
    await this.store.ensureGame(id)
    const item = this.store.instance(id),
      stage = within(this.store.root, `staging/${randomUUID()}`)
    await fs.mkdir(stage, { recursive: true })
    context.report('正在导出整合包')
    const deps: Record<string, string> = { minecraft: item.minecraft }
    if (item.loader !== 'vanilla' && item.loaderVersion)
      deps[
        item.loader === 'fabric' ? 'fabric-loader' : item.loader === 'quilt' ? 'quilt-loader' : item.loader
      ] = item.loaderVersion
    await atomicJson(path.join(stage, 'modrinth.index.json'), {
      formatVersion: 1,
      game: 'minecraft',
      versionId: '1.0.0',
      name: item.name,
      files: [],
      dependencies: deps
    })
    try {
      for (const name of ['mods', 'config', 'resourcepacks', 'shaderpacks', 'options.txt']) {
        const original = path.join(this.store.game(id), name)
        if (await fs.lstat(original).catch(() => false))
          await copyTree(original, within(stage, `overrides/${name}`), context.signal)
      }
      await createZip(stage, destination, undefined, context.signal)
    } finally {
      await noLinks(this.store.root, stage)
      if (path.resolve(stage).startsWith(path.resolve(this.store.root) + path.sep))
        await fs.rm(stage, { recursive: true, force: true })
    }
  }
}
