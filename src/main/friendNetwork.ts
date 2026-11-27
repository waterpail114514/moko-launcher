import { promises as fs } from 'node:fs'
import path from 'node:path'

// Public endpoints published by their operator: https://info.qtet.cn/ and
// https://upt.jiali.yun/. Both were handshaken with Terracotta 0.4.2 on 2026-11-14.
export const friendDiscoveryNodes = ['tcp://225284.xyz:11010', 'tcp://us01.225284.xyz:11010'] as const

export function hasDiscoveryPeer(value: unknown): boolean {
  return Array.isArray(value) && value.some((peer) => peer?.cost === 'p2p')
}

async function tail(file: string, bytes = 128 * 1024): Promise<string> {
  const handle = await fs.open(file, 'r').catch(() => undefined)
  if (!handle) return ''
  try {
    const size = (await handle.stat()).size
    const buffer = Buffer.alloc(Math.min(size, bytes))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, Math.max(0, size - buffer.length))
    return buffer.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

export async function readFriendLogs(temp: string): Promise<{ application: string; network: string; directory?: string }> {
  const root = path.join(temp, 'terracotta')
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
  const name = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().at(-1)
  const directory = name ? path.join(root, name) : undefined
  return {
    directory,
    application: directory ? await tail(path.join(directory, 'application.log')) : '',
    network: await tail(path.join(temp, 'easytier.log'))
  }
}

export function friendConnectionError(type: number | undefined, log: string): string {
  if (type === 0) {
    if (log.includes('Cannot find scaffolding server.')) {
      const connected = /add new peer conn|new peer connection added/.test(log)
      if (!connected && /connect to peer error|handshake error|no valid connector url/.test(log))
        return '公共联机节点连接失败，请检查网络或更换共享节点后重试'
      return '暂未发现房主，请确认房间仍开启、双方使用相同的共享节点，再重新邀请'
    }
    if (log.includes('Scaffolding Server is at'))
      return '已发现房主，但联机通道未连通；请双方切换网络或暂停 VPN 后重试'
    return '未能连接房主，请确认房间仍开启后重试'
  }
  return [
    '',
    '与房主的连接已断开',
    '访客侧联机组件异常，请重新加入',
    '房主侧联机组件异常，请重新开房',
    '房主已关闭世界',
    '联机组件收到无效的房间响应'
  ][type ?? -1] || '联机中断，请重新连接'
}

export function redactFriendLog(log: string): string {
  return log
    .replace(/U\/[0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}/g, '[房间码]')
    .replace(/scaffolding-mc-[0-9A-Z]{4}-[0-9A-Z]{4}/g, 'scaffolding-mc-[房间]')
    .replace(/("--network-secret",\s*)"[^"]*"/g, '$1"[已隐藏]"')
    .replace(/(network_secret\s*=\s*)"[^"]*"/g, '$1"[已隐藏]"')
    .replace(/(network_secret:\s*Some\()"[^"]*"/g, '$1"[已隐藏]"')
}
