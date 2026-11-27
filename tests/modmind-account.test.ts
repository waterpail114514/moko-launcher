import { afterEach, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { ModMindAccounts } from '../src/main/modmindAccount'
import { modmindDirectoryAuth } from '../src/directory/modmindAuth'
import { readModMindLocalSession } from '../src/main/modmindLocalSession'
import type { DirectoryRequest } from '../src/shared/directoryProtocol'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (!path.basename(root).startsWith('moko-account-test-')) throw new Error('cleanup scope')
    await fs.rm(root, { recursive: true, force: true })
  }
})
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-account-test-'))
  roots.push(root)
  const key = randomBytes(32)
  const vault = {
    available: () => true,
    encrypt: (text: string) => {
      const iv = randomBytes(12),
        c = createCipheriv('aes-256-gcm', key, iv),
        data = Buffer.concat([c.update(text), c.final()])
      return Buffer.concat([iv, c.getAuthTag(), data])
    },
    decrypt: (b: Buffer) => {
      const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
      d.setAuthTag(b.subarray(12, 28))
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString()
    }
  }
  let status = 200,
    identity = '42',
    pause: Promise<void> | undefined
  const calls: string[] = []
  const fetcher: typeof fetch = async (url, input) => {
    calls.push(String(url))
    expect(new Headers(input?.headers).get('cookie')).toBe('session=private-cookie')
    expect(input?.redirect).toBe('error')
    if (pause) await pause
    return status === 200
      ? Response.json({ success: true, data: { user: { id: identity, username: '茉可玩家' } } })
      : new Response(null, { status })
  }
  const account = new ModMindAccounts(root, vault, () => {}, { fetch: fetcher })
  return {
    root,
    vault,
    account,
    fetcher,
    calls,
    setStatus: (value: number) => {
      status = value
    },
    setIdentity: (value: string) => {
      identity = value
    },
    pause: (value: Promise<void>) => {
      pause = value
    }
  }
}

it('使用官网会话登录、系统封装保存，状态不返回会话或密码，重启可恢复', async () => {
  const f = await fixture()
  await f.account.init()
  expect(f.account.state.phase).toBe('signedOut')
  f.account.login()
  expect(f.account.state.phase).toBe('waiting')
  expect(await f.account.completeLogin('session=private-cookie')).toBe(true)
  expect(f.calls).toEqual(['https://ether-studio.top/api/auth/me'])
  expect(f.account.state).toEqual({ phase: 'connected', accountId: '42', name: '茉可玩家' })
  expect(
    (await fs.readFile(path.join(f.root, 'modmind-account.sealed'))).includes(Buffer.from('private-cookie'))
  ).toBe(false)
  const restored = new ModMindAccounts(f.root, f.vault, () => {}, { fetch: f.fetcher })
  await restored.init()
  expect(restored.state).toEqual(f.account.state)
  expect((await restored.requireIdentity()).accountId).toBe('42')
  await restored.logout()
  expect(restored.state.phase).toBe('signedOut')
  await expect(fs.stat(path.join(f.root, 'modmind-account.sealed'))).rejects.toMatchObject({ code: 'ENOENT' })
})
it('取消登录后，延迟返回的官网登录响应不会重新写入账号', async () => {
  const f = await fixture()
  let release!: () => void
  f.pause(
    new Promise((r) => {
      release = r
    })
  )
  f.account.login()
  const pending = f.account.completeLogin('session=private-cookie')
  f.account.cancelLogin()
  release()
  expect(await pending).toBe(false)
  expect(f.account.state.phase).toBe('signedOut')
})
it('断网保留账号并提示，过期会话清除登录，身份变化禁止发布', async () => {
  const f = await fixture()
  f.account.login()
  await f.account.completeLogin('session=private-cookie')
  f.setStatus(503)
  await f.account.refresh()
  expect(f.account.state.phase).toBe('connected')
  expect(f.account.state.error).toBeTruthy()
  await expect(f.account.requireIdentity()).rejects.toThrow('ModMind')
  f.setStatus(200)
  f.setIdentity('other')
  await expect(f.account.requireIdentity()).rejects.toThrow('身份已变化')
  f.setStatus(401)
  await f.account.refresh()
  expect(f.account.state.phase).toBe('signedOut')
})
it('目录端从官网登录会话取得真实账号，不信请求自填的账号编号', async () => {
  const auth = modmindDirectoryAuth(async (url, input) => {
    expect(String(url)).toBe('https://ether-studio.top/api/auth/me')
    expect(new Headers(input?.headers).get('cookie')).toBe('session=private-cookie')
    return Response.json({ success: true, data: { id: 42, username: 'owner' } })
  })
  const request = { sessionCookie: 'session=private-cookie', accountId: 'victim' } as DirectoryRequest
  expect(await auth(request)).toBe('42')
  const denied = modmindDirectoryAuth(async () =>
    Response.json({ success: true, data: { username: 'name-only' } })
  )
  await expect(denied(request)).rejects.toThrow('资料格式')
})

