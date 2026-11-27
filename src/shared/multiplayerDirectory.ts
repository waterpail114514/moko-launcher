import type { PublicRoom } from './types'

export const catalogBase = 'https://mmdesktop.cn-nb1.rains3.com/'
export const directoryConfigKey = 'moko/directory.json'
export const serverIndexKey = 'moko/servers/index.json'
export const roomLeaseMs = 65_000
export const roomHeartbeatMs = 20_000
export const roomCodePattern = /^U\/[0-9A-HJ-NP-Z]{4}(?:-[0-9A-HJ-NP-Z]{4}){3}$/

export function parsePublicRoom(value: unknown): Omit<PublicRoom, 'expiresAt'> {
  if (!value || typeof value !== 'object') throw new Error('房间信息无效')
  const { code, name, minecraft, loader, players, releaseUrl, node } = value as Record<string, unknown>
  if (typeof code !== 'string' || !roomCodePattern.test(code) || typeof name !== 'string' || !name.trim() ||
      name.length > 60 || /[\x00-\x1f\x7f]/.test(name) || typeof minecraft !== 'string' ||
      !/^[\w.+-]{1,120}$/.test(minecraft) || !['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'].includes(String(loader)) ||
      !Number.isInteger(players) || Number(players) < 1 || Number(players) > 256)
    throw new Error('房间信息无效')
  let url: string | undefined
  if (releaseUrl !== undefined) {
    const parsed = typeof releaseUrl === 'string' && releaseUrl.length <= 2048 ? URL.parse(releaseUrl) : null
    if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('清单地址需要 HTTPS')
    url = parsed.href
  }
  let sharedNode: string | undefined
  if (node !== undefined) {
    const parsed = typeof node === 'string' && node.length <= 2048 ? URL.parse(node) : null
    if (!parsed || !['tcp:', 'udp:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) throw new Error('共享节点地址无效')
    sharedNode = parsed.href
  }
  return { code, name: name.trim(), minecraft, loader: loader as PublicRoom['loader'], players: Number(players), releaseUrl: url, ...(sharedNode ? {node:sharedNode} : {}) }
}
