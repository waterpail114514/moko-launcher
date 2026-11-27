import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createZip } from '../src/main/archive'
import { parseInvitation } from '../src/main/friendRooms'
import { hashFile } from '../src/main/multiplayer'
import { parseRelease, parseServerCard, releaseKey, selectedReleaseFiles } from '../src/main/serverRelease'
import { LauncherService } from '../src/main/service'
import { matchesServerRuntime } from '../src/shared/multiplayerRuntime'

const roots: string[] = []
const releaseUrl = 'https://example.com/release.json'
const source = { provider: 'https', url: 'https://example.com/content' }
const file = (path: string, requires?: string[]) => ({ path, source, sha256: 'a'.repeat(64), requires })
const makeRelease = (extra: object = {}) => ({
  schemaVersion: 1,
  releaseId: '1.0.0',
  minecraft: '1.21.1',
  loader: 'fabric',
  loaderVersion: '0.17.0',
  ...extra
})

afterEach(async () => {
  const temp = await fs.realpath(os.tmpdir())
  for (const root of roots.splice(0)) {
    if (!root.startsWith(path.join(temp, 'moko-multiplayer-test-'))) throw new Error('清理范围错误')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

it('解析服务器卡片和邀请，保留 IPv6 端口、清单与共享节点', () => {
  const card = parseServerCard({
    schemaVersion: 1,
    id: 'sample',
    name: '样例服',
    address: '[::1]:25566',
    releaseUrl
  })
  expect(card.address).toBe('[::1]:25566')
  expect(() => parseServerCard({ ...card, address: 'https://example.com' })).toThrow('域名或 IP')
  const code = 'U/ABCD-1234-EFGH-5678',
    node = 'tcp://example.com:11010'
  expect(
    parseInvitation('mokolauncher://join-room?' + new URLSearchParams({ code, release: releaseUrl, node }))
  ).toEqual({ code, releaseUrl, node })
})

it('服务器卡片保留游戏与服务端版本，旧卡片兼容，按声明筛选客户端', () => {
  const legacy = { schemaVersion: 1, id: 'sample', name: '样例服', address: 'EXAMPLE.org:25566' }
  expect(parseServerCard(legacy)).toEqual({ ...legacy, address: 'example.org:25566' })
  const card = parseServerCard({
    ...legacy,
    minecraft: '1.21.1',
    compatibleVersions: ['1.21', '1.21'],
    loader: 'fabric',
    loaderVersion: '0.17.0',
    software: { name: 'Fabric', version: '0.17.0' },
    ownerAccountId: 'untrusted-owner',
    verified: true
  })
  expect(card).toMatchObject({
    minecraft: '1.21.1',
    compatibleVersions: ['1.21'],
    loaderVersion: '0.17.0',
    software: { name: 'Fabric', version: '0.17.0' }
  })
  expect(card).not.toHaveProperty('ownerAccountId')
  expect(card).not.toHaveProperty('verified')
  expect(matchesServerRuntime({ minecraft: '1.21', loader: 'fabric', loaderVersion: '0.17.0' }, card)).toBe(
    true
  )
  expect(matchesServerRuntime({ minecraft: '1.20.1', loader: 'fabric', loaderVersion: '0.17.0' }, card)).toBe(
    false
  )
  expect(matchesServerRuntime({ minecraft: '1.21.1', loader: 'forge', loaderVersion: '0.17.0' }, card)).toBe(
    false
  )
  expect(() => parseServerCard({ ...legacy, loader: 'anything' })).toThrow('加载器')
  expect(() => parseServerCard({ ...legacy, loaderVersion: '0.17.0' })).toThrow('加载器版本')
  expect(() => parseServerCard({ ...legacy, minecraft: '1.21/../1' })).toThrow('Minecraft 版本')
})

it('界面和 MCP 共用入服版本检查，匹配后才启动游戏', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moko-multiplayer-test-')))
  roots.push(root)
  const service = new LauncherService(root, {
    available: () => false,
    encrypt: () => Buffer.alloc(0),
    decrypt: () => ''
  })
  await service.store.init()
  const wrong = await service.instances.create('旧游戏', '1.20.1', 'vanilla')
  const right = await service.instances.create('正确游戏', '1.21.1', 'vanilla')
  const launch = vi.spyOn(service.game, 'launch').mockResolvedValue({ java: 'java', version: '1.21.1' })
  try {
    const server = await service.invoke('server.save', {
      card: {
        schemaVersion: 1,
        id: 'runtime-test',
        name: '版本服',
        address: '127.0.0.1:25565',
        minecraft: '1.21.1',
        loader: 'vanilla'
      }
    })
    await expect(service.invoke('multiplayer.play', { key: server.key, id: wrong.id })).rejects.toThrow(
      '版本和加载器'
    )
    expect(launch).not.toHaveBeenCalled()
    await service.invoke('multiplayer.play', { key: server.key, id: right.id })
    expect(launch).toHaveBeenCalledWith(right.id, false, '127.0.0.1:25565')
  } finally {
    await service.shutdown()
  }
})

it('必需内容与选中的可选模组会传递补齐依赖，其他文件保留可选', () => {
  const release = parseRelease(
    makeRelease({
      requiredMods: [file('mods/core.jar', ['mods/lib.jar'])],
      optionalMods: [file('mods/lib.jar', ['mods/api.jar']), file('mods/api.jar'), file('mods/addon.jar')],
      optionalFiles: [file('config/extra.toml')]
    })
  )
  expect(selectedReleaseFiles(release, []).map((entry) => entry.path)).toEqual([
    'mods/core.jar',
    'mods/lib.jar',
    'mods/api.jar'
  ])
  expect(selectedReleaseFiles(release, ['mods/addon.jar'])).toHaveLength(4)
  expect(() =>
    parseRelease(makeRelease({ requiredFiles: [file('config/extra.toml', ['mods/missing.jar'])] }))
  ).toThrow('依赖关系')
  expect(() => parseRelease(makeRelease({ requiredMods: [file('mods/../escape.jar')] }))).toThrow('文件路径')
  expect(() =>
    parseRelease(makeRelease({ requiredMods: [file('mods/a.jar')], optionalMods: [file('mods/A.jar')] }))
  ).toThrow('重复')
})

it('联机融合复用校验通过的本地文件，并保留个人内容与原实例存档', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moko-multiplayer-test-')))
  roots.push(root)
  const service = new LauncherService(root, {
    available: () => false,
    encrypt: () => Buffer.alloc(0),
    decrypt: () => ''
  })
  await service.store.init()
  const base = await service.instances.create('原实例', '1.21.1', 'fabric', '0.17.0')
  const runtime = await service.store.ensureGame(base.id)
  const mods = path.join(runtime, 'mods')
  await fs.mkdir(mods)
  for (const id of ['required', 'personal']) {
    const folder = path.join(root, id)
    await fs.mkdir(folder)
    await fs.writeFile(
      path.join(folder, 'fabric.mod.json'),
      JSON.stringify({ id, name: id, version: '1.0.0' })
    )
    await createZip(folder, path.join(mods, id + '.jar'))
  }
  await fs.mkdir(path.join(runtime, 'saves'))
  await fs.writeFile(path.join(runtime, 'saves', 'local.txt'), 'local world')
  const required = path.join(mods, 'required.jar')
  const release = parseRelease(
    makeRelease({ requiredMods: [{ ...file('mods/required.jar'), sha256: await hashFile(required) }] })
  )
  vi.spyOn(service.multiplayer, 'preview').mockResolvedValue(release)
  const download = vi
    .spyOn(service.multiplayer, 'download')
    .mockRejectedValue(new Error('不能重新下载相同文件'))
  vi.spyOn(service.game, 'install').mockResolvedValue(undefined)
  const launch = vi.spyOn(service.game, 'launch').mockResolvedValue({ java: 'java', version: '1.21.1' })
  try {
    const saved = await service.invoke('server.save', {
      card: {
        schemaVersion: 1,
        id: 'example',
        name: '测试服',
        address: '127.0.0.1:25565',
        releaseUrl
      }
    })
    const job = await service.invoke('multiplayer.play', {
      key: saved.key,
      releaseKey: releaseKey(release),
      releaseUrl,
      base: base.id
    })
    await vi.waitFor(() =>
      expect(service.store.state.jobs.find(({ id }) => id === job)?.status).toBe('success')
    )
    const [id, , address] = launch.mock.calls[0]
    expect(id).not.toBe(base.id)
    expect(address).toBe('127.0.0.1:25565')
    expect(download).not.toHaveBeenCalled()
    const result = service.store.game(id)
    expect(await fs.readdir(path.join(result, 'mods'))).toEqual(['personal.jar', 'required.jar'])
    await expect(fs.access(path.join(result, 'saves', 'local.txt'))).rejects.toThrow()
    expect(await fs.readFile(path.join(runtime, 'saves', 'local.txt'), 'utf8')).toBe('local world')
  } finally {
    await service.shutdown()
  }
})
