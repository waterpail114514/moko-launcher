import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer, type Server } from 'node:http'
import { createHash } from 'node:crypto'
import { Content } from '../src/main/content'
import { Store } from '../src/main/storage'
import { Instances } from '../src/main/instances'
import { CatalogCache } from '../src/main/network'
import * as network from '../src/main/network'
import type { ResourceHit, ResourceVersion } from '../src/shared/types'
const roots: string[] = [],
  servers: Server[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  for (const root of roots.splice(0)) {
    if (!path.resolve(root).startsWith(path.join(os.tmpdir(), 'moko-resource-plan-')))
      throw new Error('清理范围错误')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-resource-plan-'))
  roots.push(root)
  const store = new Store(root)
  await store.init()
  const instances = new Instances(store)
  const a = await instances.create('中文 目标实例', '1.20.1', 'fabric')
  const b = await instances.create('隔离实例', '1.20.1', 'fabric')
  const served: string[] = []
  let fail = '',
    slow = false
  const server = createServer((request, response) => {
    const name = request.url!.slice(1)
    served.push(name)
    if (name === fail) {
      response.writeHead(503)
      response.end('retry')
      return
    }
    const data = Buffer.from(name)
    response.writeHead(200, { 'Content-Length': data.length })
    if (slow) {
      response.write(data.subarray(0, 1))
      setTimeout(() => response.end(data.subarray(1)), 300)
    } else response.end(data)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`
  const projects = new Map<string, ResourceHit>()
  const versions = new Map<string, ResourceVersion>()
  const add = (
    id: string,
    dependencies: ResourceVersion['dependencies'] = [],
    project = id,
    type = 'mod'
  ) => {
    projects.set(project, {
      project_id: project,
      title: project,
      description: 'fixture',
      project_type: type,
      author: 'Moko',
      downloads: 1,
      slug: project
    })
    const filename = id + (type === 'mod' ? '.jar' : '.zip')
    const version: ResourceVersion = {
      id,
      project_id: project,
      name: id,
      version_number: id,
      game_versions: ['1.20.1'],
      loaders: ['fabric'],
      dependencies,
      files: [
        {
          filename,
          primary: true,
          size: Buffer.byteLength(filename),
          url: `${url}/${filename}`,
          hashes: { sha512: createHash('sha512').update(filename).digest('hex') }
        }
      ]
    }
    versions.set(id, version)
    return version
  }
  add('c')
  add('b', [{ project_id: 'c', dependency_type: 'required' }])
  add('d', [{ project_id: 'c', dependency_type: 'required' }])
  add('optional')
  add('embedded')
  add('incompatible')
  add('a', [
    { project_id: 'b', version_id: 'b', dependency_type: 'required' },
    { version_id: 'd', dependency_type: 'required' },
    { project_id: 'optional', dependency_type: 'optional' },
    { project_id: 'embedded', dependency_type: 'embedded' },
    { project_id: 'incompatible', dependency_type: 'incompatible' }
  ])
  const cache = new CatalogCache(root)
  const content = new Content(store, cache, () => '')
  vi.spyOn(content, 'project').mockImplementation(async (id) => {
    const data = projects.get(id)
    if (!data) throw new Error('项目读取失败')
    return { data, cached: true, stale: false }
  })
  vi.spyOn(content, 'versions').mockImplementation(async (id) => ({
    data: [...versions.values()].filter((version) => version.project_id === id),
    cached: true,
    stale: false
  }))
  vi.spyOn(cache, 'get').mockImplementation(async (key) => {
    const data = versions.get(key.replace('resource-version:', ''))
    if (!data) throw new Error('版本读取失败')
    return { data, cached: true, stale: false } as any
  })
  const context = { signal: new AbortController().signal, report: () => {} }
  return {
    store,
    a,
    b,
    content,
    add,
    versions,
    projects,
    cache,
    served,
    context,
    fail: (name: string) => {
      fail = name
    },
    slow: () => {
      slow = true
    }
  }
}

it('按所选发布版本整理完整前置树，共享前置去重并分开可选、内含与不兼容资源', async () => {
  const f = await setup()
  const plan = await f.content.plan('a', 'a', { id: f.a.id })
  expect(plan.issues).toEqual([])
  expect(plan.nodes.map((node) => node.project.project_id)).toEqual(['c', 'b', 'd', 'a'])
  expect(plan.downloadCount).toBe(4)
  expect(plan.nodes.at(-1)!.dependencies.map((dep) => dep.type)).toEqual([
    'required',
    'required',
    'optional',
    'embedded',
    'incompatible'
  ])
  expect(plan.nodes.find((node) => node.project.project_id === 'd')!.dependencies[0].node).toBe('c')
  f.add('a-old', [{ project_id: 'optional', dependency_type: 'required' }], 'a')
  expect(
    (await f.content.plan('a', 'a-old', { id: f.a.id })).nodes.map((node) => node.project.project_id)
  ).toEqual(['optional', 'a'])
  expect(f.served).toEqual([])
})

it('浏览版本与目标实例版本分开，前置查询和缓存始终跟随正在浏览的版本', async () => {
  const f = await setup()
  await f.store.update((state) => {
    state.instances.find((instance) => instance.id === f.a.id)!.minecraft = '1.20.6'
  })
  f.add('c-1.20.6', [], 'c').game_versions = ['1.20.6']
  vi.mocked(f.content.versions).mockRestore()
  vi.mocked(f.cache.get).mockRestore()
  const requestedGames: string[] = []
  const metadata = vi.spyOn(network, 'jsonRequest').mockImplementation(async (url) => {
    const endpoint = new URL(url)
    if (endpoint.pathname.includes('/project/')) {
      const project = endpoint.pathname.split('/')[3]
      const games = JSON.parse(endpoint.searchParams.get('game_versions') ?? '[]') as string[]
      requestedGames.push(...games)
      return [...f.versions.values()].filter(
        (version) =>
          version.project_id === project &&
          (!games.length || version.game_versions.some((game) => games.includes(game)))
      ) as any
    }
    return f.versions.get(endpoint.pathname.split('/').at(-1)!) as any
  })
  // Populate the target's catalog first, as happens before changing the detail filter.
  expect((await f.content.versions('c', f.a.id)).data.map((version) => version.id)).toEqual(['c-1.20.6'])
  const preview = await f.content.plan('a', 'a', { id: f.a.id, game: '1.20.1', loader: 'fabric' })
  expect(preview.issues).toEqual([])
  expect(preview.nodes.find((node) => node.project.project_id === 'c')!.version.id).toBe('c')
  expect(requestedGames).toEqual(['1.20.6', '1.20.1'])
  const browseOnly = await f.content.plan('a', 'a', { game: '1.20.1', loader: 'fabric' })
  expect(browseOnly.issues).toEqual([])
  expect(requestedGames).toHaveLength(2)
  await metadata.withImplementation(
    async () => {
      throw new Error('offline')
    },
    async () => {
      const cached = await f.content.plan('a', 'a', {
        id: f.a.id,
        game: '1.20.1',
        loader: 'fabric',
        fresh: true
      })
      expect(cached.stale).toBe(true)
      expect(cached.issues).toEqual([])
      expect(cached.nodes.find((node) => node.project.project_id === 'c')!.version.id).toBe('c')
    }
  )
  // Installation still validates the actual destination and never uses preview overrides.
  await expect(f.content.install(f.a.id, 'a', 'a', 'mods', f.context)).rejects.toThrow('不兼容')
  expect(await f.content.list(f.a.id, 'mods')).toEqual([])
  await f.content.install(f.b.id, 'a', 'a', 'mods', f.context)
  expect((await f.content.list(f.b.id, 'mods')).map((file) => file.name)).toEqual([
    'a.jar',
    'b.jar',
    'c.jar',
    'd.jar'
  ])
})

it('真实安装完整必需依赖树并复用已校验前置，文件只写入目标中文路径', async () => {
  const f = await setup()
  await f.content.install(f.a.id, 'b', 'b', 'mods', f.context)
  f.served.length = 0
  const before = await f.content.plan('a', 'a', { id: f.a.id })
  expect(before.nodes.find((node) => node.project.project_id === 'b')!.status).toBe('installed')
  expect(before.downloadCount).toBe(2)
  await f.content.install(f.a.id, 'a', 'a', 'mods', f.context)
  expect(f.served.sort()).toEqual(['a.jar', 'd.jar'])
  expect((await f.content.list(f.a.id, 'mods')).map((file) => file.name)).toEqual([
    'a.jar',
    'b.jar',
    'c.jar',
    'd.jar'
  ])
  expect(await f.content.list(f.b.id, 'mods')).toEqual([])
  expect((await f.content.plan('a', 'a', { id: f.a.id })).downloadCount).toBe(0)
})

it('前置按各自资源类型写入目录，资源包依赖模组时复用同一安装计划', async () => {
  const f = await setup()
  f.add('pack', [{ project_id: 'b', dependency_type: 'required' }], 'pack', 'resourcepack')
  await f.content.install(f.a.id, 'pack', 'pack', 'resourcepacks', f.context)
  expect((await f.content.list(f.a.id, 'resourcepacks')).map((file) => file.name)).toEqual(['pack.zip'])
  expect((await f.content.list(f.a.id, 'mods')).map((file) => file.name)).toEqual(['b.jar', 'c.jar'])
})

it('精确前置版本冲突、加载器不符与缺失下载信息在写入前拦住', async () => {
  const f = await setup()
  f.add('c-old', [], 'c')
  f.versions.get('b')!.dependencies[0].version_id = 'c'
  f.versions.get('d')!.dependencies[0].version_id = 'c-old'
  const plan = await f.content.plan('a', 'a', { id: f.a.id })
  expect(plan.issues.join()).toContain('前置版本冲突')
  await expect(f.content.install(f.a.id, 'a', 'a', 'mods', f.context)).rejects.toThrow('前置版本冲突')
  f.versions.get('d')!.dependencies = [{ file_name: 'unknown.jar', dependency_type: 'required' }]
  expect((await f.content.plan('a', 'a', { id: f.a.id })).issues.join()).toContain('缺少下载信息')
  f.versions.get('b')!.loaders = ['forge']
  expect((await f.content.plan('a', 'a', { id: f.a.id })).issues.join()).toContain('不兼容')
  expect(f.served).toEqual([])
})

it('后续分支指定精确前置时重新统一版本，已安装的兼容前置优先保留', async () => {
  const f = await setup()
  f.add('c-old', [], 'c')
  f.versions.get('d')!.dependencies[0].version_id = 'c-old'
  const pinned = await f.content.plan('a', 'a', { id: f.a.id })
  expect(pinned.issues).toEqual([])
  expect(pinned.nodes.find((node) => node.project.project_id === 'c')!.version.id).toBe('c-old')
  await f.content.install(f.a.id, 'c', 'c-old', 'mods', f.context)
  delete f.versions.get('d')!.dependencies[0].version_id
  const reused = await f.content.plan('a', 'a', { id: f.a.id })
  expect(reused.nodes.find((node) => node.project.project_id === 'c')!.version.id).toBe('c-old')
  expect(reused.nodes.find((node) => node.project.project_id === 'c')!.status).toBe('installed')
})

it('循环依赖有限去重，跨版本和路径注入被拒绝', async () => {
  const f = await setup()
  f.versions.get('c')!.dependencies.push({ project_id: 'a', dependency_type: 'required' })
  expect((await f.content.plan('a', 'a', { id: f.a.id })).nodes).toHaveLength(4)
  f.versions.get('a')!.game_versions = ['1.21.1']
  await expect(f.content.plan('a', 'a', { id: f.a.id })).rejects.toThrow('不兼容')
  f.versions.get('a')!.game_versions = ['1.20.1']
  f.versions.get('a')!.files[0].filename = '..\\escape.jar'
  await expect(f.content.plan('a', 'a', { id: f.a.id })).rejects.toThrow('文件名无效')
})

it('已有精确本地文件按校验值复用，禁用前置与本地修改明确阻断', async () => {
  const f = await setup()
  const file = await f.store.gameFile(f.a.id, 'mods/c.jar')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, 'c.jar')
  expect((await f.content.plan('a', 'a', { id: f.a.id })).nodes[0].status).toBe('installed')
  await fs.rename(file, file + '.disabled')
  expect((await f.content.plan('a', 'a', { id: f.a.id })).issues.join()).toContain('已禁用')
  await fs.unlink(file + '.disabled')
  await f.content.install(f.a.id, 'c', 'c', 'mods', f.context)
  await fs.writeFile(file, 'local edit')
  expect((await f.content.plan('a', 'a', { id: f.a.id })).issues.join()).toContain('本地修改')
  await expect(f.content.install(f.a.id, 'a', 'a', 'mods', f.context)).rejects.toThrow('本地修改')
  expect(await fs.readFile(file, 'utf8')).toBe('local edit')
})

it('声明为不兼容且已启用的受管理资源阻断安装', async () => {
  const f = await setup()
  await f.content.install(f.a.id, 'incompatible', 'incompatible', 'mods', f.context)
  expect((await f.content.plan('a', 'a', { id: f.a.id })).issues.join()).toContain('不兼容资源')
  await expect(f.content.install(f.a.id, 'a', 'a', 'mods', f.context)).rejects.toThrow('不兼容资源')
  await f.content.toggle(f.a.id, 'mods', 'incompatible.jar')
  expect((await f.content.plan('a', 'a', { id: f.a.id })).issues).toEqual([])
})

it('中途下载失败保持原文件与元数据，重试后完整安装', async () => {
  const f = await setup()
  await f.content.install(f.a.id, 'c', 'c', 'mods', f.context)
  const before = structuredClone(f.store.instance(f.a.id).installedFiles)
  f.fail('b.jar')
  await expect(f.content.install(f.a.id, 'a', 'a', 'mods', f.context)).rejects.toThrow()
  expect(f.store.instance(f.a.id).installedFiles).toEqual(before)
  expect((await f.content.list(f.a.id, 'mods')).map((file) => file.name)).toEqual(['c.jar'])
  f.fail('')
  await f.content.install(f.a.id, 'a', 'a', 'mods', f.context)
  expect(await f.content.list(f.a.id, 'mods')).toHaveLength(4)
}, 20000)

it('取消中途下载后保持空目录，重试可安装且隔离实例保持原状', async () => {
  const f = await setup()
  f.slow()
  const controller = new AbortController()
  const installing = f.content.install(f.a.id, 'a', 'a', 'mods', {
    signal: controller.signal,
    report: () => {}
  })
  const timer = setInterval(() => {
    if (f.served.length) controller.abort()
  }, 10)
  try {
    await expect(installing).rejects.toThrow()
  } finally {
    clearInterval(timer)
  }
  expect(await f.content.list(f.a.id, 'mods')).toEqual([])
  expect(f.store.instance(f.a.id).installedFiles ?? {}).toEqual({})
  await f.content.install(f.a.id, 'a', 'a', 'mods', f.context)
  expect(await f.content.list(f.a.id, 'mods')).toHaveLength(4)
  expect(await f.content.list(f.b.id, 'mods')).toEqual([])
})
