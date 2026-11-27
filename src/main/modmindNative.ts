// SPDX-License-Identifier: AGPL-3.0-only
// Native login protocol and signing adapted from ModMind 2.0.0-preview.2 linkApi.ts (2026-11-15).
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Vault } from './accounts'
import { requestFetch } from './network'
import { modmindProfile } from '../shared/modmindIdentity'
import type { ModMindAccount } from '../shared/types'

export const modmindOrigin = 'https://ether-studio.top'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const revoked = (code: string) =>
  ['DEVICE_REVOKED', 'DEVICE_EXPIRED', 'ACCOUNT_DISABLED', 'USER_DISABLED'].includes(code)
const expired = (code: string) =>
  ['HTTP_401', 'TOKEN_INVALID', 'TOKEN_EXPIRED', 'ACCESS_TOKEN_EXPIRED', 'INVALID_ACCESS_TOKEN'].includes(
    code
  )
interface Tokens {
  accountId: string
  deviceId: string
  username: string
  accessToken: string
  refreshToken: string
  accessExpiresAt: string
  refreshExpiresAt: string
  avatarUrl?: string | null
  avatarFrameUrl?: string | null
  helperExpiresAt?: string | null
}
interface Pending {
  redirectUri: string
  state: string
  verifier: string
  challenge: string
  key: string
  flowId?: string
  authorizationUri?: string
  expiresAt?: string
  code?: string
  exchange?: { key: string; signature: string }
}
interface Secrets {
  privateKey: string
  publicKey: string
  tokens?: Tokens
  pending?: Pending
  refresh?: { key: string; signature: string }
  revoked?: boolean
}
export class ModMindApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
    readonly retryAfterMs = 0
  ) {
    super(message)
  }
}
export async function modmindJson(response: Response, max = 2 * 1024 ** 2): Promise<any> {
  const reader = response.body?.getReader()
  if (!reader) throw new ModMindApiError('INVALID_RESPONSE', 'ModMind 返回了空响应')
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      if ((length += next.value.byteLength) > max)
        throw new ModMindApiError('INVALID_RESPONSE', 'ModMind 响应超过大小限制')
      chunks.push(next.value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  let value: any
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ModMindApiError('INVALID_RESPONSE', 'ModMind 响应格式无效')
  }
  if (response.ok && value?.success === true) return value.data
  const code = value?.error?.code ?? value?.code ?? 'HTTP_' + response.status
  const message = value?.error?.message ?? value?.message
  const after = response.headers.get('retry-after')
  const retryAfterMs = after
    ? /^\d+$/.test(after)
      ? Number(after) * 1000
      : Math.max(0, Date.parse(after) - Date.now())
    : 0
  throw new ModMindApiError(
    String(code),
    typeof message === 'string'
      ? message.replace(/https?:\/\/\S+/g, '[链接]').slice(0, 300)
      : `ModMind 请求失败（${response.status}）`,
    response.status,
    retryAfterMs
  )
}

