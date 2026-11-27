import { afterEach, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  randomBytes,
  verify
} from 'node:crypto'
import { ModMindNative, modmindJson } from '../src/main/modmindNative'
import { modmindDirectoryAuth } from '../src/directory/modmindAuth'
import type { DirectoryRequest } from '../src/shared/directoryProtocol'
import { modmindProfile } from '../src/shared/modmindIdentity'

const roots: string[] = [],
  clients: ModMindNative[] = []
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.shutdown()))
  for (const root of roots.splice(0)) {
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('moko-native-test-'))
      throw new Error('cleanup scope')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
})
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-native-test-'))
  roots.push(root)
  const encryption = randomBytes(32)
  const vault = {
    available: () => true,
    encrypt(value: string) {
      const iv = randomBytes(12),
        cipher = createCipheriv('aes-256-gcm', encryption, iv)
      const data = Buffer.concat([cipher.update(value), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), data])
    },
    decrypt(value: Buffer) {
      const decipher = createDecipheriv('aes-256-gcm', encryption, value.subarray(0, 12))
      decipher.setAuthTag(value.subarray(12, 28))
      return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString()
    }
  }
  let start: any,
    forceRefresh = false,
    failRefresh = false,
    revoke = false,
    rotate = 0
  const calls: { route: string; body: any; key: string | null; token: string | null }[] = []
  const tokens = () => ({
    accountId: 'user-42',
    username: '茉可玩家',
    deviceId: 'device-1',
    accessToken: 'mml_a_access' + rotate,
    refreshToken: 'mml_r_refresh' + rotate,
    accessExpiresAt: new Date(Date.now() + (forceRefresh ? -1000 : 900000)).toISOString(),
    refreshExpiresAt: new Date(Date.now() + 86400000).toISOString()
  })
  const fetcher: typeof fetch = async (input, init) => {
    const route = new URL(String(input)).pathname,
      headers = new Headers(init?.headers)
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ route, body, key: headers.get('idempotency-key'), token: headers.get('authorization') })
    expect(init?.redirect).toBe('error')
    expect(headers.has('cookie')).toBe(false)
    if (route.endsWith('/policy'))
      return Response.json({ success: true, data: { enabled: true, nativeLogin: { enabled: true } } })
    if (route.endsWith('/login/requests')) {
      start = body
      return Response.json({
        success: true,
        data: {
          flowId: 'flow-1',
          authorizationUri: 'https://ether-studio.top/login/authorize/flow-1',
          expiresAt: new Date(Date.now() + 600000).toISOString()
        }
      })
    }
    if (route.endsWith('/exchange')) {
      expect(createHash('sha256').update(body.codeVerifier).digest('base64url')).toBe(start.codeChallenge)
      const signatureInput = [
        'modmind-link-login-exchange-v1',
        'flow-1',
        createHash('sha256').update(body.code).digest('hex'),
        start.redirectUri,
        start.codeChallenge,
        headers.get('idempotency-key')
      ]
      const publicKey = createPublicKey({
        key: Buffer.from(start.publicKey, 'base64url'),
        format: 'der',
        type: 'spki'
      })
      expect(
        verify(
          'sha256',
          Buffer.from(JSON.stringify(signatureInput)),
          publicKey,
          Buffer.from(body.signature, 'base64url')
        )
      ).toBe(true)
      return Response.json({ success: true, data: { status: 'authorized', ...tokens() } })
    }
    if (route.endsWith('/tokens/refresh')) {
      const key = headers.get('idempotency-key')
      const token = headers.get('authorization')!.slice(7)
      const publicKey = createPublicKey({
        key: Buffer.from(start.publicKey, 'base64url'),
        format: 'der',
        type: 'spki'
      })
      expect(
        verify(
          'sha256',
          Buffer.from(
            JSON.stringify([
              'modmind-link-refresh-v1',
              'device-1',
              createHash('sha256').update(token).digest('hex'),
              key
            ])
          ),
          publicKey,
          Buffer.from(body.signature, 'base64url')
        )
      ).toBe(true)
      if (failRefresh) throw new Error('simulated lost response')
      rotate++
      forceRefresh = false
      return Response.json({ success: true, data: tokens() })
    }
    if (route.endsWith('/tokens/logout')) return Response.json({ success: true, data: {} })
    if (route === '/api/community/v1') {
      if (revoke)
        return Response.json(
          { success: false, code: 'DEVICE_REVOKED', message: '设备已撤销' },
          { status: 401 }
        )
      return Response.json({
        success: true,
        data: {
          user: {
            id: 'user-42',
            username: '官方昵称',
            avatarUrl: 'https://cdn.example.test/avatar.png',
            avatarFrameUrl: 'https://cdn.example.test/frame.png',
            helperExpiresAt: new Date(Date.now() + 60000).toISOString()
          },
          termsAccepted: true
        }
      })
    }
    throw new Error('unexpected route ' + route)
  }
  const client = new ModMindNative(root, vault, () => {}, fetcher)
  clients.push(client)
  await client.init()
  const callback = (state = start.state) =>
    start.redirectUri + '?' + new URLSearchParams({ code: 'one_time_code_123456', state, flow: 'flow-1' })
  return {
    root,
    vault,
    client,
    calls,
    fetcher,
    callback,
    getStart: () => start,
    refresh: () => {
      forceRefresh = true
    },
    fail: (value: boolean) => {
      failRefresh = value
    },
    revoke: () => {
      revoke = true
    }
  }
}

