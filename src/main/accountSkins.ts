import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Store, noLinks, within } from './storage'
import { requestFetch } from './network'
import type { Account } from '../shared/types'
import { officialSkinUrl, type OfficialSkin } from './officialSkin'
import { readPclSession, readPclSkinCache, type PclSession } from './pclAccounts'

export type SkinCodec = (bytes: Buffer) => Buffer
export const skinFilename = /^[a-f0-9]{64}\.png$/
const maximum = 1024 * 1024
export function skinDimensions(bytes: Buffer): { width: number; height: number } {
  if (
    bytes.length < 33 ||
    bytes.length > maximum ||
    !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    throw new Error('请选择有效的 PNG 皮肤')
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20)
  if (width !== 64 || ![32, 64].includes(height)) throw new Error('皮肤需要是 64×64 或 64×32 的 PNG 图片')
  return { width, height }
}
export class AccountSkins {
  private pending = new Map<string, Promise<Account>>()
  private checked = new Map<string, number>()
  constructor(
    private store: Store,
    private codec?: SkinCodec
  ) {}
  account(id: string): Account {
    const account = this.store.state.accounts.find((a) => a.id === id)
    if (!account || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('账号不存在')
    return account
  }
  private async source(file: string): Promise<Buffer> {
    if (!path.isAbsolute(file) || !/\.png$/i.test(file)) throw new Error('请选择 PNG 皮肤文件')
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > maximum) throw new Error('皮肤文件需要小于 1 MB')
    const bytes = await fs.readFile(file)
    skinDimensions(bytes)
    if (!this.codec) throw new Error('皮肤图像处理尚未就绪')
    const png = this.codec(bytes)
    skinDimensions(png)
    return png
  }
  async preview(file: string): Promise<string> {
    return 'data:image/png;base64,' + (await this.source(file)).toString('base64')
  }
  private async save(
    id: string,
    bytes: Buffer,
    model: 'classic' | 'slim',
    source: 'local' | 'official'
  ): Promise<NonNullable<Account['skin']>> {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('账号不存在')
    skinDimensions(bytes)
    const file = createHash('sha256').update(bytes).digest('hex') + '.png',
      target = within(this.store.root, `account-skins/${id}/${file}`),
      temp = target + '.' + randomUUID() + '.tmp'
    await noLinks(this.store.root, target)
    await fs.mkdir(path.dirname(target), { recursive: true })
    try {
      await fs.writeFile(temp, bytes, { flag: 'wx' })
      await fs.rename(temp, target)
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {})
    }
    return { file, model, source }
  }
  async read(id: string, file: string): Promise<Buffer> {
    const account = this.account(id)
    if (!skinFilename.test(file) || account.skin?.file !== file) throw new Error('皮肤路径无效')
    const target = within(this.store.root, `account-skins/${id}/${file}`)
    await noLinks(this.store.root, target)
    const bytes = await fs.readFile(target)
    skinDimensions(bytes)
    return bytes
  }
  async patch(id: string, input: Record<string, unknown>): Promise<Account> {
    const account = this.account(id)
    if (account.kind !== 'offline')
      throw new Error('正版账号的名称与皮肤跟随 Minecraft 档案，请刷新皮肤或重新同步登录')
    const name = input.name === undefined ? account.name : input.name
    if (typeof name !== 'string' || !/^[A-Za-z0-9_]{3,16}$/.test(name))
      throw new Error('离线用户名使用 3–16 位英文字母、数字和下划线')
    if (this.store.state.accounts.some((a) => a.id !== id && a.kind === 'offline' && a.name === name))
      throw new Error('此离线用户名已存在')
    const model = input.model ?? account.skin?.model ?? 'classic'
    if (!['classic', 'slim'].includes(String(model))) throw new Error('皮肤模型无效')
    if (input.resetSkin !== undefined && typeof input.resetSkin !== 'boolean') throw new Error('皮肤选项无效')
    let skin = input.resetSkin ? undefined : account.skin
    if (input.skinPath !== undefined) {
      if (typeof input.skinPath !== 'string' || input.resetSkin) throw new Error('皮肤文件选项无效')
      skin = await this.save(id, await this.source(input.skinPath), model as 'classic' | 'slim', 'local')
    } else if (skin) skin = { ...skin, model: model as 'classic' | 'slim' }
    await this.store.update((state) => {
      const target = state.accounts.find((a) => a.id === id)
      if (!target || target.kind !== 'offline') throw new Error('账号已移除')
      if (state.accounts.some((a) => a.id !== id && a.kind === 'offline' && a.name === name))
        throw new Error('此离线用户名已存在')
      target.name = name
      target.skin = skin
      // Keep the existing single-player identity when the display name is edited.
    })
    return this.account(id)
  }
  refresh(id: string, force = false): Promise<Account> {
    const account = this.account(id)
    if (account.kind !== 'microsoft') return Promise.resolve(account)
    const pending = this.pending.get(id)
    if (pending) return pending
    if (!force && Date.now() - (this.checked.get(id) ?? 0) < 60000) return Promise.resolve(account)
    const operation = this.loadOfficial(account, !force).finally(() => this.pending.delete(id))
    this.pending.set(id, operation)
    return operation
  }
  async previewPcl(session: PclSession): Promise<string | undefined> {
    if (!session.skin || !this.codec) return
    try {
      const cached = await readPclSkinCache(session.skinCacheRoot, session.skin)
      if (cached) return 'data:image/png;base64,' + this.codec(cached).toString('base64')
    } catch {
      // A damaged or unavailable cache can be fetched again during sync.
    }
  }
  async prepareOfficial(
    id: string,
    texture: OfficialSkin,
    pclRoot?: string,
    signal = AbortSignal.timeout(8000)
  ): Promise<NonNullable<Account['skin']>> {
    if (!this.codec) throw new Error('皮肤图像处理尚未就绪')
    const url = officialSkinUrl(texture.url)
    if (!url) throw new Error('正版皮肤地址无效')
    let cached: Buffer | undefined
    try {
      const bytes = await readPclSkinCache(pclRoot, texture)
      if (bytes) cached = this.codec(bytes)
    } catch {
      // PCL may clear its cache independently. Fetch the same official texture when needed.
    }
    signal.throwIfAborted()
    if (cached) return this.save(id, cached, texture.model, 'official')
    const image = await requestFetch(url, { signal, redirect: 'error' })
    if (!image.ok || !image.body || Number(image.headers.get('content-length')) > maximum) {
      await image.body?.cancel()
      throw new Error('正版皮肤暂时不可用')
    }
    const reader = image.body.getReader(),
      chunks: Buffer[] = []
    let length = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.length
        if (length > maximum) throw new Error('皮肤图片过大')
        chunks.push(Buffer.from(value))
      }
    } finally {
      reader.releaseLock()
      if (length > maximum) await image.body.cancel()
    }
    signal.throwIfAborted()
    return this.save(id, this.codec(Buffer.concat(chunks)), texture.model, 'official')
  }
  private async loadOfficial(account: Account, preferPcl: boolean): Promise<Account> {
    const { id, uuid } = account
    if (!/^[a-f0-9]{32}$/.test(uuid)) throw new Error('账号 UUID 无效')
    this.checked.set(id, Date.now())
    const pcl =
      preferPcl && account.source === 'pcl' ? await readPclSession().catch(() => undefined) : undefined
    const skin =
      (pcl?.uuid === uuid && pcl.skin
        ? await this.prepareOfficial(id, pcl.skin, pcl.skinCacheRoot).catch(() => undefined)
        : undefined) ?? (await this.fetchOfficial(id, uuid))
    await this.store.update((state) => {
      const target = state.accounts.find((a) => a.id === id)
      if (target?.kind === 'microsoft' && target.uuid === uuid && target.syncedAt === account.syncedAt)
        target.skin = skin
    })
    return this.account(id)
  }
  private async fetchOfficial(id: string, uuid: string): Promise<NonNullable<Account['skin']>> {
    const signal = AbortSignal.timeout(8000),
      response = await requestFetch(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`, {
        signal,
        redirect: 'error'
      })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('正版皮肤暂时不可用，请稍后刷新')
    }
    const profile = await response.json(),
      property = profile.properties?.find((p: any) => p.name === 'textures')
    if (typeof property?.value !== 'string' || property.value.length > 65536)
      throw new Error('这个正版账号还没有皮肤信息')
    const texture = JSON.parse(Buffer.from(property.value, 'base64').toString()).textures?.SKIN
    if (!texture) throw new Error('这个正版账号还没有皮肤信息')
    return this.prepareOfficial(
      id,
      { url: texture.url, model: texture.metadata?.model === 'slim' ? 'slim' : 'classic' },
      undefined,
      signal
    )
  }
}
