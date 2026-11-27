import { Agent, type Dispatcher, interceptors, fetch as httpFetch } from 'undici'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { atomicJson } from './storage'
import type { Catalog } from '../shared/types'
import { ensureXmclUndiciCompatibility } from './vendor/modmind/xmclUndiciCompatibility'
let dispatcher: Dispatcher | undefined
export function configureNetwork(value: Dispatcher): void {
  dispatcher = value
}
// OAuth polling needs HTTP 400 responses such as authorization_pending intact.
// Older XMCL callers explicitly request throwOnError for manifest requests.
export const legacyResponseErrors: Dispatcher.DispatchInterceptor = (dispatch) => {
  const rejecting = interceptors.responseError()(dispatch)
  return (options, handler) =>
    (options as typeof options & { throwOnError?: boolean }).throwOnError
      ? rejecting(options, handler)
      : dispatch(options, handler)
}
export function getDispatcher(): Dispatcher {
  ensureXmclUndiciCompatibility()
  return (dispatcher ??= new Agent({ connections: 4, headersTimeout: 20000, bodyTimeout: 60000 }).compose(
    (dispatch) => (options, handler) => {
      const clean = { ...options } as typeof options & { throwOnError?: boolean }
      delete clean.throwOnError
      return dispatch(clean, handler)
    },
    interceptors.redirect({ maxRedirections: 5 }),
    legacyResponseErrors
  ))
}
export async function resolveNetworkProxyUrl(
  url: string,
  resolver: (target: string) => Promise<string>
): Promise<string | undefined> {
  const result = await resolver(url)
  const route = result.split(';')[0]?.trim()
  if (!route || route === 'DIRECT') return undefined
  const match = /^(PROXY|HTTPS)\s+(.+)$/i.exec(route)
  if (match) return `${match[1] === 'HTTPS' ? 'https' : 'http'}://${match[2]}`
  throw new Error('系统代理使用了暂未支持的协议，请配置 HTTP 代理后重试')
}
export function allowedUrl(value: string): URL {
  const url = new URL(value)
  if (
    url.username ||
    url.password ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw new Error('下载地址需要 HTTPS')
  return url
}
export const requestFetch: typeof fetch = async (url, init = {}) => {
  const target = allowedUrl(typeof url === 'string' ? url : url instanceof URL ? url.href : url.url)
  const signal = AbortSignal.any([...(init.signal ? [init.signal] : []), AbortSignal.timeout(30000)])
  return (await httpFetch(target, {
    ...init,
    signal,
    headers: {
      'User-Agent': 'ModMind/MokoLauncher/0.1 (desktop launcher)',
      ...Object.fromEntries(new Headers(init.headers))
    },
    dispatcher: getDispatcher()
  } as Parameters<typeof httpFetch>[1])) as unknown as Response
}
export async function jsonRequest<T = any>(url: string, init?: RequestInit): Promise<T> {
  const response = await requestFetch(url, init)
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`请求失败 HTTP ${response.status} · ${new URL(url).hostname}`)
  }
  const reader = response.body!.getReader()
  let size = 0
  const chunks: Uint8Array[] = []
  try {
    while (true) {
      const item = await reader.read()
      if (item.done) break
      size += item.value.byteLength
      if (size > 32 * 1024 * 1024) throw new Error('远程数据超过大小限制')
      chunks.push(item.value)
    }
  } finally {
    reader.releaseLock()
    if (size > 32 * 1024 * 1024) await response.body?.cancel()
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T
}
export class CatalogCache {
  constructor(private root: string) {}
  async get<T>(key: string, load: () => Promise<T>, refresh = false): Promise<Catalog<T>> {
    const file = path.join(this.root, 'cache', createHash('sha256').update(key).digest('hex') + '.json')
    const saved = await fs
      .readFile(file, 'utf8')
      .then((t) => JSON.parse(t) as { time: number; data: T })
      .catch(() => null)
    if (saved && !refresh && Date.now() - saved.time < 6 * 3600000)
      return { data: saved.data, cached: true, stale: false }
    try {
      const data = await load()
      await atomicJson(file, { time: Date.now(), data })
      const files = await fs.readdir(path.dirname(file))
      if (files.length > 120) {
        const ages = await Promise.all(
          files.map(async (name) => ({
            name,
            age: (await fs.stat(path.join(path.dirname(file), name))).mtimeMs
          }))
        )
        ages.sort((a, b) => a.age - b.age)
        for (const item of ages.slice(0, files.length - 120))
          await fs.unlink(path.join(path.dirname(file), item.name)).catch(() => {})
      }
      return { data, cached: false, stale: false }
    } catch (e) {
      if (saved) return { data: saved.data, cached: true, stale: true, error: String(e) }
      throw e
    }
  }
}
