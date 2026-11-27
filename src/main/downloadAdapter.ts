import { request } from 'undici'
import type { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { allowedUrl, getDispatcher } from './network'
type Diagnostic = { message: string; level?: string; [key: string]: unknown }
let sink = (_: Diagnostic) => {}
export function setDiagnosticSink(value: (entry: Diagnostic) => void): void {
  sink = value
}
export const diagnosticJournal = {
  record(entry: Diagnostic) {
    sink(entry)
  }
}
const activity = new Map<string, Record<string, unknown>>()
export const downloadActivities = {
  start(value: Record<string, unknown>): string {
    const id = randomUUID()
    if (activity.size > 100) activity.delete(activity.keys().next().value!)
    activity.set(id, value)
    return id
  },
  update(id: string, value: Record<string, unknown>): void {
    if (activity.has(id)) Object.assign(activity.get(id)!, value)
  },
  complete(id: string, detail: string): void {
    if (activity.has(id)) Object.assign(activity.get(id)!, { status: 'success', detail })
  },
  fail(id: string, error: unknown): void {
    if (activity.has(id)) Object.assign(activity.get(id)!, { status: 'failed', error: String(error) })
  }
}
export function retryAfterDelay(value: string | null, fallback: number): number {
  if (!value) return fallback
  const n = Number(value)
  return (
    Math.min(30000, Math.max(0, Number.isFinite(n) ? n * 1000 : Date.parse(value) - Date.now())) || fallback
  )
}
export async function proxiedUndiciRequest(
  url: string,
  options: {
    method: 'GET'
    headers: Record<string, string>
    signal?: AbortSignal
    bodyTimeout: number
    headersTimeout: number
    requireHttpsRedirects?: boolean
  }
) {
  let current = allowedUrl(url).href,
    headers = { ...options.headers }
  for (let hop = 0; hop <= 5; hop++) {
    const response = await request(current, {
      method: options.method,
      headers,
      signal: options.signal,
      bodyTimeout: options.bodyTimeout,
      headersTimeout: options.headersTimeout,
      dispatcher: getDispatcher()
    })
    const normalized = new Headers()
    for (const [key, value] of Object.entries(response.headers))
      if (value !== undefined) normalized.set(key, Array.isArray(value) ? value.join(', ') : value)
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      response.body.destroy()
      const next = allowedUrl(new URL(normalized.get('location') ?? '', current).href).href
      if (new URL(next).origin !== new URL(current).origin)
        headers = Object.fromEntries(
          Object.entries(headers).filter(
            ([name]) => !/authorization|cookie|token|api.?key|secret/i.test(name)
          )
        )
      current = next
      continue
    }
    return {
      statusCode: response.statusCode,
      ok: response.statusCode >= 200 && response.statusCode < 300,
      headers: normalized,
      body: response.body,
      finalUrl: current,
      proxyMode: 'system'
    }
  }
  throw new Error('下载地址重定向次数过多')
}
export async function disposeResponseBody(body: unknown): Promise<void> {
  ;(body as { destroy?: () => void })?.destroy?.()
}
export async function readDiagnosticNodeResponse(
  body: Readable
): Promise<{ text: string; truncated: boolean; timedOut: boolean; incomplete: boolean }> {
  let size = 0,
    truncated = false,
    timedOut = false
  const pieces: Buffer[] = []
  const timer = setTimeout(() => {
    timedOut = true
    body.destroy()
  }, 3000)
  try {
    for await (const chunk of body) {
      const buffer = Buffer.from(chunk)
      pieces.push(buffer.subarray(0, Math.max(0, 8192 - size)))
      size += buffer.length
      if (size >= 8192) {
        truncated = true
        body.destroy()
        break
      }
    }
  } catch {
  } finally {
    clearTimeout(timer)
  }
  return { text: Buffer.concat(pieces).toString('utf8'), truncated, timedOut, incomplete: timedOut }
}
