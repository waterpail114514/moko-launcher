import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ModMindAccount } from '../shared/types'
import type { Vault } from './accounts'
import { requestFetch } from './network'
import { modmindProfile } from '../shared/modmindIdentity'
import type { ModMindLocalSession } from './modmindLocalSession'
import { ModMindNative } from './modmindNative'

export const modmindSite = 'https://ether-studio.top'
interface WebsiteCredential {
  schemaVersion: 2
  cookie: string
  accountId: string
  name: string
}
interface LocalCredential {
  schemaVersion: 3
  source: 'modmind'
  accountId: string
  name: string
}
type Credential = WebsiteCredential | LocalCredential
export class ModMindAccounts {
  readonly native: ModMindNative
  openBrowser?: (url: string) => Promise<void>
  browserLogout?: () => Promise<void>
  beforeLogout?: () => Promise<void>
  private value: ModMindAccount = { phase: 'signedOut' }
  private credential?: Credential
  private localToken?: string
  private localPending?: Promise<boolean>
  private localDisabled = false
  private generation = 0
  private lane: Promise<unknown> = Promise.resolve()
  private readonly file: string
  constructor(
    root: string,
    private vault: Vault,
    private changed: () => void,
    private options: {
      site?: string
      fetch?: typeof fetch
      localSession?: () => Promise<ModMindLocalSession | undefined>
    } = {}
  ) {
    this.file = path.join(root, 'modmind-account.sealed')
    this.native = new ModMindNative(
      root,
      vault,
      () => {
        if (this.native.connected && this.credential) this.clearLegacy()
        if (this.native.active || !this.credential) this.set(this.native.publicState)
      },
      options.fetch ?? requestFetch,
      options.site ?? modmindSite
    )
  }
  get state(): ModMindAccount {
    return { ...this.value }
  }
  private set(value: ModMindAccount) {
    this.value = value
    this.changed()
  }
  private clearLegacy() {
    ++this.generation
    this.credential = undefined
    this.localToken = undefined
    this.lane = this.lane.then(() => fs.rm(this.file, { force: true })).catch(() => {})
  }
  async init() {
    await this.native.init()
    this.localDisabled = await fs.stat(this.file + '.ignore-local').then(
      () => true,
      () => false
    )
    try {
      const bytes = await fs.readFile(this.file)
      if (!this.vault.available()) throw new Error('系统凭据加密服务不可用')
      const record = JSON.parse(this.vault.decrypt(bytes)) as Credential
      if (
        !(
          (record.schemaVersion === 2 && typeof record.cookie === 'string') ||
          (record.schemaVersion === 3 && record.source === 'modmind')
        ) ||
        !record.accountId ||
        !record.name
      )
        throw new Error('登录记录格式无效')
      this.credential = record
      this.set({ phase: 'connected', accountId: record.accountId, name: record.name })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        this.set({ phase: 'signedOut', error: '登录记录读取失败，请重新登录' })
    }
    if (this.native.active) {
      if (this.native.connected) this.clearLegacy()
      this.set(this.native.publicState)
    } else if (!this.credential && !this.localDisabled) void this.tryLocalLogin()
  }
  async openNativeLogin() {
    if (this.native.connected) return this.refresh()
    if (!this.openBrowser) throw new Error('请在桌面启动器中打开 ModMind 登录')
    try {
      const url = await this.native.start()
      this.set(this.native.publicState)
      await this.openBrowser(url)
    } catch (cause) {
      this.set({
        ...(this.native.active ? this.native.publicState : this.value),
        error: cause instanceof Error ? cause.message : 'ModMind 登录页打开失败'
      })
      throw cause
    }
    return this.state
  }
  login() {
    if (!this.vault.available()) throw new Error('系统凭据加密服务不可用')
    if (this.credential) return this.state
    ++this.generation
    this.set({ phase: 'waiting' })
    return this.state
  }
  cancelLogin() {
    if (this.value.phase === 'waiting') {
      ++this.generation
      this.set({ phase: 'signedOut' })
    }
  }
  private async profile(cookie: string, signal?: AbortSignal, bearer?: string) {
    const secret = bearer ?? cookie
    if (!secret || secret.length > 16384 || /[\r\n]/.test(secret)) throw new Error('登录会话无效')
    const response = await (this.options.fetch ?? requestFetch)(
      (this.options.site ?? modmindSite) + '/api/auth/me',
      {
        headers: {
          ...(bearer ? { Authorization: 'Bearer ' + bearer } : { Cookie: cookie }),
          Accept: 'application/json'
        },
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000)
      }
    )
    if (!response.ok) {
      await response.body?.cancel()
      const error = new Error(
        response.status === 401 ? 'ModMind 登录已过期，请重新登录' : '暂时连不上 ModMind'
      )
      Object.assign(error, { status: response.status })
      throw error
    }
    const body = await response.text()
    if (body.length > 128 * 1024) throw new Error('账号响应过大')
    return modmindProfile(JSON.parse(body))
  }
  async completeLogin(cookie: string): Promise<boolean> {
    const generation = this.generation
    if (this.value.phase !== 'waiting') return false
    const profile = await this.profile(cookie)
    if (generation !== this.generation || this.value.phase !== 'waiting') return false
    return this.saveCredential({ schemaVersion: 2, cookie, ...profile }, generation)
  }
  private saveCredential(record: Credential, generation: number) {
    const save = this.lane.then(async () => {
      if (generation !== this.generation) return false
      if (!this.vault.available()) throw new Error('系统凭据加密服务不可用')
      const temp = this.file + '.tmp'
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      await fs.writeFile(temp, this.vault.encrypt(JSON.stringify(record)), { mode: 0o600, flush: true })
      await fs.rename(temp, this.file)
      this.credential = record
      this.set({ phase: 'connected', accountId: record.accountId, name: record.name })
      return true
    })
    this.lane = save.catch(() => {})
    return save
  }
  async tryLocalLogin(explicit = false): Promise<boolean> {
    if (this.native.active) return this.native.connected
    if (this.credential) return true
    if (explicit) {
      this.localDisabled = false
      await fs.rm(this.file + '.ignore-local', { force: true })
    }
    if (this.localDisabled || !this.options.localSession) return false
    if (this.localPending) return this.localPending
    const generation = this.generation
    const pending = (async () => {
      try {
        const session = await this.options.localSession!()
        if (!session || generation !== this.generation) return false
        const profile = await this.profile('', AbortSignal.timeout(5000), session.token)
        if (generation !== this.generation || this.credential) return false
        // Persist only the source reference. The device key remains in ModMind's original store.
        const saved = await this.saveCredential(
          { schemaVersion: 3, source: 'modmind', ...profile },
          generation
        )
        if (saved) this.localToken = session.token
        return saved
      } catch {
        return false
      }
    })()
    this.localPending = pending
    try {
      return await pending
    } finally {
      if (this.localPending === pending) this.localPending = undefined
    }
  }
  async refresh(): Promise<ModMindAccount> {
    if (this.native.connected) {
      try {
        await this.native.refresh()
        this.set(this.native.publicState)
      } catch (cause) {
        this.set({
          ...this.native.publicState,
          error: cause instanceof Error ? cause.message : '暂时连不上 ModMind'
        })
      }
      return this.state
    }
    const record = this.credential,
      generation = this.generation
    if (!record) return this.state
    try {
      const local = record.schemaVersion === 3 ? await this.options.localSession?.() : undefined
      if (record.schemaVersion === 3 && !local)
        throw Object.assign(new Error('本机 ModMind 已退出登录'), { status: 401 })
      const profile = await this.profile(
        record.schemaVersion === 2 ? record.cookie : '',
        undefined,
        local?.token
      )
      if (generation !== this.generation) return this.state
      if (profile.accountId !== record.accountId) throw new Error('ModMind 登录身份已变化，请重新登录')
      this.localToken = local?.token
      this.set({ phase: 'connected', ...profile })
    } catch (error) {
      if (generation !== this.generation) return this.state
      if ((error as { status?: number }).status === 401) {
        await this.logout()
        this.set({ phase: 'signedOut', error: 'ModMind 登录已过期，请重新登录' })
      } else this.set({ ...this.value, error: error instanceof Error ? error.message : '暂时连不上 ModMind' })
    }
    return this.state
  }
  async requireIdentity() {
    await this.refresh()
    if (this.value.phase !== 'connected' || (!this.credential && !this.native.connected))
      throw new Error('请先登录 ModMind')
    if (this.value.error) throw new Error(this.value.error)
    return { accountId: this.value.accountId! }
  }
  directoryCredential() {
    if (this.native.connected)
      return {
        accountId: this.native.publicState.accountId!,
        sessionCookie: '',
        modmindToken: this.native.directoryToken()
      }
    if (this.value.phase !== 'connected' || !this.credential) throw new Error('请先登录 ModMind')
    if (this.credential.schemaVersion === 3) {
      if (!this.localToken) throw new Error('请先刷新 ModMind 账号')
      return { accountId: this.credential.accountId, sessionCookie: '', modmindToken: this.localToken }
    }
    return { accountId: this.credential.accountId, sessionCookie: this.credential.cookie }
  }
  async logout() {
    ++this.generation
    await this.beforeLogout?.()
    await this.native.logout()
    await this.lane
    this.localDisabled = true
    await fs.mkdir(path.dirname(this.file), { recursive: true })
    await fs.writeFile(this.file + '.ignore-local', '1', { mode: 0o600 })
    await fs.rm(this.file, { force: true })
    this.credential = undefined
    this.localToken = undefined
    this.set({ phase: 'signedOut' })
    await this.browserLogout?.()
  }
  async shutdown() {
    this.cancelLogin()
    ++this.generation
    await this.lane
    await this.native.shutdown()
  }
}