it('PKCE 与 P-256 签名走真实 loopback 回调，错误 state 拦截，公开摘要和磁盘记录不泄漏凭据', async () => {
  const f = await fixture()
  const [a, b] = await Promise.all([f.client.start(), f.client.start()])
  expect(a).toBe(b)
  expect(f.calls.filter((call) => call.route.endsWith('/login/requests'))).toHaveLength(1)
  expect(f.getStart().redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/link\/callback$/)
  expect((await fetch(f.callback('wrong-state'))).status).toBe(400)
  expect(f.calls.some((call) => call.route.endsWith('/exchange'))).toBe(false)
  expect((await fetch(f.callback())).status).toBe(200)
  expect(f.client.publicState).toMatchObject({ phase: 'connected', name: '茉可玩家', nativeLogin: true })
  const summary = JSON.stringify(f.client.publicState)
  expect(summary).not.toMatch(/mml_|privateKey|codeVerifier|one_time_code/)
  expect((await fs.readFile(path.join(f.root, 'modmind-native.sealed'))).toString()).not.toContain('mml_a_')
  await f.client.refresh()
  expect(f.client.publicState).toMatchObject({
    name: '官方昵称',
    avatarUrl: 'https://cdn.example.test/avatar.png',
    avatarFrameUrl: 'https://cdn.example.test/frame.png'
  })
})

it('刷新丢响应沿用幂等键和签名，重启后继续刷新；普通退出保留安装公钥', async () => {
  const f = await fixture()
  f.refresh()
  await f.client.start()
  const key = f.getStart().publicKey
  await f.client.exchange(f.callback())
  f.fail(true)
  await expect(f.client.community('')).rejects.toThrow('暂时连不上')
  const first = f.calls.filter((call) => call.route.endsWith('/tokens/refresh')).at(-1)!
  await f.client.shutdown()
  const restored = new ModMindNative(f.root, f.vault, () => {}, f.fetcher)
  clients.push(restored)
  await restored.init()
  f.fail(false)
  await restored.community('')
  const second = f.calls.filter((call) => call.route.endsWith('/tokens/refresh')).at(-1)!
  expect(second).toEqual(first)
  await restored.logout()
  await restored.start()
  expect(f.getStart().publicKey).toBe(key)
})

it('撤销立即清除授权，用户重新登录才轮换密钥；挂起的登录可重启恢复并取消', async () => {
  const f = await fixture()
  await f.client.start()
  const key = f.getStart().publicKey
  await f.client.shutdown()
  const restored = new ModMindNative(f.root, f.vault, () => {}, f.fetcher)
  clients.push(restored)
  await restored.init()
  expect(restored.publicState.phase).toBe('waiting')
  await restored.exchange(f.callback())
  f.revoke()
  await expect(restored.community('')).rejects.toThrow('撤销')
  expect(restored.publicState.phase).toBe('signedOut')
  await restored.start()
  expect(f.getStart().publicKey).not.toBe(key)
  await restored.cancel()
  expect(restored.publicState.phase).toBe('signedOut')
  await expect(restored.exchange(f.callback())).rejects.toThrow('已结束')
})

it('社区与 Link 错误格式都保留错误码和限流，响应按字节限长', async () => {
  await expect(
    modmindJson(
      Response.json({ success: false, code: 'TERMS_NOT_ACCEPTED', message: '请确认协议' }, { status: 403 })
    )
  ).rejects.toMatchObject({ code: 'TERMS_NOT_ACCEPTED' })
  await expect(
    modmindJson(
      Response.json(
        { success: false, error: { code: 'RATE_LIMITED', message: '稍后重试' } },
        { status: 429, headers: { 'Retry-After': '30' } }
      )
    )
  ).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterMs: 30000 })
  await expect(modmindJson(new Response('中'.repeat(10)), 20)).rejects.toThrow('大小限制')
})

it('目录维护端使用设备令牌查询社区身份，身份取自服务端；过期头像框从摘要移除', async () => {
  const f = await fixture()
  await f.client.start()
  await f.client.exchange(f.callback())
  const authenticate = modmindDirectoryAuth(f.fetcher)
  expect(
    await authenticate({
      modmindToken: f.client.directoryToken(),
      accountId: 'forged-user'
    } as DirectoryRequest)
  ).toBe('user-42')
  expect(f.calls.at(-1)?.route).toBe('/api/community/v1')
  expect(f.calls.at(-1)?.token).toMatch(/^Bearer mml_a_/)
  expect(
    modmindProfile({
      success: true,
      data: {
        user: {
          id: 'user-42',
          username: 'Author',
          avatarUrl: 'https://cdn.example/avatar.png',
          avatarFrameUrl: 'https://cdn.example/frame.png',
          helperExpiresAt: '2020-01-01T00:00:00Z'
        }
      }
    })
  ).toEqual({ accountId: 'user-42', name: 'Author', avatarUrl: 'https://cdn.example/avatar.png' })
})