/** Credentials, PKCE and the loopback callback remain in the main process. */
export class ModMindNative {
  private secrets?: Secrets
  private server?: Server
  private timer?: NodeJS.Timeout
  private lane: Promise<unknown> = Promise.resolve()
  private starting?: Promise<string>
  private epoch = 0
  private readonly file: string
  private session = new AbortController()
  private coolUntil = 0
  private error?: string
  readonly origin: string
  constructor(
    root: string,
    private vault: Vault,
    private changed: () => void,
    private fetcher: typeof fetch = requestFetch,
    site = modmindOrigin
  ) {
    const url = new URL(site)
    if (
      url.origin !== site ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))
    )
      throw new Error('ModMind 站点无效')
    this.origin = url.origin
    this.file = path.join(root, 'modmind-native.sealed')
  }
  get connected() {
    return !!this.secrets?.tokens
  }
  get active() {
    return !!(this.secrets?.tokens || this.secrets?.pending)
  }
  get signal() {
    return this.session.signal
  }
  get publicState(): ModMindAccount {
    const tokens = this.secrets?.tokens
    if (tokens)
      return {
        phase: 'connected',
        ...modmindProfile({ success: true, data: tokens }),
        deviceId: tokens.deviceId,
        nativeLogin: true,
        ...(this.error ? { error: this.error } : {})
      }
    if (this.secrets?.pending)
      return {
        phase: 'waiting',
        expiresAt: this.secrets.pending.expiresAt,
        nativeLogin: true,
        ...(this.error ? { error: this.error } : {})
      }
    return { phase: 'signedOut', ...(this.error ? { error: this.error } : {}) }
  }
  directoryToken() {
    if (!this.secrets?.tokens) throw new Error('请先登录 ModMind')
    return this.secrets.tokens.accessToken
  }
  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const pending = this.lane.then(action)
    this.lane = pending.catch(() => {})
    return pending
  }
  private async save(value: Secrets) {
    if (!this.vault.available()) throw new Error('系统凭据加密服务不可用')
    await fs.mkdir(path.dirname(this.file), { recursive: true })
    const temporary = this.file + '.' + randomUUID() + '.tmp'
    try {
      await fs.writeFile(temporary, this.vault.encrypt(JSON.stringify(value)), {
        mode: 0o600,
        flag: 'wx',
        flush: true
      })
      await fs.rename(temporary, this.file)
      this.secrets = value
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {})
    }
  }
  async init() {
    try {
      const bytes = await fs.readFile(this.file)
      if (!this.vault.available()) throw new Error('系统凭据加密服务不可用')
      const value = JSON.parse(this.vault.decrypt(bytes)) as Secrets
      if (!value.privateKey || !value.publicKey) throw new Error('登录记录缺少安装密钥')
      this.secrets = value
      if (value.tokens) this.checkTokens(value.tokens)
      if (value.pending?.expiresAt && Date.parse(value.pending.expiresAt) > Date.now()) {
        try {
          await this.listen(Number(new URL(value.pending.redirectUri).port))
        } catch {
          await this.save({ ...value, pending: undefined })
        }
      } else if (value.pending) await this.save({ ...value, pending: undefined })
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.secrets = undefined
        this.error = 'ModMind 登录记录读取失败，请重新登录'
      }
    }
  }
  private signing(input: unknown[]) {
    if (!this.secrets) throw new Error('安装密钥尚未准备好')
    return sign('sha256', Buffer.from(JSON.stringify(input)), this.secrets.privateKey).toString('base64url')
  }
  private async wire(route: string, body?: object, key?: string, token?: string, signal?: AbortSignal) {
    if (Date.now() < this.coolUntil)
      throw new ModMindApiError(
        'RATE_LIMITED',
        'ModMind 请求较频繁，请稍后重试',
        429,
        this.coolUntil - Date.now()
      )
    const encoded = body ? JSON.stringify(body) : undefined
    if (encoded && Buffer.byteLength(encoded) > 8192) throw new Error('登录请求过大')
    try {
      return await modmindJson(
        await this.fetcher(this.origin + '/api/link/v1' + route, {
          method: body ? 'POST' : 'GET',
          headers: {
            Accept: 'application/json',
            ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': key! } : {}),
            ...(token ? { Authorization: 'Bearer ' + token } : {})
          },
          body: encoded,
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.any([
            AbortSignal.timeout(15000),
            this.session.signal,
            ...(signal ? [signal] : [])
          ])
        }),
        512 * 1024
      )
    } catch (cause) {
      if (cause instanceof ModMindApiError && cause.status === 429)
        this.coolUntil = Date.now() + (cause.retryAfterMs || 60_000)
      if (cause instanceof ModMindApiError || this.session.signal.aborted || signal?.aborted) throw cause
      throw new ModMindApiError('NETWORK', '暂时连不上 ModMind，请检查网络后重试')
    }
  }
  private async listen(port = 0): Promise<number> {
    if (this.server?.listening) return Number((this.server.address() as { port: number }).port)
    const server = createServer((request, response) => {
      response.setHeader('Cache-Control', 'no-store')
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
      )
      const pending = this.secrets?.pending
      if (
        request.method !== 'GET' ||
        !pending ||
        request.headers.host !== new URL(pending.redirectUri).host ||
        !request.url?.startsWith('/link/callback?') ||
        request.url.length > 4096
      ) {
        response.writeHead(400).end('登录回调无效，请返回 Moko 重试。')
        return
      }
      void this.exchange(pending.redirectUri.split('/link/')[0] + request.url)
        .then(() => {
          response.end(
            '<!doctype html><title>Moko Launcher</title><style>body{font:16px system-ui;background:#f6f7f9;color:#26323d;display:grid;place-content:center;min-height:90vh}main{background:white;padding:40px;border-radius:20px}h1{font-size:24px;color:#008b82}</style><main><h1>已登录 Moko Launcher</h1><p>可以关闭这个页面，回到启动器继续。</p></main>'
          )
          this.stopListener()
        })
        .catch((cause) => {
          response.writeHead(400).end('登录暂未完成，请回到 Moko 查看提示并重试。')
          this.error = cause instanceof ModMindApiError ? cause.message : '登录暂未完成，请重试'
          this.changed()
        })
    })
    server.maxHeadersCount = 20
    server.requestTimeout = 20000
    server.headersTimeout = 10000
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject)
        resolve()
      })
    })
    this.server = server
    this.timer = setTimeout(() => void this.cancel(), 10 * 60_000)
    this.timer.unref()
    return (server.address() as { port: number }).port
  }
  async start(): Promise<string> {
    if (this.starting) return this.starting
    const epoch = this.epoch
    this.starting = this.serialize(async () => {
      this.error = undefined
      if (this.connected) throw new Error('ModMind 已登录')
      if (!this.secrets || this.secrets.revoked) {
        if (!this.vault.available()) throw new Error('系统凭据加密服务不可用')
        const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
        await this.save({
          privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
          publicKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
        })
      }
      const policy = await this.wire('/policy')
      if (epoch !== this.epoch) throw new Error('登录已取消')
      if (!policy.enabled || !policy.nativeLogin?.enabled)
        throw new Error('ModMind 暂未开放客户端登录，请稍后重试')
      const port = await this.listen()
      let pending = this.secrets!.pending
      if (!pending || (pending.expiresAt && Date.parse(pending.expiresAt) <= Date.now())) {
        const verifier = randomBytes(32).toString('base64url')
        pending = {
          redirectUri: `http://127.0.0.1:${port}/link/callback`,
          state: randomBytes(32).toString('base64url'),
          verifier,
          challenge: createHash('sha256').update(verifier, 'ascii').digest('base64url'),
          key: randomUUID()
        }
        await this.save({ ...this.secrets!, pending })
      }
      if (!pending.authorizationUri) {
        const result = await this.wire(
          '/login/requests',
          {
            name: 'Moko Launcher',
            platform: 'desktop',
            publicKey: this.secrets!.publicKey,
            redirectUri: pending.redirectUri,
            state: pending.state,
            codeChallenge: pending.challenge,
            codeChallengeMethod: 'S256'
          },
          pending.key
        )
        const url = new URL(result.authorizationUri)
        if (
          url.origin !== this.origin ||
          url.username ||
          url.password ||
          !/^[a-zA-Z0-9_-]{1,128}$/.test(result.flowId) ||
          !Number.isFinite(Date.parse(result.expiresAt))
        )
          throw new Error('ModMind 登录响应无效')
        if (epoch !== this.epoch) throw new Error('登录已取消')
        pending = {
          ...pending,
          flowId: result.flowId,
          authorizationUri: result.authorizationUri,
          expiresAt: result.expiresAt
        }
        await this.save({ ...this.secrets!, pending })
      }
      this.changed()
      return pending.authorizationUri!
    })
    try {
      return await this.starting
    } finally {
      this.starting = undefined
    }
  }
  private checkTokens(value: Tokens): Tokens {
    if (
      !value ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(value.deviceId) ||
      !value.accountId ||
      typeof value.username !== 'string' ||
      !/^mml_a_[a-zA-Z0-9_-]+$/.test(value.accessToken) ||
      !/^mml_r_[a-zA-Z0-9_-]+$/.test(value.refreshToken) ||
      !Number.isFinite(Date.parse(value.accessExpiresAt)) ||
      !Number.isFinite(Date.parse(value.refreshExpiresAt))
    )
      throw new Error('ModMind 令牌响应不完整')
    return value
  }
  async exchange(callback: string) {
    const epoch = this.epoch
    return this.serialize(async () => {
      const pending = this.secrets?.pending
      if (!pending?.flowId) throw new Error('登录请求已结束，请返回 Moko')
      if (Date.parse(pending.expiresAt ?? '') <= Date.now()) throw new Error('登录请求已过期，请重新登录')
      const url = new URL(callback),
        redirect = new URL(pending.redirectUri)
      if (
        url.origin !== redirect.origin ||
        url.pathname !== redirect.pathname ||
        url.username ||
        url.password ||
        url.hash ||
        [...url.searchParams.keys()].some(
          (key) => !['code', 'state', 'flow'].includes(key) || url.searchParams.getAll(key).length !== 1
        ) ||
        url.searchParams.get('state') !== pending.state ||
        url.searchParams.get('flow') !== pending.flowId ||
        !/^[a-zA-Z0-9_-]{16,512}$/.test(url.searchParams.get('code') ?? '')
      )
        throw new ModMindApiError('LOGIN_PROOF_INVALID', '登录回调与当前请求不匹配')
      const code = url.searchParams.get('code')!
      if (pending.code && pending.code !== code) throw new Error('登录回调已变化，请重新登录')
      if (!pending.exchange) {
        const key = randomUUID()
        pending.code = code
        pending.exchange = {
          key,
          signature: this.signing([
            'modmind-link-login-exchange-v1',
            pending.flowId,
            digest(code),
            pending.redirectUri,
            pending.challenge,
            key
          ])
        }
        await this.save({ ...this.secrets!, pending })
      }
      const result = this.checkTokens(
        await this.wire(
          '/login/requests/' + pending.flowId + '/exchange',
          {
            code,
            redirectUri: pending.redirectUri,
            codeVerifier: pending.verifier,
            signature: pending.exchange.signature
          },
          pending.exchange.key
        )
      )
      if (epoch !== this.epoch) throw new Error('登录已取消')
      await this.save({ ...this.secrets!, tokens: result, pending: undefined, refresh: undefined })
      this.error = undefined
      this.changed()
    })
  }
  private async access(rejected?: string): Promise<string> {
    return this.serialize(async () => {
      const current = this.secrets?.tokens
      if (!current) throw new Error('请先使用 ModMind 登录连接作品库')
      if (
        !this.secrets!.refresh &&
        rejected !== current.accessToken &&
        Date.parse(current.accessExpiresAt) > Date.now() + 30_000
      )
        return current.accessToken
      if (Date.parse(current.refreshExpiresAt) <= Date.now())
        throw new ModMindApiError('DEVICE_EXPIRED', 'ModMind 登录已过期，请重新登录')
      if (!this.secrets!.refresh) {
        const key = randomUUID()
        await this.save({
          ...this.secrets!,
          refresh: {
            key,
            signature: this.signing([
              'modmind-link-refresh-v1',
              current.deviceId,
              digest(current.refreshToken),
              key
            ])
          }
        })
      }
      const retry = this.secrets!.refresh!
      const next = this.checkTokens({
        ...current,
        ...(await this.wire(
          '/tokens/refresh',
          { signature: retry.signature },
          retry.key,
          current.refreshToken
        ))
      })
      if (next.accountId !== current.accountId || next.deviceId !== current.deviceId)
        throw new Error('ModMind 登录身份已变化')
      await this.save({ ...this.secrets!, tokens: next, refresh: undefined })
      this.changed()
      return next.accessToken
    })
  }
  async community<T = any>(route = '', options: { body?: object; signal?: AbortSignal } = {}): Promise<T> {
    if (!/^($|\/[a-zA-Z0-9_/?=&%+.-]+)$/.test(route) || route.includes('..') || route.startsWith('//'))
      throw new Error('社区请求地址无效')
    const epoch = this.epoch
    const check = () => {
      if (epoch !== this.epoch) throw new Error('ModMind 账号已切换')
      options.signal?.throwIfAborted()
    }
    const send = async (token: string) => {
      check()
      if (Date.now() < this.coolUntil) throw new Error('ModMind 请求较频繁，请稍后重试')
      const body = options.body ? JSON.stringify(options.body) : undefined
      if (body && Buffer.byteLength(body) > 128 * 1024) throw new Error('作品请求过大')
      const response = await this.fetcher(this.origin + '/api/community/v1' + route, {
        method: body ? 'POST' : 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer ' + token,
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([
          this.session.signal,
          AbortSignal.timeout(15000),
          ...(options.signal ? [options.signal] : [])
        ])
      })
      const data = await modmindJson(response)
      check()
      return data as T
    }
    try {
      const token = await this.access()
      try {
        return await send(token)
      } catch (cause) {
        if (!(cause instanceof ModMindApiError) || !expired(cause.code)) throw cause
        return await send(await this.access(token))
      }
    } catch (cause) {
      if (cause instanceof ModMindApiError && cause.status === 429)
        this.coolUntil = Date.now() + (cause.retryAfterMs || 60_000)
      if (cause instanceof ModMindApiError && (revoked(cause.code) || expired(cause.code)))
        await this.logout(true)
      throw cause
    }
  }
  async refresh() {
    if (!this.connected) return
    const data = await this.community('')
    const profile = modmindProfile({ success: true, data })
    await this.serialize(async () => {
      if (!this.secrets?.tokens || profile.accountId !== this.secrets.tokens.accountId)
        throw new Error('ModMind 登录身份已变化')
      await this.save({
        ...this.secrets,
        tokens: {
          ...this.secrets.tokens,
          username: profile.name,
          avatarUrl: profile.avatarUrl ?? null,
          avatarFrameUrl: profile.avatarFrameUrl ?? null,
          helperExpiresAt: profile.helperExpiresAt ?? null
        }
      })
      this.error = undefined
      this.changed()
    })
  }
  private stopListener() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.server?.close()
    this.server?.closeIdleConnections()
    this.server = undefined
  }
  async cancel() {
    ++this.epoch
    this.stopListener()
    this.session.abort()
    this.session = new AbortController()
    await this.serialize(async () => {
      if (this.secrets?.pending) await this.save({ ...this.secrets, pending: undefined })
    })
    this.error = undefined
    this.changed()
  }
  async logout(isRevoked = false) {
    const tokens = this.secrets?.tokens
    await this.cancel()
    const key = randomUUID()
    const signature =
      tokens && !isRevoked ? this.signing(['modmind-link-logout-v1', tokens.deviceId, key]) : undefined
    await this.serialize(async () => {
      if (this.secrets)
        await this.save({
          privateKey: this.secrets.privateKey,
          publicKey: this.secrets.publicKey,
          ...(isRevoked ? { revoked: true } : {})
        })
    })
    this.error = isRevoked ? 'ModMind 授权已失效，请重新登录' : undefined
    this.changed()
    if (signature && tokens)
      await this.wire('/tokens/logout', { signature }, key, tokens.accessToken).catch(() => {})
  }
  async shutdown() {
    this.stopListener()
    this.session.abort()
    await this.lane
  }
}
