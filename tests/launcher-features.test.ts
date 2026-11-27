import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LauncherService } from '../src/main/service'
import { Store, atomicJson } from '../src/main/storage'
import { createZip } from '../src/main/archive'
import { loginError } from '../src/main/accounts'
import { presentDeviceLogin, verificationUrl } from '../src/main/loginPresentation'
import { translatedModQuery } from '../src/shared/modNames'
const roots: string[] = []
async function temp() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-feature-'))
  roots.push(root)
  return root
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (!path.resolve(root).startsWith(path.join(os.tmpdir(), 'moko-feature-')))
      throw new Error('清理范围错误')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
const vault = {
  available: () => true,
  encrypt: (s: string) => Buffer.from(s),
  decrypt: (s: Buffer) => s.toString()
}

it('恢复旧版取消的整合包身份，游戏本体的成功任务不会把整合包标记为完成', async () => {
  const root = await temp(),
    service = new LauncherService(root, vault)
  await service.store.init()
  const item = await service.instances.create('取消的整合包', '1.20.1')
  await service.store.update((s) => {
    s.instances[0].status = 'ready'
    s.jobs.push(
      {
        id: 'old-pack',
        kind: 'remotePack',
        title: 'pack',
        instanceId: item.id,
        input: { id: item.id, version: 'old-version' },
        status: 'cancelled',
        createdAt: 1,
        progress: 0,
        total: 0,
        detail: 'cancelled'
      },
      {
        id: 'base-only',
        kind: 'install',
        title: 'base',
        instanceId: item.id,
        input: { id: item.id },
        status: 'success',
        createdAt: 2,
        progress: 0,
        total: 0,
        detail: 'complete'
      }
    )
  })
  const reloaded = new Store(root)
  await reloaded.init()
  expect(reloaded.instance(item.id)).toMatchObject({
    status: 'error',
    pack: { kind: 'remotePack', input: { version: 'old-version' }, complete: false }
  })
  await service.shutdown()
  const repaired = new LauncherService(root, vault)
  await repaired.store.init()
  const start = vi.spyOn(repaired.tasks, 'start').mockResolvedValue('resumed')
  expect(await repaired.invoke('instance.install', { id: item.id })).toBe('resumed')
  expect(start).toHaveBeenCalledWith(
    'remotePack',
    expect.any(String),
    { id: item.id, version: 'old-version' },
    item.id
  )
  await expect(repaired.game.launch(item.id)).rejects.toThrow('整合包尚未安装完成')
  await repaired.shutdown()
})

it('只读发现已构建模组、待构建及损坏产物，复制到兼容实例并拒绝过期成品', async () => {
  const root = await temp(),
    appData = path.join(root, 'appdata'),
    documents = path.join(root, 'documents'),
    projects = path.join(root, '作品')
  const built = path.join(projects, '完成'),
    draft = path.join(projects, '草稿'),
    broken = path.join(projects, '损坏')
  for (const [directory, name] of [
    [built, '可安装作品'],
    [draft, '待构建作品'],
    [broken, '损坏作品']
  ]) {
    await atomicJson(path.join(directory, 'modmind.project.json'), {
      name,
      kind: 'mod',
      loader: 'fabric',
      minecraftVersion: '1.20.1'
    })
  }
  await atomicJson(path.join(appData, 'modmind/recent-projects.json'), [
    { path: built },
    { path: draft },
    { path: broken }
  ])
  const source = path.join(root, 'jar-source')
  await fs.mkdir(source)
  await atomicJson(path.join(source, 'fabric.mod.json'), {
    schemaVersion: 1,
    id: 'moko_test',
    name: 'Moko Test',
    version: '1.0.0'
  })
  await fs.writeFile(path.join(source, 'Moko.class'), 'fixture')
  const jar = path.join(built, 'build/libs/moko-test.jar')
  await fs.mkdir(path.dirname(jar), { recursive: true })
  await createZip(source, jar)
  await fs.mkdir(path.join(broken, 'build/libs'), { recursive: true })
  await fs.writeFile(path.join(broken, 'build/libs/broken.jar'), 'broken archive')
  const before = await fs.readFile(jar),
    manifest = await fs.readFile(path.join(built, 'modmind.project.json'))
  const service = new LauncherService(path.join(root, 'moko'), vault, () => {}, { appData, documents })
  await service.store.init()
  try {
    const catalog = await service.invoke('creation.list', { refresh: true })
    expect(catalog.projects).toHaveLength(3)
    const ready = catalog.projects.find((p: any) => p.name === '可安装作品')
    expect(ready.status).toBe('ready')
    expect(ready.artifacts).toHaveLength(1)
    expect(catalog.projects.filter((p: any) => p.status === 'draft')).toHaveLength(2)
    const target = await service.instances.create('玩家实例', '1.20.1', 'fabric')
    const wrong = await service.instances.create('其他实例', '1.21.1', 'fabric')
    await expect(
      service.invoke('creation.install', { id: ready.id, artifact: ready.artifacts[0].id, target: wrong.id })
    ).rejects.toThrow('匹配')
    await service.invoke('creation.install', {
      id: ready.id,
      artifact: ready.artifacts[0].id,
      target: target.id
    })
    expect(await fs.readFile(await service.store.gameFile(target.id, 'mods/moko-test.jar'))).toEqual(before)
    expect(await service.content.list(wrong.id, 'mods')).toEqual([])
    expect(await fs.readFile(jar)).toEqual(before)
    expect(await fs.readFile(path.join(built, 'modmind.project.json'))).toEqual(manifest)
    await fs.unlink(jar)
    await expect(
      service.invoke('creation.install', { id: ready.id, artifact: ready.artifacts[0].id, target: target.id })
    ).rejects.toThrow('成品已变化')
  } finally {
    await service.shutdown()
  }
})

