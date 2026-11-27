import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as core from '@xmcl/core'
import { allocateMemory, enabledModCount, withoutHeapArguments } from '../src/main/memory'
import { LauncherService } from '../src/main/service'
import { Store, atomicJson } from '../src/main/storage'

vi.mock('@xmcl/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xmcl/core')>()
  return { ...actual, generateArguments: vi.fn(actual.generateArguments) }
})
const roots: string[] = []
const system = { total: 32768, available: 24576 }
const defaults = { memory: 4096, memoryMode: 'auto' as const }
const instance = {
  memory: 4096,
  memoryMode: 'auto' as const,
  minecraft: '1.20.1',
  loader: 'vanilla' as const
}
afterEach(async () => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  for (const root of roots.splice(0)) {
    if (!path.resolve(root).startsWith(path.resolve(os.tmpdir(), 'moko-memory-')))
      throw new Error('清理范围错误')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-memory-'))
  roots.push(root)
  const service = new LauncherService(root, {
    available: () => false,
    encrypt: () => Buffer.alloc(0),
    decrypt: () => ''
  })
  await service.store.init()
  const item = await service.instances.create('中文 空格内存测试', '1.20.1')
  return { root, service, item }
}

it('旧版、现代版本和模组规模有不同需求，预算随可用内存变化且预留系统空间', () => {
  expect(allocateMemory({ ...instance, minecraft: '1.12.2' }, defaults, 0, undefined, system).maxMemory).toBe(
    1024
  )
  expect(allocateMemory(instance, defaults, 0, undefined, system).maxMemory).toBe(3072)
  const modded = { ...instance, loader: 'forge' as const }
  expect(allocateMemory(modded, defaults, 200, undefined, system).maxMemory).toBeGreaterThan(
    allocateMemory(modded, defaults, 20, undefined, system).maxMemory
  )
  const constrained = allocateMemory(modded, defaults, 200, undefined, { total: 8192, available: 3072 })
  expect(constrained.maxMemory).toBe(2048)
  expect(constrained.maxMemory + constrained.reservedMemory).toBeLessThanOrEqual(constrained.availableMemory)
  expect(constrained.limited).toBe(true)
  expect(allocateMemory(modded, defaults, 5000, undefined, system).maxMemory).toBe(12288)
  expect(allocateMemory(instance, defaults, 0, undefined, { total: 4096, available: 700 }).maxMemory).toBe(
    512
  )
})

it('手动精确值、全局继承和 32 位 Java 上限分别生效', () => {
  expect(
    allocateMemory(
      { ...instance, memoryMode: 'inherit' },
      { memory: 5376, memoryMode: 'manual' },
      0,
      undefined,
      system
    ).maxMemory
  ).toBe(5376)
  expect(
    allocateMemory({ ...instance, memoryMode: 'manual', memory: 6912 }, defaults, 0, undefined, system)
      .maxMemory
  ).toBe(6912)
  expect(allocateMemory(instance, defaults, 0, { arch: '32' }, system)).toMatchObject({
    maxMemory: 1024,
    javaLimited: true
  })
  expect(() =>
    allocateMemory({ ...instance, memoryMode: 'manual' }, defaults, 0, { arch: '32' }, system)
  ).toThrow('64 位 Java')
})

it('按实例读取启用模组，忽略禁用文件、文件夹和另一个实例，缺失目录按零处理', async () => {
  const { service, item } = await fixture()
  const other = await service.instances.create('另一个游戏', '1.21.1')
  const gamePath = service.store.game(item.id),
    mods = path.join(gamePath, 'mods')
  await fs.mkdir(mods)
  await Promise.all(
    ['a.jar', 'b.JAR', 'c.zip', 'd.litemod', 'e.jar.disabled', 'readme.txt'].map((name) =>
      fs.writeFile(path.join(mods, name), 'fixture')
    )
  )
  await fs.mkdir(path.join(mods, 'folder.jar'))
  expect(await enabledModCount(gamePath)).toBe(4)
  expect(await enabledModCount(service.store.game(other.id))).toBe(0)
  await fs.rename(path.join(mods, 'a.jar'), path.join(mods, 'a.jar.disabled'))
  expect((await service.game.memory(item.id)).modCount).toBe(3)
})

it('旧默认迁移为自动，定制值保留，已保存模式重启后保留', async () => {
  const { service, item, root } = await fixture()
  const custom = await service.instances.create('手动定制', '1.20.1')
  const legacy = structuredClone(service.store.state)
  delete legacy.settings.memoryMode
  for (const entry of legacy.instances) delete entry.memoryMode
  legacy.instances.find((entry) => entry.id === custom.id)!.memory = 6144
  await atomicJson(path.join(root, 'state.json'), legacy)
  const loaded = new Store(root)
  await loaded.init()
  expect(loaded.state.settings.memoryMode).toBe('auto')
  expect(loaded.instance(item.id).memoryMode).toBe('inherit')
  expect(loaded.instance(custom.id)).toMatchObject({ memory: 6144, memoryMode: 'manual' })
  await loaded.update((state) => {
    state.settings.memoryMode = 'manual'
    state.settings.memory = 8192
  })
  const again = new Store(root)
  await again.init()
  expect(again.state.settings).toMatchObject({ memory: 8192, memoryMode: 'manual' })
  delete legacy.settings.memoryMode
  legacy.settings.memory = 5120
  legacy.instances[0].memory = 5120
  await atomicJson(path.join(root, 'state.json'), legacy)
  const customized = new Store(root)
  await customized.init()
  expect(customized.state.settings.memoryMode).toBe('manual')
  expect(customized.instance(item.id).memoryMode).toBe('inherit')
})

it('界面服务校验模式和数值，旧客户端提交内存视为手动，预估不写入状态', async () => {
  const { service, item } = await fixture()
  await service.invoke('instance.patch', { id: item.id, memory: 5500 })
  expect(service.store.instance(item.id)).toMatchObject({ memory: 5500, memoryMode: 'manual' })
  const before = JSON.stringify(service.store.state)
  expect(await service.invoke('game.memory', { id: item.id, memoryMode: 'auto' })).toMatchObject({
    mode: 'auto'
  })
  expect(JSON.stringify(service.store.state)).toBe(before)
  for (const memory of [0, -1, 65537, 512.5, '4096', NaN])
    await expect(service.invoke('instance.patch', { id: item.id, memory })).rejects.toThrow('内存')
  await expect(service.invoke('game.memory', { id: item.id, memoryMode: 'bad' })).rejects.toThrow('模式')
  await expect(service.invoke('settings.save', { memoryMode: 'inherit' })).rejects.toThrow('模式')
  await service.invoke('settings.save', { memory: 6144 })
  await service.invoke('instance.patch', { id: item.id, memoryMode: 'inherit' })
  expect(await service.game.memory(item.id)).toMatchObject({
    mode: 'manual',
    maxMemory: 6144,
    inherited: true
  })
  await service.invoke('settings.save', { memoryMode: 'auto' })
  expect(await service.game.memory(item.id)).toMatchObject({ mode: 'auto', inherited: true })
})

it('断开本地磁盘显示可重试错误，重连后恢复预估；模组目录链接被拒绝', async () => {
  const { service, item, root } = await fixture()
  const local = path.join(root, '外接磁盘'),
    gamePath = path.join(local, 'versions', '1.20.1')
  await fs.mkdir(gamePath, { recursive: true })
  await service.store.update((state) =>
    Object.assign(state.instances[0], { resourceRoot: local, versionId: '1.20.1', local: { gamePath } })
  )
  await fs.rename(local, path.join(root, 'disconnected'))
  await expect(service.game.memory(item.id)).rejects.toThrow('路径不可用')
  await fs.rename(path.join(root, 'disconnected'), local)
  expect((await service.game.memory(item.id)).modCount).toBe(0)
  const outside = path.join(root, 'outside')
  await fs.mkdir(outside)
  await fs.symlink(outside, path.join(gamePath, 'mods'), process.platform === 'win32' ? 'junction' : 'dir')
  try {
    await expect(service.game.memory(item.id)).rejects.toThrow('目录链接')
  } finally {
    await fs.unlink(path.join(gamePath, 'mods'))
  }
})

it('真实 XMCL 预检只生成一组堆参数，每次启动重新采样，手动配置精确保留', async () => {
  const { service, item, root } = await fixture()
  await service.invoke('account.offline', { name: 'MemoryQA' })
  vi.spyOn(service.java, 'resolve').mockResolvedValue({
    path: 'java',
    version: '17.0.1',
    major: 17,
    arch: '64'
  })
  vi.spyOn(os, 'totalmem').mockReturnValue(16384 * 1024 ** 2)
  const free = vi.spyOn(os, 'freemem').mockReturnValue(8192 * 1024 ** 2)
  await atomicJson(path.join(root, 'runtime/versions/1.20.1/1.20.1.json'), {
    id: '1.20.1',
    mainClass: 'net.minecraft.client.main.Main',
    libraries: [],
    arguments: { jvm: ['-cp', '${classpath}'], game: ['--gameDir', '${game_directory}'] }
  })
  await fs.writeFile(path.join(root, 'runtime/versions/1.20.1/1.20.1.jar'), 'fixture')
  await service.store.update((state) =>
    Object.assign(state.instances[0], {
      status: 'ready',
      versionId: '1.20.1',
      jvmArgs: ['-Xmx8G', '-Xms2G', '-XX:MaxHeapSize=6G', '-Dqa=true']
    })
  )
  const first = await service.game.launch(item.id, true)
  expect(first.memory?.maxMemory).toBe(3072)
  const generated = await vi.mocked(core.generateArguments).mock.results.at(-1)!.value
  expect(generated.filter((arg: string) => /^-Xmx/.test(arg))).toEqual(['-Xmx3072M'])
  expect(generated.filter((arg: string) => /^-Xms/.test(arg))).toEqual(['-Xms512M'])
  expect(generated).toContain('-Dqa=true')
  expect(generated.some((arg: string) => arg.startsWith('-XX:MaxHeapSize'))).toBe(false)
  free.mockReturnValue(3072 * 1024 ** 2)
  expect((await service.game.launch(item.id, true)).memory?.maxMemory).toBe(1280)
  await service.instances.patch(item.id, { memory: 5500 })
  expect((await service.game.launch(item.id, true)).memory?.maxMemory).toBe(5500)
  expect(service.game.processes.size).toBe(0)
  expect(await fs.stat(path.join(service.store.game(item.id), 'options.txt')).catch(() => null)).toBeNull()
  expect(withoutHeapArguments(['-XX:InitialHeapSize=4G', '-XX:+UseZGC'])).toEqual(['-XX:+UseZGC'])
})
