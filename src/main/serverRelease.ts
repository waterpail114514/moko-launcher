import { requestFetch } from './network'
import { httpsUrl, parseServerCard } from '../shared/multiplayerSchema'
import type { ServerCard } from '../shared/types'
export * from '../shared/multiplayerSchema'

export async function readMultiplayerJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await requestFetch(httpsUrl(url), {
    redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])])
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(`读取联机清单失败 HTTP ${response.status}`)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.length
      if (size > 2 * 1024 ** 2) {
        await reader.cancel()
        throw new Error('联机清单超过 2 MB')
      }
      chunks.push(next.value)
    }
  } finally {
    reader.releaseLock()
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function readServerCardFile(file: string): Promise<ServerCard> {
  const { open } = await import('node:fs/promises')
  const handle = await open(file, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > 64 * 1024) throw new Error('服务器卡片需要小于 64 KB 的 JSON 文件')
    const buffer = Buffer.alloc(64 * 1024 + 1)
    const { bytesRead } = await handle.read(buffer)
    if (bytesRead === buffer.length) throw new Error('服务器卡片超过 64 KB')
    return parseServerCard(JSON.parse(buffer.toString('utf8', 0, bytesRead)))
  } finally {
    await handle.close()
  }
}