it('登录自动复制和打开相互独立，浏览器失败时保留可复制的代码并支持重试', async () => {
  const login = { code: 'TEST1234', url: 'https://www.microsoft.com/link', expiresIn: 900 },
    copy = vi.fn(),
    open = vi.fn().mockRejectedValue(new Error('no browser'))
  expect(await presentDeviceLogin(login, { copy, open })).toMatchObject({
    copied: true,
    browserOpened: false,
    presentationError: expect.stringContaining('浏览器未打开')
  })
  expect(copy).toHaveBeenCalledWith(login.code)
  open.mockResolvedValue(undefined)
  expect(await presentDeviceLogin(login, { copy, open })).toMatchObject({
    copied: true,
    browserOpened: true,
    presentationError: undefined
  })
  const result = await presentDeviceLogin(login, {
    copy: async () => {
      throw new Error('locked clipboard')
    },
    open
  })
  expect(result).toMatchObject({
    copied: false,
    browserOpened: true,
    presentationError: expect.stringContaining('自动复制失败')
  })
  expect(() => verificationUrl('https://microsoft.com.evil.example/')).toThrow()
  expect(loginError(new Error('403 Invalid app registration TOKEN=secret'))).toBe(
    'Minecraft Services 拒绝了 Moko 的应用注册（403）。项目持有者需要提交 Minecraft 应用 ID 审核，获准后玩家即可登录。'
  )
})

it('中文名与别名检索走同一目录请求，游戏版本、加载器、分类、排序组合生效', async () => {
  const service = new LauncherService(await temp(), vault)
  await service.store.init()
  const cache = (service.content as any).cache
  const cached = vi.spyOn(cache, 'get').mockResolvedValue({
    data: { hits: [{ slug: 'sodium', title: 'Sodium' }], total_hits: 1 },
    cached: true,
    stale: true
  })
  try {
    const result = await service.invoke('resources.search', {
      type: 'mod',
      query: '钠',
      game: '1.20.1',
      loader: 'fabric',
      sort: 'updated',
      categories: ['optimization']
    })
    const parameters = new URLSearchParams(String(cached.mock.calls[0][0]).slice('search:'.length))
    expect(parameters.get('query')).toBe('Sodium')
    expect(parameters.get('index')).toBe('updated')
    expect(JSON.parse(parameters.get('facets')!)).toEqual([
      ['project_type:mod'],
      ['versions:1.20.1'],
      ['categories:fabric'],
      ['categories:optimization']
    ])
    expect(result).toMatchObject({ stale: true, data: { hits: [{ localizedTitle: '钠', title: 'Sodium' }] } })
    expect(translatedModQuery('农夫乐事')).toBe("Farmer's Delight")
    await expect(
      service.invoke('resources.search', { type: 'mod', categories: ['invalid:syntax'] })
    ).rejects.toThrow('分类')
  } finally {
    await service.shutdown()
  }
})
