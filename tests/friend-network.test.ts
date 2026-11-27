import { expect, it } from 'vitest'
import { friendConnectionError, hasDiscoveryPeer, redactFriendLog } from '../src/main/friendNetwork'
import { parseInvitation } from '../src/main/friendRooms'

it('解析经过 URL 编码的邀请，完整保留房间码', () => {
  expect(parseInvitation('mokolauncher://join-room?code=U%2FABCD-1234-EFGH-5678')).toEqual({ code: 'U/ABCD-1234-EFGH-5678' })
})

it('仅有本机节点时继续准备，真正握手成功后才允许房主分享', () => {
  expect(hasDiscoveryPeer([{ cost: 'Local', hostname: 'host' }])).toBe(false)
  expect(hasDiscoveryPeer([{ cost: 'Local' }, { cost: 'p2p', hostname: 'PublicServer_test' }])).toBe(true)
  expect(hasDiscoveryPeer(null)).toBe(false)
  expect(hasDiscoveryPeer({ cost: 'p2p' })).toBe(false)
})

it('根据真实组件日志区分公共节点、发现房主与直连失败', () => {
  const missing = '[RoomExperiment]: Cannot find scaffolding server.'
  expect(friendConnectionError(0, missing + '\nwait handshake error')).toContain('公共联机节点连接失败')
  expect(friendConnectionError(0, missing + '\nadd new peer conn in foreign network client')).toContain('暂未发现房主')
  expect(friendConnectionError(0, '[RoomExperiment]: Scaffolding Server is at 10.144.144.1:12345')).toContain('已发现房主')
  expect(friendConnectionError(4, '')).toBe('房主已关闭世界')
  expect(friendConnectionError(undefined, '')).toBe('联机中断，请重新连接')
})

it('本地诊断隐藏邀请凭据，保留节点连接错误', () => {
  const log = '[State] U/SUPC-LAQD-5G66-EGL2\n["--network-name", "scaffolding-mc-SUPC-LAQD", "--network-secret", "5G66-EGL2"]\nnetwork_secret = "5G66-EGL2"\nnetwork_secret: Some("5G66-EGL2")\nconnect to peer error tcp://public.easytier.top:11010'
  const clean = redactFriendLog(log)
  expect(clean).not.toContain('SUPC-LAQD')
  expect(clean).not.toContain('5G66-EGL2')
  expect(clean).toContain('connect to peer error tcp://public.easytier.top:11010')
})