it('只读解开 ModMind Windows v10 记录，拒绝损坏与第三方提供商凭据', async () => {
  const f = await fixture(),
    key = randomBytes(32),
    iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([
    Buffer.from('v10'),
    iv,
    cipher.update('modmind-private-key'),
    cipher.final(),
    cipher.getAuthTag()
  ])
  const profile = path.join(f.root, 'modmind')
  await fs.mkdir(profile)
  const source = {
    version: 1,
    siteUrl: 'https://ether-studio.top',
    encryptedApiKey: encrypted.toString('base64')
  }
  const file = path.join(profile, 'device-credentials.json')
  await fs.writeFile(file, JSON.stringify(source))
  await fs.writeFile(
    path.join(profile, 'Local State'),
    JSON.stringify({ os_crypt: { encrypted_key: Buffer.from('DPAPIwrapped-key').toString('base64') } })
  )
  const vault = {
    ...f.vault,
    decrypt: () => {
      throw new Error('different app key')
    }
  }
  const unprotect = async (bytes: Buffer) => {
    expect(bytes.toString()).toBe('wrapped-key')
    return Buffer.from(key)
  }
  expect(await readModMindLocalSession(profile, vault, unprotect, 'win32')).toEqual({
    token: 'modmind-private-key'
  })
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual(source)
  expect(await readModMindLocalSession(profile, vault, async () => randomBytes(32), 'win32')).toBeUndefined()
  await fs.writeFile(file, JSON.stringify({ ...source, provider: 'custom' }))
  expect(await readModMindLocalSession(profile, vault, unprotect, 'win32')).toBeUndefined()
  await fs.writeFile(file, JSON.stringify({ ...source, siteUrl: 'https://other.example' }))
  expect(await readModMindLocalSession(profile, vault, unprotect, 'win32')).toBeUndefined()
})

it('本机 ModMind 身份经官网验证后自动接入，退出后保持退出，明确登录可再次接入', async () => {
  const f = await fixture()
  let token = 'local-device-token',
    reads = 0
  const options = {
    localSession: async () => {
      reads++
      return { token }
    },
    fetch: (async (_url, input) => {
      expect(new Headers(input?.headers).get('authorization')).toBe('Bearer ' + token)
      expect(new Headers(input?.headers).has('cookie')).toBe(false)
      return Response.json({ success: true, data: { id: 42, username: 'verified-name' } })
    }) as typeof fetch
  }
  const account = new ModMindAccounts(f.root, f.vault, () => {}, options)
  await account.init()
  expect(await account.tryLocalLogin()).toBe(true)
  expect(account.state).toEqual({ phase: 'connected', accountId: '42', name: 'verified-name' })
  const stored = f.vault.decrypt(await fs.readFile(path.join(f.root, 'modmind-account.sealed')))
  expect(JSON.parse(stored)).toEqual({
    schemaVersion: 3,
    source: 'modmind',
    accountId: '42',
    name: 'verified-name'
  })
  expect(stored).not.toContain(token)
  token = 'new-key-from-modmind'
  await account.requireIdentity()
  expect(account.directoryCredential()).toMatchObject({
    sessionCookie: '',
    modmindToken: token,
    accountId: '42'
  })
  expect(JSON.stringify(account.state)).not.toContain(token)
  await account.logout()
  const before = reads
  const restored = new ModMindAccounts(f.root, f.vault, () => {}, options)
  await restored.init()
  expect(await restored.tryLocalLogin()).toBe(false)
  expect(reads).toBe(before)
  expect(await restored.tryLocalLogin(true)).toBe(true)
})

it('官网暂未互认本机凭据时静默回退网页登录，客户端自填身份不起作用', async () => {
  const f = await fixture()
  const account = new ModMindAccounts(f.root, f.vault, () => {}, {
    localSession: async () => ({ token: 'not-a-website-session' }),
    fetch: (async (_url, input) =>
      new Headers(input?.headers).has('authorization')
        ? new Response(null, { status: 401 })
        : Response.json({ success: true, data: { id: '42', username: 'website-user' } })) as typeof fetch
  })
  await account.init()
  expect(await account.tryLocalLogin()).toBe(false)
  expect(account.state.phase).toBe('signedOut')
  account.login()
  expect(await account.completeLogin('session=website-cookie')).toBe(true)
  const worker = modmindDirectoryAuth(async (_url, input) => {
    expect(new Headers(input?.headers).get('authorization')).toBe('Bearer local-device-token')
    return Response.json({ success: true, data: { id: 42, username: 'verified' } })
  })
  expect(
    await worker({
      modmindToken: 'local-device-token',
      sessionCookie: '',
      accountId: 'victim'
    } as DirectoryRequest)
  ).toBe('42')
})

it('退出时取消后台自动接入，延迟响应不覆盖当前账号', async () => {
  const f = await fixture()
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const account = new ModMindAccounts(f.root, f.vault, () => {}, {
    localSession: async () => ({ token: 'local-token' }),
    fetch: (async () => {
      await wait
      return Response.json({ success: true, data: { id: 42, username: 'local' } })
    }) as typeof fetch
  })
  await account.init()
  const pending = account.tryLocalLogin()
  await account.logout()
  release()
  expect(await pending).toBe(false)
  expect(account.state.phase).toBe('signedOut')
})
