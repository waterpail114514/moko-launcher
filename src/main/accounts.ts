import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { MicrosoftAuthenticator } from '@xmcl/user'
import { Store, atomicJson } from './storage'
import { requestFetch, jsonRequest } from './network'
import type { Account, DeviceLogin, PclAccountPreview } from '../shared/types'
import { readPclSession, type PclSession, type PclSessionReader } from './pclAccounts'
import { profileSkin, type OfficialSkin } from './officialSkin'

const microsoftClientId = '2d784a5f-7e17-465b-86d4-27057bfbab8d'
export function loginError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/Invalid app registration/i.test(message))
    return 'Minecraft Services 拒绝了 Moko 的应用注册（403）。项目持有者需要提交 Minecraft 应用 ID 审核，获准后玩家即可登录。'
  return message
}

export interface Vault {
  encrypt(text: string): Buffer
  decrypt(value: Buffer): string
  available(): boolean
}
export function offlineUuid(name: string): string {
  const bytes = createHash('md5')
    .update('OfflinePlayer:' + name)
    .digest()
  bytes[6] = (bytes[6] & 15) | 48
  bytes[8] = (bytes[8] & 63) | 128
  return bytes.toString('hex')
}
interface Credential {
  refresh?: string
  access: string
  expiresAt: number
  source?: 'pcl'
  verifiedAt?: number
}
export class Accounts {
  private controller?: AbortController
  private pending?: DeviceLogin & { expiresAt: number }
  private credentials: Record<string, Credential | string> = {}
  private credentialQueue: Promise<unknown> = Promise.resolve()
  private pclController?: AbortController
  constructor(
    private store: Store,
    private vault: Vault,
    private notify: (type: string, data?: unknown) => void,
    private external: {
      readPcl?: PclSessionReader
      fetch?: typeof fetch
      previewPclSkin?: (session: PclSession) => Promise<string | undefined>
      prepareSkin?: (
        id: string,
        texture: OfficialSkin,
        root?: string,
        signal?: AbortSignal
      ) => Promise<Account['skin']>
    } = {}
  ) {}
  async init(): Promise<void> {
    const text = await fs.readFile(path.join(this.store.root, 'accounts.enc.json'), 'utf8').catch((e) => {
      if (e.code === 'ENOENT') return ''
      throw e
    })
    if (text) {
      if (!this.vault.available()) throw new Error('系统凭据加密服务不可用')
      this.credentials = JSON.parse(this.vault.decrypt(Buffer.from(JSON.parse(text).data, 'base64')))
    }
  }
  private async save(credentials = this.credentials): Promise<void> {
    if (!this.vault.available()) throw new Error('请启用系统凭据加密服务后保存登录')
    await atomicJson(path.join(this.store.root, 'accounts.enc.json'), {
      data: this.vault.encrypt(JSON.stringify(credentials)).toString('base64')
    })
  }
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const pending = this.credentialQueue.then(work)
    this.credentialQueue = pending.catch(() => {})
    return pending
  }
  async setSecret(key: string, value: string): Promise<void> {
    await this.serialize(async () => {
      const next = { ...this.credentials, [key]: value }
      await this.save(next)
      this.credentials = next
    })
  }
  getSecret(key: string): string {
    return typeof this.credentials[key] === 'string' ? (this.credentials[key] as string) : ''
  }
  private async persistAccount(
    profile: { id: string; name: string },
    credential: Credential,
    accountId?: string,
    select = true,
    prepareSkin?: (id: string) => Promise<Account['skin']>
  ): Promise<Account> {
    return this.serialize(async () => {
      if (accountId && !this.store.state.accounts.some((a) => a.id === accountId))
        throw new Error('账号已移除，请重新接入')
      const id =
          accountId ??
          this.store.state.accounts.find((a) => a.kind === 'microsoft' && a.uuid === profile.id)?.id ??
          randomUUID(),
        skin = await prepareSkin?.(id),
        account: Account = {
          id,
          name: profile.name,
          uuid: profile.id,
          kind: 'microsoft',
          skin: skin ?? this.store.state.accounts.find((a) => a.id === id)?.skin,
          expiresAt: credential.expiresAt,
          ...(credential.source === 'pcl' ? { source: 'pcl' as const, syncedAt: Date.now() } : {})
        },
        next = { ...this.credentials, [id]: credential }
      await this.save(next)
      try {
        await this.store.update((s) => {
          const index = s.accounts.findIndex((a) => a.id === id)
          if (index < 0) s.accounts.push(account)
          else s.accounts[index] = account
          if (select) s.selectedAccount = id
        })
      } catch (error) {
        await this.save(this.credentials)
        throw error
      }
      this.credentials = next
      return account
    })
  }
  private async currentPcl(): Promise<PclSession> {
    const session = await (this.external.readPcl ?? readPclSession)()
    if (!session) throw new Error('没有找到 PCL 的正版登录。请先在 PCL 登录微软账号，再回来同步。')
    return session
  }
  async inspectPcl(): Promise<PclAccountPreview> {
    const session = await this.currentPcl(),
      { name, uuid, expiresAt } = session,
      skinPreview = await this.external.previewPclSkin?.(session)
    return {
      name,
      uuid,
      expiresAt,
      expired: expiresAt <= Date.now() + 60000,
      ...(skinPreview ? { skinPreview } : {})
    }
  }
  private async verifyPcl(
    session: PclSession,
    signal?: AbortSignal
  ): Promise<{ id: string; name: string; skin?: OfficialSkin }> {
    if (session.expiresAt <= Date.now() + 60000) throw new Error('PCL 登录已过期，请在 PCL 中重新登录后同步')
    const get = async (pathname: string): Promise<any> => {
      let response: Response
      try {
        response = await (this.external.fetch ?? requestFetch)(
          'https://api.minecraftservices.com/' + pathname,
          {
            headers: { Authorization: `Bearer ${session.accessToken}` },
            redirect: 'error',
            signal
          }
        )
      } catch {
        if (signal?.aborted) throw new Error('PCL 账号同步已取消')
        throw new Error('连接 Minecraft 账号服务失败，请检查网络后重试')
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        if ([401, 403].includes(response.status)) throw new Error('PCL 登录已失效，请在 PCL 中重新登录后同步')
        throw new Error(`Minecraft 账号验证失败（HTTP ${response.status}），请稍后重试`)
      }
      try {
        return await response.json()
      } catch {
        throw new Error('Minecraft 账号服务返回了无效数据，请稍后重试')
      }
    }
    const profile = await get('minecraft/profile')
    if (
      typeof profile?.id !== 'string' ||
      profile.id.replaceAll('-', '').toLowerCase() !== session.uuid ||
      typeof profile.name !== 'string' ||
      !/^[A-Za-z0-9_]{1,16}$/.test(profile.name)
    )
      throw new Error('PCL 登录信息与 Minecraft 档案不一致，请在 PCL 中重新登录后同步')
    const ownership = await get('entitlements/mcstore')
    if (!Array.isArray(ownership?.items) || !ownership.items.length)
      throw new Error('这个 PCL 账号没有 Minecraft Java 版游玩权限')
    signal?.throwIfAborted()
    return { id: session.uuid, name: profile.name, skin: profileSkin(profile) ?? session.skin }
  }
  async syncPcl(uuid: string): Promise<Account> {
    if (!/^[a-f0-9]{32}$/.test(uuid)) throw new Error('PCL 账号标识无效，请重新读取')
    if (!this.vault.available()) throw new Error('请启用系统凭据加密服务后同步账号')
    if (this.pclController) throw new Error('PCL 账号正在同步，请稍候')
    const controller = (this.pclController = new AbortController())
    try {
      const session = await this.currentPcl()
      controller.signal.throwIfAborted()
      if (session.uuid !== uuid) throw new Error('PCL 当前账号已切换，请重新读取后选择要同步的账号')
      const profile = await this.verifyPcl(session, controller.signal)
      return await this.persistAccount(
        profile,
        { source: 'pcl', access: session.accessToken, expiresAt: session.expiresAt, verifiedAt: Date.now() },
        undefined,
        true,
        async (id) => {
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
          const skin =
            profile.skin &&
            (await this.external
              .prepareSkin?.(id, profile.skin, session.skinCacheRoot, signal)
              .catch(() => undefined))
          controller.signal.throwIfAborted()
          return skin
        }
      )
    } catch (error) {
      if (controller.signal.aborted) throw new Error('PCL 账号同步已取消')
      throw error
    } finally {
      if (this.pclController === controller) this.pclController = undefined
    }
  }
  cancelPclSync(): void {
    this.pclController?.abort()
  }
  private async pclForLaunch(
    account: Account,
    credential: Credential
  ): Promise<{ account: Account; accessToken: string }> {
    let current: PclSession | undefined
    try {
      current = await (this.external.readPcl ?? readPclSession)()
    } catch {
      /* A verified, unexpired local session remains usable if PCL is unavailable. */
    }
    const cached = {
        uuid: account.uuid,
        name: account.name,
        accessToken: credential.access,
        expiresAt: credential.expiresAt
      },
      fresh = current?.uuid === account.uuid && current.expiresAt > Date.now() + 60000 ? current : undefined,
      session = fresh ?? cached,
      changed = session.accessToken !== credential.access || session.expiresAt !== credential.expiresAt
    if (session.expiresAt <= Date.now() + 60000) {
      if (current && current.uuid !== account.uuid)
        throw new Error(`请在 PCL 中登录 ${account.name} 后重新同步；PCL 当前使用其他账号`)
      throw new Error('PCL 登录已过期，请在 PCL 中重新登录后同步')
    }
    if (changed || !credential.verifiedAt || Date.now() - credential.verifiedAt > 5 * 60000) {
      const profile = await this.verifyPcl(session)
      account = await this.persistAccount(
        profile,
        {
          source: 'pcl',
          access: session.accessToken,
          expiresAt: session.expiresAt,
          verifiedAt: Date.now()
        },
        account.id,
        false
      )
    }
    return { account, accessToken: session.accessToken }
  }
  async addOffline(name: string): Promise<Account> {
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error('离线用户名使用 3–16 位英文字母、数字和下划线')
    if (this.store.state.accounts.some((a) => a.kind === 'offline' && a.name === name))
      throw new Error('此账号已存在')
    const account: Account = { id: randomUUID(), name, uuid: offlineUuid(name), kind: 'offline' }
    if (this.store.state.accounts.some((a) => a.kind === 'offline' && a.uuid === account.uuid))
      throw new Error('这个用户名对应的离线档案已存在，请编辑已有账号')
    await this.store.update((s) => {
      s.accounts.push(account)
      s.selectedAccount = account.id
    })
    return account
  }
  cancelLogin(): void {
    this.controller?.abort()
    this.pending = undefined
  }
  currentLogin(): DeviceLogin {
    if (!this.pending || this.pending.expiresAt <= Date.now()) throw new Error('登录代码已过期，请重新登录')
    const { expiresAt, ...value } = this.pending
    return { ...value, expiresIn: Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)) }
  }
  async beginLogin(): Promise<DeviceLogin> {
    this.cancelLogin()
    const controller = (this.controller = new AbortController())
    const code = await jsonRequest<any>(
      'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: microsoftClientId, scope: 'XboxLive.signin offline_access' }),
        signal: controller.signal
      }
    )
    controller.signal.throwIfAborted()
    this.pending = {
      code: code.user_code,
      url: code.verification_uri,
      expiresIn: code.expires_in,
      expiresAt: Date.now() + code.expires_in * 1000
    }
    void this.poll(code, controller.signal).catch((e) => {
      if (this.controller !== controller) return
      this.pending = undefined
      if (!controller.signal.aborted) this.notify('auth.error', loginError(e))
    })
    return this.currentLogin()
  }
  private async poll(code: any, signal: AbortSignal): Promise<void> {
    let interval = Math.max(5, code.interval ?? 5)
    const until = Date.now() + code.expires_in * 1000
    while (Date.now() < until) {
      await delay(interval * 1000, undefined, { signal })
      const response = await requestFetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: microsoftClientId,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: code.device_code
        }),
        signal
      })
      const value = await response.json()
      if (value.error === 'authorization_pending') continue
      if (value.error === 'slow_down') {
        interval += 5
        continue
      }
      if (!response.ok) throw new Error(value.error_description ?? 'Microsoft 登录失败')
      await this.complete(value, signal)
      this.pending = undefined
      this.notify('auth.success')
      return
    }
    throw new Error('登录代码已过期，请重新登录')
  }
  private async complete(oauth: any, signal?: AbortSignal, accountId?: string): Promise<Account> {
    const auth = new MicrosoftAuthenticator({ fetch: requestFetch })
    const live = await auth.authenticateXboxLive(oauth.access_token, signal)
    const xsts = await auth.authorizeXboxLive(live.Token, 'rp://api.minecraftservices.com/', signal)
    const minecraft = await auth.loginMinecraftWithXBox(xsts.DisplayClaims.xui[0].uhs, xsts.Token, signal)
    const headers = { Authorization: `Bearer ${minecraft.access_token}` }
    const ownership = await jsonRequest<any>('https://api.minecraftservices.com/entitlements/mcstore', {
      headers,
      signal
    })
    if (!ownership.items?.length) throw new Error('这个 Microsoft 账号还没有 Minecraft Java 版游玩权限')
    const profile = await jsonRequest<any>('https://api.minecraftservices.com/minecraft/profile', {
      headers,
      signal
    })
    if (!profile.id || !profile.name) throw new Error('请先在 Minecraft 官网创建 Java 版游戏档案')
    const existing =
        accountId ??
        this.store.state.accounts.find((a) => a.kind === 'microsoft' && a.uuid === profile.id)?.id,
      previous = existing ? (this.credentials[existing] as Credential | undefined) : undefined
    return this.persistAccount(
      profile,
      {
        refresh: oauth.refresh_token ?? (previous?.source === 'pcl' ? undefined : previous?.refresh),
        access: minecraft.access_token,
        expiresAt: Date.now() + minecraft.expires_in * 1000
      },
      accountId
    )
  }
  async forLaunch(): Promise<{ account: Account; accessToken: string }> {
    let account = this.store.state.accounts.find((a) => a.id === this.store.state.selectedAccount)
    if (!account) throw new Error('请先添加或选择一个游戏账号')
    if (account.kind === 'offline') return { account, accessToken: '0' }
    let credential = this.credentials[account.id] as Credential | undefined
    if (!credential) throw new Error('账号凭据缺失，请重新登录')
    if (credential.source === 'pcl') return this.pclForLaunch(account, credential)
    if (credential.expiresAt < Date.now() + 60000) {
      if (!credential.refresh) throw new Error('账号登录已过期，请重新登录')
      const oauth = await jsonRequest<any>('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: microsoftClientId,
          grant_type: 'refresh_token',
          refresh_token: credential.refresh,
          scope: 'XboxLive.signin offline_access'
        })
      })
      account = await this.complete(oauth, undefined, account.id)
      credential = this.credentials[account.id] as Credential
    }
    return { account, accessToken: credential.access }
  }
  async remove(id: string): Promise<void> {
    await this.serialize(async () => {
      const next = { ...this.credentials }
      delete next[id]
      if (this.credentials[id]) await this.save(next)
      try {
        await this.store.update((s) => {
          s.accounts = s.accounts.filter((a) => a.id !== id)
          if (s.selectedAccount === id) s.selectedAccount = s.accounts[0]?.id
        })
      } catch (error) {
        if (this.credentials[id]) await this.save(this.credentials)
        throw error
      }
      this.credentials = next
    })
  }
}
