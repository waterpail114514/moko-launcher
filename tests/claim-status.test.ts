import { afterEach, expect, it } from 'vitest'
import { createServer, type Server } from 'node:net'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { encodeVarInt, minecraftStatus, publicIp } from '../src/directory/minecraftStatus'
import { createClaimHelper } from '../src/main/claimHelper'
import { walkZip, readEntry } from '../src/main/archive'
const roots: string[] = [],
  servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const root of roots.splice(0)) {
    if (!path.basename(root).startsWith('moko-claim-test-')) throw new Error('cleanup scope')
    await fs.rm(root, { recursive: true, force: true })
  }
})
async function endpoint(respond: (socket: import('node:net').Socket) => void) {
  const server = createServer((socket) => socket.once('data', () => respond(socket)))
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return '127.0.0.1:' + (server.address() as import('node:net').AddressInfo).port
}
it('通过实际 TCP 状态查询读取分段数据和富文本 MOTD，默认拒绝本机地址', async () => {
  const marker = 'moko-claim:' + randomBytes(32).toString('hex')
  const address = await endpoint((socket) => {
    const data = Buffer.from(
      JSON.stringify({
        description: { text: '§aWelcome ', extra: [{ text: marker }] },
        version: { name: '1.21.1' }
      })
    )
    const body = Buffer.concat([Buffer.from([0]), encodeVarInt(data.length), data]),
      packet = Buffer.concat([encodeVarInt(body.length), body])
    socket.write(packet.subarray(0, 2))
    setTimeout(() => socket.end(packet.subarray(2)), 10)
  })
  await expect(minecraftStatus(address)).rejects.toThrow('公网')
  expect(await minecraftStatus(address, { allowLocal: true })).toEqual({
    motd: 'Welcome ' + marker,
    version: '1.21.1'
  })
})
it('限制状态响应长度，拒绝回环、内网和映射 IPv6 地址', async () => {
  const address = await endpoint((socket) => socket.end(encodeVarInt(200000)))
  await expect(minecraftStatus(address, { allowLocal: true })).rejects.toThrow('过大')
  for (const ip of [
    '127.0.0.1',
    '10.1.2.3',
    '100.64.1.2',
    '172.20.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '::1',
    '::ffff:127.0.0.1',
    'fd00::1'
  ])
    expect(publicIp(ip)).toBe(false)
  expect(publicIp('1.1.1.1')).toBe(true)
  expect(publicIp('2606:4700:4700::1111')).toBe(true)
})
it('生成可部署的插件 JAR，携带当前挑战和过期时间，过期记录不可导出', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-claim-test-'))
  roots.push(root)
  const claim = {
    claimId: randomBytes(32).toString('hex'),
    challenge: 'moko-claim:' + randomBytes(32).toString('hex'),
    address: 'example.org',
    expiresAt: Date.now() + 600000
  }
  const destination = path.join(root, 'MokoClaim.jar')
  await createClaimHelper(claim, destination, path.resolve('assets/runtime/moko-claim-helper.jar'))
  const files = new Map<string, Buffer>()
  await walkZip(destination, async (zip, entry) => {
    files.set(entry.fileName, await readEntry(zip, entry, 128 * 1024))
  })
  expect(files.get('plugin.yml')?.toString()).toContain('main: dev.modmind.moko.MokoClaim')
  expect(files.has('dev/modmind/moko/MokoClaim.class')).toBe(true)
  expect(files.get('moko-claim.properties')?.toString()).toContain(claim.challenge)
  await expect(
    createClaimHelper(
      { ...claim, expiresAt: Date.now() - 1 },
      destination,
      path.resolve('assets/runtime/moko-claim-helper.jar')
    )
  ).rejects.toThrow('过期')
})
