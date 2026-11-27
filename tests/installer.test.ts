import { expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { LauncherService } from '../src/main/service'
import { CatalogCache, configureNetwork, requestFetch, getDispatcher } from '../src/main/network'
import { MockAgent, request } from 'undici'
import { ensureXmclUndiciCompatibility } from '../src/main/vendor/modmind/xmclUndiciCompatibility'
import { createZip } from '../src/main/archive'
import { atomicJson } from '../src/main/storage'

it('NeoForge 版本目录在网络、同步和格式错误时切源，并允许重试', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-neoforge-catalog-'))
  const previous = getDispatcher()
  const mock = new MockAgent().enableCallHistory()
  mock.disableNetConnect()
  const official = 'https://maven.neoforged.net'
  const bmclapi = 'https://bmclapi2.bangbang93.com'
  const qlu = 'https://mirrors4.qlu.edu.cn'
  const cdn = 'https://neoforged.forgecdn.net'
  const modern = '/net/neoforged/neoforge/maven-metadata.xml'
  const legacy = '/net/neoforged/forge/maven-metadata.xml'
  const catalog = (...versions: string[]) =>
    `<metadata><versioning><versions>${versions.map((v) => `<version>${v}</version>`).join('')}</versions></versioning></metadata>`
  const intercept = (origin: string, path: string) => mock.get(origin).intercept({ method: 'GET', path })
  const service = new LauncherService(root, {
    available: () => false,
    encrypt: () => {
      throw new Error('unused')
    },
    decrypt: () => {
      throw new Error('unused')
    }
  })
  const loaders = (game: string) => service.invoke('loaders', { game, loader: 'neoforge' })
  configureNetwork(mock)
  try {
    await service.store.init()
    await service.store.update((state) => {
      state.settings.downloadSource = 'official'
    })
    intercept(official, '/releases' + modern).replyWithError(new Error('socket closed'))
    intercept(bmclapi, '/maven' + modern).reply(200, catalog('21.3.1'))
    intercept(qlu, '/bmclapi' + modern).reply(200, '<html><version>21.1.999</version></html>')
    intercept(cdn, '/releases' + modern).reply(200, catalog('21.1.1', '21.3.1', '21.1.2'))
    expect(await loaders('1.21.1')).toMatchObject({ data: ['21.1.2', '21.1.1'], cached: false })
    expect(await loaders('1.21.1')).toMatchObject({ data: ['21.1.2', '21.1.1'], cached: true })
    expect(mock.getCallHistory()?.calls().map((call) => call.origin)).toEqual([official, bmclapi, qlu, cdn])

    intercept(official, '/releases' + modern).reply(200, catalog('21.1.2'))
    expect(await loaders('1.20.4')).toMatchObject({ data: [] })

    await service.store.update((state) => {
      state.settings.downloadSource = 'mirror'
    })
    mock.getCallHistory()?.clear()
    intercept(bmclapi, '/maven' + legacy).reply(503)
    intercept(cdn, '/releases' + legacy).reply(503)
    intercept(official, '/releases' + legacy).reply(503)
    await expect(loaders('1.20.1')).rejects.toThrow('NeoForge 版本列表获取失败')
    expect(mock.getCallHistory()?.calls().map((call) => call.origin)).toEqual([bmclapi, cdn, official])
    intercept(bmclapi, '/maven' + legacy).reply(200, catalog('1.20.1-47.1.106'))
    expect(await loaders('1.20.1')).toMatchObject({ data: ['1.20.1-47.1.106'] })
    mock.assertNoPendingInterceptors()
  } finally {
    configureNetwork(previous)
    await mock.close()
    if (!path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'moko-neoforge-catalog-'))
      throw new Error('测试目录无效')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

it('从本地 HTTP 清单实际安装并校验客户端与资源索引，复用已验证文件', async () => {
  ensureXmclUndiciCompatibility()
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-install-test-'))
  const client = Buffer.from('test fixture only - no game content'),
    index = Buffer.from(JSON.stringify({ objects: {} })),
    mod = Buffer.from('small mod download fixture')
  const sha1 = (bytes: Buffer) => createHash('sha1').update(bytes).digest('hex')
  let metadata = Buffer.alloc(0),
    requests: string[] = []
  let holdMod = true,
    requestedMod = false
  const server = createServer((req, res) => {
    requests.push(req.url!)
    if (req.url === '/mod.jar') {
      requestedMod = true
      if (holdMod) return
      res.setHeader('Content-Length', mod.length)
      res.end(mod)
      return
    }
    const value =
      req.url === '/version.json'
        ? metadata
        : req.url === '/client.jar'
          ? client
          : req.url === '/assets.json'
            ? index
            : undefined
    if (!value) {
      res.statusCode = 404
      res.end()
      return
    }
    res.setHeader('Content-Length', value.length)
    res.end(value)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`
  metadata = Buffer.from(
    JSON.stringify({
      id: '1.20.1',
      type: 'release',
      time: '2023-06-12T00:00:00Z',
      releaseTime: '2023-06-12T00:00:00Z',
      mainClass: 'net.minecraft.client.main.Main',
      assets: 'fixture',
      assetIndex: {
        id: 'fixture',
        sha1: sha1(index),
        size: index.length,
        totalSize: 0,
        url: base + '/assets.json'
      },
      libraries: [],
      arguments: { game: [], jvm: [] },
      downloads: { client: { sha1: sha1(client), size: client.length, url: base + '/client.jar' } }
    })
  )
  const service = new LauncherService(root, {
    available: () => false,
    encrypt: () => {
      throw new Error('unused')
    },
    decrypt: () => {
      throw new Error('unused')
    }
  })
  try {
    await service.store.init()
    await service.store.update((s) => {
      s.settings.downloadSource = 'official'
    })
    service.java.resolve = async () => ({
      path: 'fixture-java-unused-by-vanilla-install',
      version: '17',
      major: 17
    })
    service.game.versions = async () => ({
      data: [
        {
          id: '1.20.1',
          type: 'release',
          url: base + '/version.json',
          releaseTime: '2023-06-12T00:00:00Z',
          sha1: sha1(metadata)
        }
      ],
      cached: false,
      stale: false
    })
    const instance = await service.instances.create('真实安装链路验证样本', '1.20.1')
    const context = { signal: new AbortController().signal, report: () => {} }
    await service.game.install(instance.id, context, false)
    const installed = service.store.instance(instance.id)
    expect(installed.status).toBe('ready')
    expect(installed.resourceRoot).toBe(path.join(root, 'runtime'))
    expect(await fs.readFile(path.join(root, 'runtime/versions/1.20.1/1.20.1.jar'))).toEqual(client)
    expect(await fs.readFile(path.join(root, `runtime/assets/indexes/${sha1(index)}.json`))).toEqual(index)
    const count = requests.filter((x) => x === '/client.jar').length
    await service.game.install(instance.id, context, false)
    expect(requests.filter((x) => x === '/client.jar').length).toBe(count)

    const packSource = path.join(root, 'pack-source'),
      pack = path.join(root, 'fixture.mrpack')
    await atomicJson(path.join(packSource, 'modrinth.index.json'), {
      formatVersion: 1,
      game: 'minecraft',
      name: '整合包恢复样本',
      versionId: '1',
      dependencies: { minecraft: '1.20.1' },
      files: [
        {
          path: 'mods/fixture.jar',
          fileSize: mod.length,
          hashes: { sha512: createHash('sha512').update(mod).digest('hex') },
          downloads: [base + '/mod.jar']
        }
      ]
    })
    await atomicJson(path.join(packSource, 'overrides/config/fixture.json'), { restored: true })
    await createZip(packSource, pack)
    const imported = await service.invoke('pack.import', { path: pack })
    await expect.poll(() => requestedMod).toBe(true)
    // Base game has completed, but the pack is still downloading its content.
    expect(service.store.instance(imported.instance.id)).toMatchObject({
      status: 'new',
      pack: { complete: false }
    })
    await service.invoke('task.cancel', { id: imported.task })
    await expect
      .poll(() => service.store.state.jobs.find((j) => j.id === imported.task)?.status)
      .toBe('cancelled')
    expect(await service.content.list(imported.instance.id, 'mods')).toHaveLength(0)
    holdMod = false
    const resumed = await service.invoke('instance.install', { id: imported.instance.id })
    expect(service.store.state.jobs.find((j) => j.id === resumed)?.kind).toBe('importPack')
    await expect.poll(() => service.store.state.jobs.find((j) => j.id === resumed)?.status).toBe('success')
    expect(service.store.instance(imported.instance.id)).toMatchObject({
      status: 'ready',
      pack: { complete: true }
    })
    expect(await fs.readFile(await service.store.gameFile(imported.instance.id, 'mods/fixture.jar'))).toEqual(
      mod
    )
    expect(
      JSON.parse(
        await fs.readFile(await service.store.gameFile(imported.instance.id, 'config/fixture.json'), 'utf8')
      )
    ).toEqual({ restored: true })
  } finally {
    await service.shutdown()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    if (!path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'moko-install-test-'))
      throw new Error('测试目录无效')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}, 15000)

it('断网时回退到已有目录，明确标记缓存和过期状态', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-cache-test-'))
  try {
    const cache = new CatalogCache(root)
    await cache.get('versions', async () => ['1.20.1'])
    const result = await cache.get(
      'versions',
      async () => {
        throw new Error('offline')
      },
      true
    )
    expect(result).toMatchObject({ data: ['1.20.1'], cached: true, stale: true })
    expect(result.error).toContain('offline')
  } finally {
    if (!path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'moko-cache-test-'))
      throw new Error('测试目录无效')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

it('OAuth 等待状态保留 HTTP 错误体，XMCL 显式要求的 HTTP 错误仍会抛出', async () => {
  const server = createServer((_req, res) => {
    res.statusCode = 400
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ error: 'authorization_pending' }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/token`
  try {
    const response = await requestFetch(url, { method: 'POST' })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'authorization_pending' })
    await expect(
      request(url, { dispatcher: getDispatcher(), throwOnError: true } as Parameters<typeof request>[1])
    ).rejects.toThrow()
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
