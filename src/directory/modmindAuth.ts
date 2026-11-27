import { createHash } from 'node:crypto'
import { modmindProfile } from '../shared/modmindIdentity'
import type { DirectoryRequest } from '../shared/directoryProtocol'

export function modmindDirectoryAuth(fetcher: typeof fetch = fetch) {
  const cache = new Map<string, { id: string; expires: number }>()
  return async (request: DirectoryRequest): Promise<string> => {
    const bearer = request.modmindToken
    const secret = bearer ?? request.sessionCookie
    if (!secret || /[\r\n]/.test(secret) || secret.length > 16384) throw new Error('ModMind 登录会话无效')
    const key = createHash('sha256')
        .update((bearer ? 'bearer:' : 'cookie:') + secret)
        .digest('hex'),
      cached = cache.get(key)
    if (cached && cached.expires > Date.now()) return cached.id
    const native = bearer?.startsWith('mml_a_')
    const response = await fetcher(
      'https://ether-studio.top' + (native ? '/api/community/v1' : '/api/auth/me'),
      {
        headers: {
          ...(bearer ? { Authorization: 'Bearer ' + bearer } : { Cookie: request.sessionCookie }),
          Accept: 'application/json'
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000)
      }
    )
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(
        response.status === 401 || response.status === 403
          ? 'ModMind 登录已失效，请重新登录'
          : 'ModMind 账号服务暂时不可用'
      )
    }
    const bytes = await response.text()
    if (Buffer.byteLength(bytes) > 128 * 1024) throw new Error('ModMind 账号响应过大')
    const value = JSON.parse(bytes)
    if (value?.success !== true) throw new Error('ModMind 账号验证失败')
    const id = modmindProfile(value).accountId
    if (cache.size >= 1000) cache.clear()
    cache.set(key, { id, expires: Date.now() + 60_000 })
    return id
  }
}
