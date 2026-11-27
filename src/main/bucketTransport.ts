import { randomBytes } from 'node:crypto'
import { FormData as NetworkFormData } from 'undici'
import { setTimeout as delay } from 'node:timers/promises'
import { catalogBase, directoryConfigKey } from '../shared/multiplayerDirectory'
import {
  encryptDirectoryRequest,
  directoryMaxBytes,
  inboxPrefix,
  type BucketDirectoryConfig,
  type DirectoryReceipt
} from '../shared/directoryProtocol'
import type { ModMindAccounts } from './modmindAccount'
import { requestFetch } from './network'

export async function directoryJson(url: string, signal?: AbortSignal): Promise<any> {
  const response = await requestFetch(url, {
    redirect: 'error',
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000)
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`目录读取失败（${response.status}）`)
  }
  const reader = response.body?.getReader()
  if (!reader) throw new Error('目录数据为空')
  let size = 0
  const parts: Uint8Array[] = []
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.length
      if (size > directoryMaxBytes) throw new Error('目录数据过大')
      parts.push(next.value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

export class BucketTransport {
  private cached?: BucketDirectoryConfig
  constructor(
    private account: ModMindAccounts,
    private fetchJson = directoryJson,
    private fetcher: typeof fetch = requestFetch,
    private base = catalogBase
  ) {}
  async config(): Promise<BucketDirectoryConfig> {
    const now = Date.now()
    if (this.cached && this.cached.expiresAt > now && now - this.cached.updatedAt < 15_000) return this.cached
    const value = (await this.fetchJson(new URL(directoryConfigKey, this.base).href)) as BucketDirectoryConfig
    if (
      value?.schemaVersion !== 1 ||
      value.mode !== 'bucket' ||
      typeof value.publicKey !== 'string' ||
      value.publicKey.length > 128 ||
      !Number.isSafeInteger(value.updatedAt) ||
      !Number.isSafeInteger(value.expiresAt) ||
      value.expiresAt <= now ||
      value.updatedAt > now + 60_000 ||
      value.expiresAt > now + 5 * 60_000 ||
      value.upload?.url !== 'https://cn-nb1.rains3.com/mmdesktop' ||
      value.upload.maxBytes !== directoryMaxBytes
    )
      throw new Error('公开发布暂时离线，请稍后重试')
    const fields = value.upload.fields
    const allowed = new Set([
      'key',
      'bucket',
      'Content-Type',
      'Policy',
      'X-Amz-Algorithm',
      'X-Amz-Credential',
      'X-Amz-Date',
      'X-Amz-Signature'
    ])
    if (
      !fields ||
      Object.entries(fields).some(
        ([key, value]) => !allowed.has(key) || typeof value !== 'string' || value.length > 16_384
      )
    )
      throw new Error('目录上传授权无效')
    let policy: { expiration?: string; conditions?: unknown[] }
    try {
      policy = JSON.parse(Buffer.from(fields.Policy, 'base64').toString('utf8'))
    } catch {
      throw new Error('目录上传授权无效')
    }
    const conditions = policy.conditions
    if (
      fields['Content-Type'] !== 'application/json' ||
      !Array.isArray(conditions) ||
      Date.parse(policy.expiration ?? '') <= now ||
      !conditions.some(
        (x) => Array.isArray(x) && x[0] === 'starts-with' && x[1] === '$key' && x[2] === inboxPrefix
      ) ||
      !conditions.some(
        (x) => Array.isArray(x) && x[0] === 'content-length-range' && x[1] === 1 && x[2] === directoryMaxBytes
      )
    )
      throw new Error('目录上传范围无效')
    this.cached = value
    return value
  }
  async available() {
    return this.config().then(
      () => true,
      () => false
    )
  }

  async execute<T = any>(
    action: string,
    input: Record<string, unknown> = {},
    signal?: AbortSignal
  ): Promise<T> {
    const controller = AbortSignal.timeout(45_000),
      combined = signal ? AbortSignal.any([signal, controller]) : controller
    const config = await this.config()
    const credential = this.account.directoryCredential()
    const id = randomBytes(32).toString('hex')
    const envelope = encryptDirectoryRequest(config.publicKey, {
      schemaVersion: 1,
      id,
      createdAt: Date.now(),
      action,
      ...credential,
      input
    })
    const body = JSON.stringify(envelope)
    if (Buffer.byteLength(body) > config.upload.maxBytes) throw new Error('发布清单过大，请改用清单链接')
    // requestFetch uses Undici's WebIDL brand; Node's built-in FormData is a different implementation.
    const form = new NetworkFormData()
    for (const [key, value] of Object.entries(config.upload.fields))
      if (key !== 'key') form.append(key, value)
    form.append('key', inboxPrefix + id + '.json')
    form.append('file', new Blob([body], { type: 'application/json' }), id + '.json')
    const response = await this.fetcher(config.upload.url, {
      method: 'POST',
      body: form as unknown as BodyInit,
      redirect: 'error',
      signal: combined,
      credentials: 'omit'
    })
    await response.body?.cancel()
    if (!response.ok) throw new Error('发布上传失败，请稍后重试')
    while (!combined.aborted) {
      await delay(1500, undefined, { signal: combined })
      if (this.account.state.accountId !== credential.accountId) throw new Error('ModMind 账号已切换，请重试')
      let result: DirectoryReceipt | undefined
      try {
        result = await this.fetchJson(new URL(`moko/results/${id}.json`, this.base).href, combined)
      } catch (error) {
        if (combined.aborted) throw error
        continue
      }
      if (result?.schemaVersion !== 1 || result.id !== id) throw new Error('发布回执无效')
      if (!result.ok) throw new Error(result.error ?? '发布暂时失败，请重试')
      return result.data as T
    }
    throw new Error('发布等待超时，可以刷新后重试')
  }
}
