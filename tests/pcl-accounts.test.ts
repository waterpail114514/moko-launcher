import { afterEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { Accounts } from '../src/main/accounts'
import { Store } from '../src/main/storage'
import { decodePclSession, type PclSession } from '../src/main/pclAccounts'
import * as pclSource from '../src/main/pclAccounts'
import * as network from '../src/main/network'
import { skinDimensions } from '../src/main/accountSkins'
import { LauncherService } from '../src/main/service'
import { McpServer } from '../src/main/mcp'
import fixture from './fixtures/pcl-session.json'

const roots: string[] = [],
  uuid = '11111111111141118111111111111111',
  otherUuid = '22222222222242228222222222222222',
  key = randomBytes(32)
const vault = {
  available: () => true,
  encrypt(text: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, iv)
    return Buffer.concat([iv, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()])
  },
  decrypt(value: Buffer) {
    const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
    cipher.setAuthTag(value.subarray(-16))
    return Buffer.concat([cipher.update(value.subarray(12, -16)), cipher.final()]).toString()
  }
}
const session = (patch: Partial<PclSession> = {}): PclSession => ({
  uuid,
  name: 'MokoFixture',
  accessToken: 'synthetic-pcl-session-do-not-use',
  expiresAt: Date.now() + 3600000,
  ...patch
})
function official(profileId = uuid, items: unknown[] = [{ name: 'game_minecraft' }]) {
  return vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) => {
    expect(String(url)).toMatch(/^https:\/\/api\.minecraftservices\.com\//)
    return Response.json(
      String(url).endsWith('/profile') ? { id: profileId, name: 'MokoFixture' } : { items }
    )
  })
}
async function make(current: PclSession | undefined = session(), fetcher: typeof fetch = official()) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-pcl-'))
  roots.push(root)
  const store = new Store(root)
  await store.init()
  const readPcl = vi.fn(async (): Promise<PclSession | undefined> => current),
    accounts = new Accounts(store, vault, () => {}, { readPcl, fetch: fetcher })
  await accounts.init()
  return { root, store, accounts, readPcl, fetcher }
}
afterEach(async () => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) {
    if (!path.resolve(root).startsWith(path.join(os.tmpdir(), 'moko-pcl-')))
      throw new Error('Invalid cleanup')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

describe('PCL 存储格式', () => {
  it('解码由 Windows .NET DES 独立生成的固定假账号向量', () => {
    expect(decodePclSession(fixture)).toEqual({
      uuid,
      name: 'MokoFixture',
      accessToken: 'fixture-pcl-session-do-not-use',
      expiresAt: 4102444800000
    })
    expect(decodePclSession({})).toBeUndefined()
  })
  it('硬件身份不匹配、损坏密文均返回清楚错误，消息不含输入数据', () => {
    for (const broken of [
      { ...fixture, LastConfig: 'another-device' },
      { ...fixture, Identify: '' },
      { ...fixture, CacheMsV2Access: 'PRIVATE-CIPHERTEXT-MUST-NOT-LEAK' }
    ]) {
      expect(() => decodePclSession(broken)).toThrow('读取 PCL 登录信息失败')
      try {
        decodePclSession(broken)
      } catch (e) {
        expect(String(e)).not.toContain('PRIVATE-CIPHERTEXT')
        expect(String(e)).not.toContain(fixture.CacheMsV2Access)
      }
    }
  })
})

describe('PCL 接入与后续同步', () => {
  it('预览仅返回摘要，不访问网络或写入凭据；取消预览无需修改账号', async () => {
    const { accounts, fetcher, root, store } = await make()
    expect(await accounts.inspectPcl()).toMatchObject({ uuid, name: 'MokoFixture', expired: false })
    expect(JSON.stringify(await accounts.inspectPcl())).not.toContain('synthetic-pcl-session')
    expect(fetcher).not.toHaveBeenCalled()
    accounts.cancelPclSync()
    expect(store.state.accounts).toEqual([])
    await expect(fs.stat(path.join(root, 'accounts.enc.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('档案与权限验证后加密保存，重复同步按 UUID 合并，重启后仍可使用', async () => {
    const { accounts, fetcher, root, store } = await make()
    const first = await accounts.syncPcl(uuid),
      second = await accounts.syncPcl(uuid)
    expect(second.id).toBe(first.id)
    expect(store.state.accounts).toHaveLength(1)
    expect(store.state.selectedAccount).toBe(first.id)
    expect(first).toMatchObject({ kind: 'microsoft', source: 'pcl', uuid })
    const encrypted = await fs.readFile(path.join(root, 'accounts.enc.json'), 'utf8'),
      state = await fs.readFile(path.join(root, 'state.json'), 'utf8')
    expect(encrypted).not.toContain('synthetic-pcl-session')
    expect(state).not.toContain('synthetic-pcl-session')
    expect(state).not.toMatch(/accessToken|refreshToken/)
    expect(fetcher).toHaveBeenCalledTimes(4)
    const restored = new Accounts(store, vault, () => {}, { readPcl: async () => undefined, fetch: fetcher })
    await restored.init()
    expect((await restored.forLaunch()).accessToken).toBe('synthetic-pcl-session-do-not-use')
    expect(fetcher).toHaveBeenCalledTimes(4)
  })
  it('预览之后 PCL 切换了账号时停止导入，保留已有账号', async () => {
    const { accounts, readPcl, store, fetcher } = await make()
    await accounts.inspectPcl()
    readPcl.mockResolvedValue(session({ uuid: otherUuid }))
    await expect(accounts.syncPcl(uuid)).rejects.toThrow('当前账号已切换')
    expect(store.state.accounts).toHaveLength(0)
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('启动前自动读取原账号的新会话，验证后保存，其他已选择账号保持原样', async () => {
    const { accounts, readPcl, store, fetcher } = await make(),
      account = await accounts.syncPcl(uuid)
    const fresh = session({ accessToken: 'refreshed-synthetic-session', expiresAt: Date.now() + 7200000 })
    readPcl.mockResolvedValue(fresh)
    expect((await accounts.forLaunch()).accessToken).toBe(fresh.accessToken)
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(store.state.accounts[0].id).toBe(account.id)
    expect(store.state.accounts[0].expiresAt).toBe(fresh.expiresAt)
    expect(JSON.stringify(vi.mocked(fetcher).mock.calls.map(([url]) => String(url)))).not.toContain(
      'microsoftonline'
    )
  })
  it('PCL 使用其他账号或读取失败时，有效的已验证会话仍保持原身份', async () => {
    const { accounts, readPcl, fetcher } = await make()
    await accounts.syncPcl(uuid)
    readPcl.mockResolvedValue(session({ uuid: otherUuid, accessToken: 'another-users-session' }))
    expect((await accounts.forLaunch()).account.uuid).toBe(uuid)
    expect((await accounts.forLaunch()).accessToken).toBe('synthetic-pcl-session-do-not-use')
    readPcl.mockRejectedValue(new Error('source unavailable'))
    expect((await accounts.forLaunch()).account.uuid).toBe(uuid)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('过期后提示去原 PCL 登录，保持正版身份并避免调用 Moko 微软刷新', async () => {
    const { accounts, readPcl, store, fetcher } = await make()
    await accounts.syncPcl(uuid)
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 7200000)
    readPcl.mockResolvedValue(session({ uuid: otherUuid }))
    await expect(accounts.forLaunch()).rejects.toThrow('PCL 当前使用其他账号')
    expect(store.state.accounts[0].kind).toBe('microsoft')
    expect(fetcher).toHaveBeenCalledTimes(2)
    readPcl.mockResolvedValue(undefined)
    await expect(accounts.forLaunch()).rejects.toThrow('登录已过期')
  })
  it('已过期的 PCL 记录可预览，验证前停止同步', async () => {
    const { accounts, fetcher, store } = await make(session({ expiresAt: Date.now() - 1000 }))
    expect((await accounts.inspectPcl()).expired).toBe(true)
    await expect(accounts.syncPcl(uuid)).rejects.toThrow('登录已过期')
    expect(store.state.accounts).toHaveLength(0)
    expect(fetcher).not.toHaveBeenCalled()
  })
  it.each([401, 403, 429])('官方返回 HTTP %i 时保留原账号和加密文件', async (status) => {
    const handler = official(),
      { accounts, root, store } = await make(session(), handler)
    const account = await accounts.syncPcl(uuid),
      before = await fs.readFile(path.join(root, 'accounts.enc.json'))
    handler.mockResolvedValue(new Response('sensitive service body', { status }))
    await expect(accounts.syncPcl(uuid)).rejects.toThrow(status === 429 ? 'HTTP 429' : '登录已失效')
    expect(store.state.accounts[0].id).toBe(account.id)
    expect(await fs.readFile(path.join(root, 'accounts.enc.json'))).toEqual(before)
  })
  it('档案 UUID 不匹配或缺少游玩权限时不导入', async () => {
    const mismatch = await make(session(), official(otherUuid))
    await expect(mismatch.accounts.syncPcl(uuid)).rejects.toThrow('档案不一致')
    expect(mismatch.store.state.accounts).toHaveLength(0)
    const unowned = await make(session(), official(uuid, []))
    await expect(unowned.accounts.syncPcl(uuid)).rejects.toThrow('游玩权限')
    expect(unowned.store.state.accounts).toHaveLength(0)
  })
  it('断网错误不携带请求中的会话，重试成功', async () => {
    const handler = official(),
      { accounts, store } = await make(session(), handler)
    handler.mockRejectedValueOnce(new Error('synthetic-pcl-session-do-not-use in request'))
    await expect(accounts.syncPcl(uuid)).rejects.toThrow('连接 Minecraft 账号服务失败')
    expect(store.state.accounts).toHaveLength(0)
    expect((await accounts.syncPcl(uuid)).uuid).toBe(uuid)
  })
  it('加密服务不可用时停止读取；保存失败后内存与账号摘要保持原样', async () => {
    const { store, readPcl, fetcher, root } = await make(),
      unavailable = new Accounts(store, { ...vault, available: () => false }, () => {}, {
        readPcl,
        fetch: fetcher
      })
    await expect(unavailable.syncPcl(uuid)).rejects.toThrow('加密')
    expect(readPcl).not.toHaveBeenCalled()
    const failure = new Accounts(
      store,
      {
        ...vault,
        encrypt: () => {
          throw new Error('vault failed')
        }
      },
      () => {},
      { readPcl, fetch: fetcher }
    )
    await expect(failure.syncPcl(uuid)).rejects.toThrow('vault failed')
    expect(store.state.accounts).toHaveLength(0)
    await expect(fs.stat(path.join(root, 'accounts.enc.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('取消正在进行的官方验证，不保存账号，之后可以再次同步', async () => {
    let entered!: () => void
    const waiting = new Promise<void>((resolve) => {
        entered = resolve
      }),
      handler = official()
    handler.mockImplementationOnce(async (_url, init) => {
      entered()
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    })
    const { accounts, store } = await make(session(), handler),
      pending = accounts.syncPcl(uuid)
    await waiting
    await expect(accounts.syncPcl(uuid)).rejects.toThrow('正在同步')
    accounts.cancelPclSync()
    await expect(pending).rejects.toThrow('已取消')
    expect(store.state.accounts).toHaveLength(0)
    expect((await accounts.syncPcl(uuid)).uuid).toBe(uuid)
  })
  it('移除接入账号后，加密文件和状态同时移除，原 PCL 记录保持原样', async () => {
    const current = session(),
      { accounts, store, root, readPcl } = await make(current),
      account = await accounts.syncPcl(uuid)
    await accounts.remove(account.id)
    expect(store.state.accounts).toHaveLength(0)
    const saved = vault.decrypt(
      Buffer.from(JSON.parse(await fs.readFile(path.join(root, 'accounts.enc.json'), 'utf8')).data, 'base64')
    )
    expect(saved).not.toContain(current.accessToken)
    expect(await readPcl()).toEqual(current)
  })
})

it('真实 MCP 调用复用 PCL 服务，返回摘要和结果均不含凭据', async () => {
  const { root } = await make(),
    current = session(),
    fetcher = official()
  vi.spyOn(pclSource, 'readPclSession').mockResolvedValue(current)
  vi.spyOn(network, 'requestFetch').mockImplementation(fetcher)
  const service = new LauncherService(root, vault),
    mcp = new McpServer(service)
  await service.store.init()
  await service.accounts.init()
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = (probe.address() as import('node:net').AddressInfo).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  await mcp.start(port)
  try {
    const token = await fs.readFile(path.join(root, 'mcp-token'), 'utf8'),
      call = async (method: string, params?: unknown) => {
        const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
        })
        return await response.json()
      }
    expect(
      (await call('tools/list')).result.tools.find((t: any) => t.name === 'moko_account_pcl_inspect')
        .annotations.readOnlyHint
    ).toBe(true)
    const preview = await call('tools/call', { name: 'moko_account_pcl_inspect', arguments: {} }),
      synced = await call('tools/call', { name: 'moko_account_pcl_sync', arguments: { uuid } }),
      snapshot = await call('tools/call', { name: 'moko_state', arguments: {} })
    expect(synced.result.structuredContent.result.source).toBe('pcl')
    expect(snapshot.result.structuredContent.result.accounts).toHaveLength(1)
    expect(JSON.stringify([preview, synced, snapshot])).not.toContain(current.accessToken)
    expect(fetcher).toHaveBeenCalledTimes(2)
  } finally {
    await mcp.close()
  }
})

it('PCL 同步同时保存账号和匹配的本地皮肤，缓存损坏时使用官方材质', async () => {
  const { root } = await make(),
    cache = path.join(root, 'pcl', 'Cache', 'Skin'),
    file = path.join(cache, '3665861994192165114.png'),
    skin = { url: 'https://textures.minecraft.net/texture/' + 'a'.repeat(64), model: 'slim' as const },
    bytes = await fs.readFile('tests/fixtures/offline-skin-64.png'),
    active = { state: 'ACTIVE', url: skin.url, variant: 'SLIM' }
  await fs.mkdir(cache, { recursive: true })
  await fs.writeFile(file, bytes)
  vi.spyOn(pclSource, 'readPclSession').mockResolvedValue(
    session({ skin, skinCacheRoot: path.join(root, 'pcl') })
  )
  const download = vi.fn(async () => new Response(new Uint8Array(bytes)))
  vi.spyOn(network, 'requestFetch').mockImplementation(async (url, init) => {
    if (String(url).endsWith('/minecraft/profile'))
      return Response.json({ id: uuid, name: 'MokoFixture', skins: [active] })
    if (String(url) === skin.url) return download()
    return official()(url, init)
  })
  const service = new LauncherService(root, vault, undefined, undefined, undefined, {
    agentPath: 'unused',
    codec: (data) => {
      skinDimensions(data)
      return data
    }
  })
  await service.store.init()
  await service.accounts.init()
  const preview = await service.accounts.inspectPcl()
  expect(preview.skinPreview).toEqual('data:image/png;base64,' + bytes.toString('base64'))
  expect(service.store.state.accounts).toHaveLength(0)
  const account = await service.accounts.syncPcl(uuid)
  expect(account.skin).toMatchObject({ model: 'slim', source: 'official' })
  expect(service.store.state.accounts[0].skin).toEqual(account.skin)
  expect(download).not.toHaveBeenCalled()
  await fs.writeFile(file, Buffer.alloc(40))
  const refreshed = await service.accounts.syncPcl(uuid)
  expect(download).toHaveBeenCalledTimes(1)
  expect(refreshed.skin).toEqual(account.skin)
  expect(await service.skins.read(account.id, refreshed.skin!.file)).toEqual(bytes)
})
