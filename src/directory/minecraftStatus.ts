import { createConnection, isIP } from 'node:net'
import { lookup, resolveSrv } from 'node:dns/promises'
import { serverAddress } from '../shared/multiplayerSchema'

// Only public server status traffic leaves the directory operator. DNS is resolved once, then pinned.
export function publicIp(address: string): boolean {
  const family = isIP(address)
  if (family === 4) {
    const [a, b] = address.split('.').map(Number)
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19))
    )
  }
  // Public IPv6 unicast (also excludes IPv4-mapped, loopback, ULA, link-local and multicast).
  return (
    family === 6 &&
    /^[23][0-9a-f]{0,3}:/i.test(address) &&
    !/^2001:(?:0:|db8:)/i.test(address) &&
    !/^2002:/i.test(address)
  )
}
export function encodeVarInt(value: number): Buffer {
  const bytes: number[] = []
  do {
    let b = value & 127
    value >>>= 7
    if (value) b |= 128
    bytes.push(b)
  } while (value)
  return Buffer.from(bytes)
}
function varInt(buffer: Buffer, start = 0): { value: number; end: number } | undefined {
  let value = 0
  for (let i = 0; i < 5; i++) {
    if (start + i >= buffer.length) return
    const b = buffer[start + i]
    value |= (b & 127) << (7 * i)
    if (!(b & 128)) {
      if (value < 0) throw new Error('服务器状态长度无效')
      return { value, end: start + i + 1 }
    }
  }
  throw new Error('服务器状态长度无效')
}
const packet = (body: Buffer) => Buffer.concat([encodeVarInt(body.length), body])
function text(value: unknown, depth = 0): string {
  if (depth > 10) return ''
  if (typeof value === 'string') return value.slice(0, 8192)
  if (Array.isArray(value))
    return value
      .slice(0, 100)
      .map((item) => text(item, depth + 1))
      .join('')
      .slice(0, 8192)
  if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>
    return (text(v.text, depth + 1) + text(v.extra, depth + 1)).slice(0, 8192)
  }
  return ''
}

export async function minecraftStatus(
  address: string,
  options: { allowLocal?: boolean; timeoutMs?: number } = {}
) {
  const parsed = serverAddress(address)
  let host = parsed.host,
    port = parsed.port ?? 25565
  if (!parsed.port && !isIP(host)) {
    const records = await Promise.race([
      resolveSrv('_minecraft._tcp.' + host),
      new Promise<never>((_, reject) => {
        const t = setTimeout(() => reject(new Error('DNS 查询超时')), 3000)
        t.unref()
      })
    ]).catch(() => [])
    const record = records.sort((a, b) => a.priority - b.priority)[0]
    if (record) {
      host = record.name
      port = record.port
    }
  }
  const records = await Promise.race([
    lookup(host, { all: true }),
    new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new Error('DNS 查询超时')), 3000)
      t.unref()
    })
  ])
  if (!records.length || (!options.allowLocal && records.some((item) => !publicIp(item.address))))
    throw new Error('认领需要可从公网访问的服务器地址')
  const target = records[0]
  return new Promise<{ motd: string; version?: string }>((resolve, reject) => {
    const socket = createConnection({ host: target.address, port, family: target.family })
    let received = Buffer.alloc(0),
      settled = false
    const timer = setTimeout(
      () => done(new Error('服务器响应超时，请检查地址、端口和状态查询设置')),
      options.timeoutMs ?? 5000
    )
    function done(error?: Error, result?: { motd: string; version?: string }) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      error ? reject(error) : resolve(result!)
    }
    socket.once('error', () => done(new Error('暂时连不上服务器，请检查地址和端口')))
    socket.once('end', () => done(new Error('服务器未返回状态信息')))
    socket.once('connect', () => {
      const hostname = Buffer.from(parsed.host),
        serverPort = Buffer.alloc(2)
      serverPort.writeUInt16BE(port)
      socket.write(
        Buffer.concat([
          packet(
            Buffer.concat([
              Buffer.from([0]),
              encodeVarInt(-1),
              encodeVarInt(hostname.length),
              hostname,
              serverPort,
              Buffer.from([1])
            ])
          ),
          Buffer.from([1, 0])
        ])
      )
    })
    socket.on('data', (chunk) => {
      try {
        received = Buffer.concat([received, chunk])
        if (received.length > 128 * 1024) throw new Error('服务器状态数据过大')
        const length = varInt(received)
        if (!length) return
        if (length.value > 128 * 1024) throw new Error('服务器状态数据过大')
        if (received.length < length.end + length.value) return
        const body = received.subarray(length.end, length.end + length.value),
          type = varInt(body)
        if (!type || type.value !== 0) throw new Error('服务器状态格式无效')
        const bytes = varInt(body, type.end)
        if (!bytes || bytes.end + bytes.value !== body.length) throw new Error('服务器状态格式无效')
        const status = JSON.parse(body.subarray(bytes.end).toString('utf8'))
        done(undefined, {
          motd: text(status.description).replace(/§[0-9a-fk-or]/gi, ''),
          version: typeof status.version?.name === 'string' ? status.version.name.slice(0, 120) : undefined
        })
      } catch (error) {
        done(error instanceof Error ? error : new Error('服务器状态格式无效'))
      }
    })
  })
}
