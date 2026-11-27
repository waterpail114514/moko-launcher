import { afterEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer, type Server, type RequestListener } from 'node:http'
import { createHash } from 'node:crypto'
import { Store, within, atomicJson } from '../src/main/storage'
import { Instances } from '../src/main/instances'
import { Content } from '../src/main/content'
import { CatalogCache } from '../src/main/network'
import { Tasks } from '../src/main/tasks'
import { Accounts, offlineUuid } from '../src/main/accounts'
import { DownloadManager } from '../src/main/vendor/modmind/downloadService'
import { createZip, extractZip, zipJson } from '../src/main/archive'
import { LauncherService } from '../src/main/service'
import { McpServer } from '../src/main/mcp'
const roots: string[] = [],
  servers: Server[] = []
const context = () => ({ signal: new AbortController().signal, report: () => {} })
async function temp() {
  const p = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-test-'))
  roots.push(p)
  return p
}
async function store() {
  const s = new Store(await temp())
  await s.init()
  return s
}
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
  }
  for (const dir of roots.splice(0)) {
    const resolved = path.resolve(dir)
    if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep + 'moko-test-'))
      throw new Error('测试清理路径无效')
    await fs.rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
describe('实例内容、备份与恢复', () => {
  it('中文和空格路径持久化，实例隔离且启停不影响另一个实例', async () => {
    const s = await store(),
      instances = new Instances(s),
      a = await instances.create('茉可 世界', '1.20.1', 'fabric'),
      b = await instances.create('第二个世界', '1.21.1')
    const content = new Content(s, new CatalogCache(s.root), () => ''),
      file = path.join(await temp(), 'example.jar')
    await fs.writeFile(file, 'jar-content')
    await content.importFiles(a.id, 'mods', [file])
    await content.toggle(a.id, 'mods', 'example.jar')
    expect((await content.list(a.id, 'mods'))[0].enabled).toBe(false)
    expect(await content.list(b.id, 'mods')).toEqual([])
    await content.toggle(a.id, 'mods', 'example.jar.disabled')
    expect((await content.list(a.id, 'mods'))[0].enabled).toBe(true)
    const reloaded = new Store(s.root)
    await reloaded.init()
    expect(reloaded.instance(a.id).name).toBe('茉可 世界')
  })
  it('备份真实存档，恢复前生成安全备份并替换内容', async () => {
    const s = await store(),
      instances = new Instances(s),
      a = await instances.create('备份测试', '1.20.1')
    const file = await s.gameFile(a.id, 'saves/世界/level.dat')
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, 'before')
    await instances.backup(a.id, context())
    const backup = (await instances.backups(a.id))[0]
    await fs.writeFile(file, 'after')
    await fs.writeFile(await s.gameFile(a.id, 'new-file.txt'), 'should be removed')
    await instances.restore(a.id, backup.name, context())
    expect(await fs.readFile(file, 'utf8')).toBe('before')
    expect((await instances.backups(a.id)).length).toBe(2)
    await expect(fs.stat(await s.gameFile(a.id, 'new-file.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('删除后文件在回收站中，恢复实例保留设置与内容', async () => {
    const s = await store(),
      instances = new Instances(s),
      a = await instances.create('可恢复', '1.20.1')
    await fs.writeFile(await s.gameFile(a.id, 'options.txt'), 'music:0')
    await instances.remove(a.id)
    expect(s.state.instances).toHaveLength(0)
    expect((await instances.trash())[0].id).toBe(a.id)
    await instances.undelete(a.id)
    expect(await fs.readFile(await s.gameFile(a.id, 'options.txt'), 'utf8')).toBe('music:0')
  })
  it('导出 mrpack 后可以读取清单与自带覆盖文件', async () => {
    const s = await store(),
      instances = new Instances(s),
      a = await instances.create('整合包', '1.20.1', 'fabric', '0.19.3')
    await fs.writeFile(await s.gameFile(a.id, 'options.txt'), 'music:0')
    const file = path.join(await temp(), 'export.mrpack')
    await instances.export(a.id, file, context())
    const index = await zipJson(file, 'modrinth.index.json')
    expect(index.dependencies).toEqual({ minecraft: '1.20.1', 'fabric-loader': '0.19.3' })
    expect((await instances.inspectPack(file)).format).toBe('modrinth')
    const output = await temp()
    await extractZip(file, output)
    expect(await fs.readFile(path.join(output, 'overrides/options.txt'), 'utf8')).toBe('music:0')
  })
})
describe('路径、数据和凭据', () => {
  it.each([
    '../outside',
    '/absolute',
    'C:/outside',
    'mods/../outside',
    'mods\\outside',
    'mods/file.jar:stream',
    'mods/CON',
    'mods/file.',
    'mods//file'
  ])('拒绝越界或 Windows 特殊路径：%s', (relative) => {
    expect(() => within(path.resolve('instances'), relative)).toThrow()
  })
  it('损坏数据保留原文件并清楚报错', async () => {
    const root = await temp(),
      file = path.join(root, 'state.json')
    await fs.writeFile(file, 'broken')
    await expect(new Store(root).init()).rejects.toThrow('原文件已保留')
    expect(await fs.readFile(file, 'utf8')).toBe('broken')
  })
  it('并发设置写入保持所有变更', async () => {
    const s = await store()
    await Promise.all([
      s.update((v) => {
        v.settings.memory = 6144
      }),
      s.update((v) => {
        v.settings.theme = 'dark'
      })
    ])
    const loaded = new Store(s.root)
    await loaded.init()
    expect(loaded.state.settings.memory).toBe(6144)
    expect(loaded.state.settings.theme).toBe('dark')
  })
  it('离线 UUID 与 Java 的 nameUUIDFromBytes 规则一致且账号切换持久化', async () => {
    expect(offlineUuid('Notch')).toBe('b50ad385829d3141a2167e7d7539ba7f')
    const s = await store(),
      accounts = new Accounts(
        s,
        { available: () => true, encrypt: (t) => Buffer.from(t), decrypt: (b) => b.toString() },
        () => {}
      )
    await accounts.init()
    const a = await accounts.addOffline('MokoQA')
    expect(s.state.selectedAccount).toBe(a.id)
    await expect(accounts.addOffline('../invalid')).rejects.toThrow()
    await expect(accounts.addOffline('MokoQA')).rejects.toThrow('已存在')
  })
  it('加密不可用时阻止明文写入凭据', async () => {
    const s = await store(),
      accounts = new Accounts(
        s,
        { available: () => false, encrypt: (t) => Buffer.from(t), decrypt: (b) => b.toString() },
        () => {}
      )
    await expect(accounts.setSecret('test', 'secret')).rejects.toThrow('加密')
    await expect(fs.stat(path.join(s.root, 'accounts.enc.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('目录链接不能用来写入其他实例', async () => {
    const s = await store(),
      i = await new Instances(s).create('link test', '1.20.1'),
      outside = await temp()
    await fs.symlink(
      outside,
      path.join(s.game(i.id), 'mods'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    await expect(s.gameFile(i.id, 'mods/mod.jar')).rejects.toThrow('目录链接')
  })
})
describe('下载取消、校验、恢复和回退', () => {
  async function host(handler: RequestListener) {
    const server = createServer(handler)
    servers.push(server)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    return `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`
  }
  it('错误校验值回退到下一个源，只有有效文件被发布', async () => {
    const good = Buffer.from('verified game content'),
      hash = createHash('sha256').update(good).digest('hex')
    const base = await host((req, res) => {
        res.end(req.url === '/bad' ? 'corrupt' : good)
      }),
      root = await temp(),
      dest = path.join(root, '游戏.jar'),
      manager = new DownloadManager()
    const result = await manager.download({
      sources: [
        { id: 'bad', label: 'bad', url: base + '/bad' },
        { id: 'good', label: 'good', url: base + '/good' }
      ],
      destination: dest,
      expectedHash: { algorithm: 'sha256', value: hash },
      retriesPerSource: 1
    })
    expect(result.source.id).toBe('good')
    expect(await fs.readFile(dest)).toEqual(good)
    expect(result.failures).toHaveLength(1)
    await manager.shutdown()
  })
  it('中途取消保留已有目标，重试可复用并完成断点文件', async () => {
    const good = Buffer.alloc(256 * 1024, 77),
      hash = createHash('sha256').update(good).digest('hex'),
      ranges: string[] = []
    const base = await host((req, res) => {
        const range = req.headers.range
        if (range) ranges.push(range)
        const start = range ? Number(/bytes=(\d+)/.exec(range)![1]) : 0
        res.statusCode = range ? 206 : 200
        res.setHeader('Content-Length', good.length - start)
        res.setHeader('ETag', '"v1"')
        if (range) res.setHeader('Content-Range', `bytes ${start}-${good.length - 1}/${good.length}`)
        let offset = start
        const timer = setInterval(() => {
          if (offset >= good.length) {
            clearInterval(timer)
            res.end()
            return
          }
          res.write(good.subarray(offset, offset + 8192))
          offset += 8192
        }, 5)
        res.on('close', () => clearInterval(timer))
      }),
      dest = path.join(await temp(), 'download.jar'),
      manager = new DownloadManager(),
      controller = new AbortController()
    await fs.writeFile(dest, 'previous')
    const options = {
      sources: [{ id: 'test', label: 'test', url: base + '/file' }],
      destination: dest,
      expectedHash: { algorithm: 'sha256' as const, value: hash },
      resume: true,
      retriesPerSource: 1
    }
    await expect(
      manager.download({
        ...options,
        signal: controller.signal,
        onProgress: (p) => {
          if (p.downloaded > 32768) controller.abort()
        }
      })
    ).rejects.toThrow()
    expect(await fs.readFile(dest, 'utf8')).toBe('previous')
    await manager.download(options)
    expect(await fs.readFile(dest)).toEqual(good)
    expect(ranges.length).toBeGreaterThan(0)
    await manager.shutdown()
  })
})
describe('任务与真实 MCP 调用', () => {
  it('实例任务互斥，取消后释放锁且可重试', async () => {
    const s = await store(),
      tasks = new Tasks(
        s,
        () => {},
        () => {}
      )
    let attempts = 0
    tasks.handlers.set('example', async (_input, c) => {
      if (++attempts === 1)
        await new Promise<void>((_r, reject) =>
          c.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
        )
    })
    const id = await tasks.start('example', 'example', {}, 'instance-a')
    await expect(tasks.start('example', 'example', {}, 'instance-a')).rejects.toThrow('正在执行')
    await tasks.cancel(id)
    while (tasks.controllers.has(id)) await new Promise((r) => setTimeout(r, 10))
    expect(s.state.jobs[0].status).toBe('cancelled')
    const retry = await tasks.retry(id)
    while (tasks.controllers.has(retry)) await new Promise((r) => setTimeout(r, 10))
    expect(s.state.jobs.at(-1)?.status).toBe('success')
  })
  it('通过 MCP 发现工具、创建隔离实例、回读业务状态并拒绝未认证调用', async () => {
    const root = await temp(),
      service = new LauncherService(root, {
        available: () => true,
        encrypt: (t) => Buffer.from(t),
        decrypt: (b) => b.toString()
      }),
      mcp = new McpServer(service)
    await service.init()
    const probe = createServer()
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r))
    const port = (probe.address() as import('node:net').AddressInfo).port
    await new Promise<void>((r) => probe.close(() => r()))
    await mcp.start(port)
    try {
      const url = `http://127.0.0.1:${port}/mcp`,
        token = await fs.readFile(path.join(root, 'mcp-token'), 'utf8'),
        call = async (method: string, params?: unknown) => {
          const res = await fetch(url, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
          })
          return await res.json()
        }
      expect((await fetch(url, { method: 'POST' })).status).toBe(401)
      expect((await call('initialize')).result.serverInfo.name).toBe('moko-launcher')
      expect(
        (await call('tools/list')).result.tools.some((x: any) => x.name === 'moko_instance_create')
      ).toBe(true)
      const created = await call('tools/call', {
        name: 'moko_instance_create',
        arguments: { name: 'MCP 测试', game: '1.20.1', install: false }
      })
      expect(created.result.structuredContent.result.instance.name).toBe('MCP 测试')
      const state = await call('tools/call', { name: 'moko_state', arguments: {} })
      expect(state.result.structuredContent.result.instances).toHaveLength(1)
      const id = created.result.structuredContent.result.instance.id
      const memory = await call('tools/call', { name: 'moko_game_memory', arguments: { id } })
      expect(memory.result.structuredContent.result).toMatchObject({ mode: 'auto', inherited: true, modCount: 0 })
      await call('tools/call', { name: 'moko_instance_patch', arguments: { id, memoryMode: 'manual', memory: 5500 } })
      const manual = await call('tools/call', { name: 'moko_game_memory', arguments: { id } })
      expect(manual.result.structuredContent.result).toMatchObject({ mode: 'manual', maxMemory: 5500 })
    } finally {
      await mcp.close()
    }
  })
})
