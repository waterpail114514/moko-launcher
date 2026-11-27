import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createServer, type Server } from 'node:http'
import { createHash } from 'node:crypto'
import { LauncherService } from '../src/main/service'
import * as network from '../src/main/network'
import { verifiedDownload } from '../src/main/vendor/modmind/downloadService'
import type { ResourceHit, ResourceVersion } from '../src/shared/types'

const roots: string[] = [],
  services: LauncherService[] = [],
  servers: Server[] = []
afterEach(async () => {
  for (const service of services.splice(0)) await service.tasks.shutdown()
  vi.restoreAllMocks()
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  for (const root of roots.splice(0)) {
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('moko-new-resource-'))
      throw new Error('cleanup scope')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
async function setup(type = 'mod') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-new-resource-'))
  roots.push(root)
  const service = new LauncherService(path.join(root, '中文 空格'), {
    available: () => false,
    encrypt: (v) => Buffer.from(v),
    decrypt: (v) => v.toString()
  })
  services.push(service)
  await service.store.init()
  const served: string[] = []
  const server = createServer((req, res) => {
    const name = req.url!.slice(1)
    served.push(name)
    res.end(name)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`
  const projects = new Map<string, ResourceHit>(),
    versions = new Map<string, ResourceVersion>()
  const add = (id: string, kind = 'mod', deps: string[] = []) => {
    projects.set(id, {
      project_id: id,
      slug: id,
      title: '中文 ' + id,
      project_type: kind,
      description: '',
      author: '',
      downloads: 1
    })
    const filename = id + (kind === 'mod' ? '.jar' : '.zip')
    versions.set(id, {
      id: id + '-version',
      project_id: id,
      name: id,
      version_number: '1',
      game_versions: ['1.20.1', '1.21.1'],
      loaders: kind === 'shader' ? ['iris'] : kind === 'resourcepack' ? ['minecraft'] : ['fabric'],
      dependencies: deps.map((id) => ({ project_id: id, dependency_type: 'required' })),
      files: [
        {
          filename,
          primary: true,
          url: `${base}/${filename}`,
          size: Buffer.byteLength(filename),
          hashes: { sha512: createHash('sha512').update(filename).digest('hex') }
        }
      ]
    })
  }
  add('dependency')
  add('main', type, type === 'mod' ? ['dependency'] : [])
  add('iris', 'mod', ['dependency'])
  vi.spyOn(network, 'jsonRequest').mockImplementation(async (url) => {
    const u = new URL(url),
      parts = u.pathname.split('/')
    if (parts[2] === 'version') return [...versions.values()].find((v) => v.id === parts[3]) as any
    if (parts[4] === 'version') return [versions.get(parts[3])] as any
    const data = projects.get(parts[3])
    if (!data) throw new Error('元数据读取失败')
    return data as any
  })
  const game = vi.spyOn(service.game, 'install').mockImplementation(async (id, context) => {
    context.signal.throwIfAborted()
    await service.store.update((s) => {
      s.instances.find((i) => i.id === id)!.versionId = 'fixture-game'
    })
  })
  const input = {
    newInstance: true,
    project: 'main',
    version: 'main-version',
    kind: type === 'mod' ? 'mods' : type === 'shader' ? 'shaderpacks' : 'resourcepacks'
  }
  const wait = async (id: string) => {
    await expect.poll(() => service.store.state.jobs.find((j) => j.id === id)?.status).not.toBe('running')
    return service.store.state.jobs.find((j) => j.id === id)!
  }
  return { service, input, game, wait, served, versions, root }
}
it('新建前只读预览；实际下载完整前置到隔离实例并记录可恢复身份', async () => {
  const f = await setup(),
    { service } = f
  const old = await service.instances.create('原游戏', '1.20.1', 'forge')
  const plan = await service.invoke('resources.newPlan', { project: 'main', version: 'main-version' })
  expect(plan.runtime).toEqual({ minecraft: '1.21.1', loader: 'fabric' })
  expect(f.served).toEqual([])
  expect(service.store.state.instances).toHaveLength(1)
  const result = await service.invoke('resources.install', f.input)
  expect((await f.wait(result.task)).status).toBe('success')
  const item = service.store.instance(result.instance.id)
  expect(item).toMatchObject({
    status: 'ready',
    minecraft: '1.21.1',
    loader: 'fabric',
    contentInstall: { complete: true }
  })
  expect(f.served.sort()).toEqual(['dependency.jar', 'main.jar'])
  expect(await fs.readFile(await service.store.gameFile(item.id, 'mods/main.jar'), 'utf8')).toBe('main.jar')
  expect(await service.content.list(old.id, 'mods')).toEqual([])
})
it('游戏安装失败后由实例重试继续原任务，重启后保留新建身份', async () => {
  const f = await setup()
  f.game.mockRejectedValueOnce(new Error('网络断开'))
  const result = await f.service.invoke('resources.install', f.input)
  expect((await f.wait(result.task)).status).toBe('failed')
  expect(f.service.store.instance(result.instance.id)).toMatchObject({
    status: 'error',
    contentInstall: { complete: false }
  })
  const saved = JSON.parse(await fs.readFile(path.join(f.service.root, 'state.json'), 'utf8'))
  expect(saved.instances[0].contentInstall.input.id).toBe(result.instance.id)
  const retry = await f.service.invoke('instance.install', { id: result.instance.id })
  expect((await f.wait(retry)).status).toBe('success')
  expect(f.service.store.state.instances).toHaveLength(1)
})
it('取消和互斥覆盖整个新建流程，任务重试继续同一实例', async () => {
  const f = await setup()
  f.game.mockImplementationOnce(async (_id, context) => {
    await new Promise<void>((_, reject) => {
      context.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      context.signal.throwIfAborted()
    })
  })
  const result = await f.service.invoke('resources.install', f.input)
  await expect.poll(() => f.game.mock.calls.length).toBe(1)
  await expect(f.service.invoke('instance.install', { id: result.instance.id })).rejects.toThrow('任务')
  await f.service.invoke('task.cancel', { id: result.task })
  expect((await f.wait(result.task)).status).toBe('cancelled')
  expect(f.served).toEqual([])
  const retry = await f.service.invoke('task.retry', { id: result.task })
  expect((await f.wait(retry)).status).toBe('success')
  expect(f.service.store.state.instances).toHaveLength(1)
})
it('版本、前置或目录不匹配在创建之前阻止提交', async () => {
  const f = await setup()
  f.versions.get('dependency')!.game_versions = ['1.18.2']
  await expect(f.service.invoke('resources.install', { ...f.input, game: '1.19' })).rejects.toThrow('不支持')
  await expect(f.service.invoke('resources.install', f.input)).rejects.toThrow('对应版本')
  expect(f.service.store.state.instances).toEqual([])
  expect(f.game).not.toHaveBeenCalled()
})
it('新建下载校验资源类型及目标范围', async () => {
  const f = await setup()
  await expect(f.service.invoke('resources.install', { ...f.input, kind: 'resourcepacks' })).rejects.toThrow(
    '不匹配'
  )
  await expect(f.service.invoke('resources.install', { ...f.input, id: 'an-existing-id' })).rejects.toThrow(
    '留空'
  )
  expect(f.service.store.state.instances).toEqual([])
})
it('资源包创建原版，光影同时安装 Iris 和它的前置', async () => {
  const f = await setup('shader')
  f.versions.get('iris')!.game_versions = ['1.20.1']
  const plan = await f.service.invoke('resources.newPlan', { project: 'main', version: 'main-version' })
  expect(plan.runtime).toEqual({ minecraft: '1.20.1', loader: 'fabric' })
  expect(plan.nodes.map((n: any) => n.project.project_id)).toEqual(['dependency', 'iris', 'main'])
  const result = await f.service.invoke('resources.install', f.input)
  expect((await f.wait(result.task)).status).toBe('success')
  expect(f.served.sort()).toEqual(['dependency.jar', 'iris.jar', 'main.zip'])
  expect(
    await fs.readFile(await f.service.store.gameFile(result.instance.id, 'shaderpacks/main.zip'), 'utf8')
  ).toBe('main.zip')
})
it('光影与 Iris 共用文件事务，中途下载失败后保持空目标并可重试', async () => {
  const f = await setup('shader')
  const original = verifiedDownload.download.bind(verifiedDownload)
  let fail = true
  vi.spyOn(verifiedDownload, 'download').mockImplementation(async (request) => {
    if (fail && request.destination.endsWith('main.zip')) throw new Error('光影网络断开')
    return original(request)
  })
  const result = await f.service.invoke('resources.install', f.input)
  expect((await f.wait(result.task)).status).toBe('failed')
  expect(await f.service.content.list(result.instance.id, 'mods')).toEqual([])
  expect(await f.service.content.list(result.instance.id, 'shaderpacks')).toEqual([])
  fail = false
  const retry = await f.service.invoke('task.retry', { id: result.task })
  expect((await f.wait(retry)).status).toBe('success')
  expect(f.service.store.instance(result.instance.id).contentInstall?.complete).toBe(true)
  expect(f.service.store.state.instances).toHaveLength(1)
})

it('资源包通过同一服务安装到新建的原版实例', async () => {
  const f = await setup('resourcepack')
  const result = await f.service.invoke('resources.install', f.input)
  expect((await f.wait(result.task)).status).toBe('success')
  expect(f.service.store.instance(result.instance.id).loader).toBe('vanilla')
  expect(
    await fs.readFile(await f.service.store.gameFile(result.instance.id, 'resourcepacks/main.zip'), 'utf8')
  ).toBe('main.zip')
})
