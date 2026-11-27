import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { Store, atomicJson, moveFile } from '../src/main/storage'
import { Instances } from '../src/main/instances'
import { Content } from '../src/main/content'
import { CatalogCache } from '../src/main/network'
import { LocalDiscovery } from '../src/main/localDiscovery'
import { Tasks } from '../src/main/tasks'
import { zipJson } from '../src/main/archive'
import { LauncherService } from '../src/main/service'

const roots: string[] = []
const context = () => ({ signal: new AbortController().signal, report: () => {} })
async function workspace() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moko-linked-')))
  roots.push(root)
  const source = path.join(root, '原游戏/.minecraft'),
    store = new Store(path.join(root, 'moko'))
  await store.init()
  const instances = new Instances(store)
  await version(source, '中文版本', true)
  const game = path.join(source, 'versions/中文版本')
  await atomicJson(path.join(game, 'config/settings.json'), { value: 'original' })
  await fs.mkdir(path.join(game, 'mods'))
  await fs.writeFile(path.join(game, 'mods/demo.jar'), 'original mod')
  return { root, source, game, store, instances }
}
async function version(source: string, id: string, isolated: boolean) {
  await atomicJson(path.join(source, 'versions', id, id + '.json'), {
    id,
    clientVersion: '1.20.1',
    mainClass: 'net.minecraft.client.main.Main',
    libraries: [],
    arguments: { game: [], jvm: [] }
  })
  await fs.writeFile(path.join(source, 'versions', id, id + '.jar'), 'client fixture')
  await fs.mkdir(path.join(source, 'versions', id, 'PCL'), { recursive: true })
  await fs.writeFile(path.join(source, 'versions', id, 'PCL/Setup.ini'), `VersionArgumentIndieV2:${isolated}`)
}
afterEach(async () => {
  vi.restoreAllMocks()
  const temporary = await fs.realpath(os.tmpdir())
  for (const root of roots.splice(0)) {
    if (!path.resolve(root).startsWith(path.join(temporary, 'moko-linked-'))) throw new Error('清理范围错误')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

it('原位接入不复制内容，模组操作与备份恢复作用于原目录，版本描述和公共资源保留', async () => {
  const { source, game, store, instances } = await workspace()
  await instances.importDirectory(source, '中文版本', '', context())
  const item = store.state.instances[0],
    content = new Content(store, new CatalogCache(store.root), () => '')
  expect(store.game(item.id)).toBe(game)
  expect(await fs.readdir(path.join(store.root, 'instances', item.id, 'game'))).toEqual([])
  await content.toggle(item.id, 'mods', 'demo.jar')
  expect(await fs.readFile(path.join(game, 'mods/demo.jar.disabled'), 'utf8')).toBe('original mod')
  await content.toggle(item.id, 'mods', 'demo.jar.disabled')
  const backup = await instances.backup(item.id, context())
  expect(await zipJson(backup, '中文版本.json')).toBeUndefined()
  await atomicJson(path.join(game, 'config/settings.json'), { value: 'changed' })
  await instances.restore(item.id, path.basename(backup), context())
  expect(JSON.parse(await fs.readFile(path.join(game, 'config/settings.json'), 'utf8'))).toEqual({
    value: 'original'
  })
  expect(JSON.parse(await fs.readFile(path.join(game, '中文版本.json'), 'utf8')).clientVersion).toBe('1.20.1')
  await instances.importDirectory(source, '中文版本', '', context())
  expect(store.state.instances).toHaveLength(1)
  await instances.clone(item.id, context())
  const clone = store.state.instances.find((other) => other.id !== item.id)!
  expect(clone.local).toBeUndefined()
  expect(store.game(clone.id)).not.toBe(game)
  expect(await fs.readFile(await store.gameFile(clone.id, 'mods/demo.jar'), 'utf8')).toBe('original mod')
})

it('每次启动复查已记住的目录，断开时保留记录并阻止写入，重连后恢复', async () => {
  const { source, game, root, store, instances } = await workspace()
  await instances.importDirectory(source, '中文版本', '', context())
  const id = store.state.instances[0].id,
    disconnected = path.join(root, 'disconnected')
  await fs.rename(source, disconnected)
  const restarted = new Store(store.root)
  await restarted.init()
  const discovery = new LocalDiscovery(restarted, {
    recordedFolders: async () => [],
    appData: root,
    launcherDirectory: root
  })
  expect(await discovery.list(true)).toContainEqual(
    expect.objectContaining({ root: source, available: false })
  )
  expect(restarted.instance(id).unavailable).toContain('路径不可用')
  await expect(restarted.gameFile(id, 'mods/new.jar')).rejects.toThrow('路径不可用')
  expect(await fs.stat(source).catch(() => null)).toBeNull()
  await fs.rename(disconnected, source)
  await discovery.list(true)
  expect(restarted.instance(id).unavailable).toBeUndefined()
  expect(await restarted.ensureGame(id)).toBe(game)
  await fs.unlink(path.join(game, '中文版本.jar'))
  await discovery.list(true)
  expect(restarted.instance(id).unavailable).toContain('路径不可用')
})

it('回收站永久删除只清理 Moko 自有目录，原位游戏保留，越界及已恢复条目拒绝', async () => {
  const { source, game, store, instances } = await workspace()
  await instances.importDirectory(source, '中文版本', '', context())
  const id = store.state.instances[0].id
  await expect(instances.purge(id)).rejects.toThrow('已恢复')
  await instances.remove(id)
  await instances.undelete(id)
  expect(store.game(id)).toBe(game)
  await instances.remove(id)
  await instances.purge(id)
  expect(await instances.trash()).toEqual([])
  expect(await fs.readFile(path.join(game, 'mods/demo.jar'), 'utf8')).toBe('original mod')
  await expect(instances.purge('../original')).rejects.toThrow('不存在')
  const managed = await instances.create('Moko game', '1.20.1')
  await instances.remove(managed.id)
  await instances.purge(managed.id)
  expect(await fs.stat(path.join(store.root, 'trash/instances', managed.id)).catch(() => null)).toBeNull()
})

it('发现目录后自动接入全部有效版本，重复扫描去重，删除后重启不复活，手动接入可恢复', async () => {
  const { root, source, store, game } = await workspace()
  await version(source, '第二版本', false)
  const vault = {
      available: () => true,
      encrypt: (s: string) => Buffer.from(s),
      decrypt: (b: Buffer) => b.toString()
    },
    locations = { onlyDirectories: [source], documents: root, appData: root },
    service = new LauncherService(store.root, vault, undefined, locations)
  await service.store.init()
  await service.localGames.list(true)
  expect(service.store.state.instances).toHaveLength(2)
  expect(service.store.state.instances.every((item) => item.local && item.origin === 'local')).toBe(true)
  const first = service.store.state.instances.find((item) => item.versionId === '中文版本')!
  expect(service.store.game(first.id)).toBe(game)
  await service.localGames.list(true)
  expect(service.store.state.instances).toHaveLength(2)
  await service.instances.remove(first.id)
  await service.localGames.list(true)
  expect(service.store.state.instances).toHaveLength(1)
  await service.instances.purge(first.id)
  const restarted = new LauncherService(store.root, vault, undefined, locations)
  await restarted.store.init()
  await restarted.localGames.list(true)
  expect(restarted.store.state.instances).toHaveLength(1)
  expect(await fs.readFile(path.join(game, 'mods/demo.jar'), 'utf8')).toBe('original mod')
  await restarted.instances.importDirectory(source, '中文版本', '', context())
  expect(restarted.store.state.instances).toHaveLength(2)
  await service.shutdown()
  await restarted.shutdown()
})

it('共用原目录的多个版本共享任务锁，取消和结束后释放', async () => {
  const { source, store, instances } = await workspace()
  await version(source, '共享一', false)
  await version(source, '共享二', false)
  await instances.importDirectory(source, '共享一', '', context())
  await instances.importDirectory(source, '共享二', '', context())
  const [a, b] = store.state.instances,
    tasks = new Tasks(
      store,
      () => {},
      () => {}
    )
  let finish!: () => void
  const pending = tasks.exclusive(
    a.id,
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  expect(tasks.busy(b.id)).toBe(true)
  await expect(tasks.exclusive(b.id, async () => {})).rejects.toThrow('游戏目录')
  finish()
  await pending
  expect(tasks.busy(b.id)).toBe(false)
})

it('跨盘文件回收使用排他复制后移除，目标冲突保留原文件', async () => {
  const { root } = await workspace(),
    source = path.join(root, 'cross-disk.jar'),
    dest = path.join(root, 'recycled.jar')
  await fs.writeFile(source, 'actual bytes')
  vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('cross device'), { code: 'EXDEV' }))
  await moveFile(source, dest)
  expect(await fs.readFile(dest, 'utf8')).toBe('actual bytes')
  expect(await fs.stat(source).catch(() => null)).toBeNull()
  await fs.writeFile(source, 'keep source')
  vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('cross device'), { code: 'EXDEV' }))
  await expect(moveFile(source, dest)).rejects.toThrow()
  expect(await fs.readFile(source, 'utf8')).toBe('keep source')
})

it('共享业务服务的永久删除入口要求明确确认', async () => {
  const { root } = await workspace(),
    service = new LauncherService(
      path.join(root, 'service'),
      {
        available: () => true,
        encrypt: (text) => Buffer.from(text),
        decrypt: (bytes) => bytes.toString()
      },
      undefined,
      { recordedFolders: async () => [], appData: root, launcherDirectory: root, documents: root }
    )
  await service.init()
  try {
    const item = await service.instances.create('trash fixture', '1.20.1')
    await service.invoke('instance.remove', { id: item.id })
    await expect(service.invoke('instance.purge', { id: item.id })).rejects.toThrow('明确确认')
    await expect(service.invoke('instance.emptyTrash')).rejects.toThrow('明确确认')
    await service.invoke('instance.emptyTrash', { confirmed: true })
    expect(await service.instances.trash()).toEqual([])
  } finally {
    await service.shutdown()
  }
})
