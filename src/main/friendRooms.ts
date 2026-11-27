import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { FriendRoom } from '../shared/types'
import { noLinks } from './storage'
import { verifiedDownload } from './vendor/modmind/downloadService'
import { installToolDirectory, withToolInstallLock } from './vendor/modmind/managedToolInstall'
import { httpsUrl, serverAddress } from './serverRelease'
import { roomCodePattern } from '../shared/multiplayerDirectory'
import { friendConnectionError, friendDiscoveryNodes, hasDiscoveryPeer, readFriendLogs, redactFriendLog } from './friendNetwork'
import { enableFriendRelay } from './friendEngine'

const execute = promisify(execFile)
const version = '0.4.2'
const packages = {
  x64: ['x86_64', '07ebe139e3ca5f74576e58b1a96efe59abdfbe148d3f1a49bfdca8b6f70745f0'],
  arm64: ['arm64', 'acfab0a87a02dedc6dab7c05303186c8907f56f815548b693fb3324358da7d14']
} as const

export function parseInvitation(value: string): { code: string; releaseUrl?: string; node?: string } {
  const input = value.trim()
  const url = /^mokolauncher:\/\/join-room\?/i.test(input) ? new URL(input) : undefined
  const code = (url?.searchParams.get('code') ?? input).toUpperCase()
  if (!roomCodePattern.test(code)) throw new Error('请输入有效的陶瓦房间码或 Moko 邀请链接')
  const releaseUrl = url?.searchParams.get('release')
  const node = parseSharedNode(url?.searchParams.get('node') ?? '')
  return { code, ...(releaseUrl ? { releaseUrl: httpsUrl(releaseUrl) } : {}), ...(node ? { node } : {}) }
}

export function parseSharedNode(value: string): string | undefined {
  if (!value) return undefined
  const node = URL.parse(value)
  if (
    !node ||
    !['tcp:', 'udp:', 'https:'].includes(node.protocol) ||
    !node.hostname ||
    node.username ||
    node.password
  )
    throw new Error('共享节点需要 TCP、UDP 或 HTTPS 地址')
  return node.href
}

async function install(root: string, signal: AbortSignal, report: (detail: string) => void): Promise<string> {
  const bundle = packages[process.arch as keyof typeof packages]
  if (process.platform !== 'win32' || !bundle) throw new Error('好友联机当前支持 Windows x64 和 ARM64')
  const [arch, hash] = bundle
  const base = `terracotta-${version}-windows-${arch}`
  const exe = base + '.exe'
  const directory = path.join(root, 'tools', base)
  const archive = directory + '.tar.gz'
  await noLinks(root, directory)
  await noLinks(root, archive)
  return withToolInstallLock(directory, signal, async () => {
    if (
      await fs.access(path.join(directory, '.modmind-complete')).then(
        () => true,
        () => false
      )
    ) {
      await noLinks(root, path.join(directory, exe))
      return path.join(directory, exe)
    }
    await verifiedDownload.download({
      sources: [
        {
          id: 'terracotta',
          label: '陶瓦联机',
          url: `https://github.com/burningtnt/Terracotta/releases/download/v${version}/${base}-pkg.tar.gz`
        }
      ],
      destination: archive,
      expectedHash: { algorithm: 'sha256', value: hash },
      maxBytes: 30 * 1024 ** 2,
      resume: true,
      signal,
      trackActivity: false,
      onProgress: ({ downloaded, total }) =>
        report(`正在下载陶瓦联机${total ? ` ${Math.floor((downloaded / total) * 100)}%` : ''}`)
    })
    await installToolDirectory(
      directory,
      signal,
      async (stage) => {
        const target = path.join(stage, 'terracotta')
        await fs.mkdir(target)
        await execute(
          path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'),
          ['-xf', archive, '-C', target, exe, 'VCRUNTIME140.DLL'],
          { signal, windowsHide: true }
        )
        return target
      },
      [exe, 'VCRUNTIME140.DLL']
    )
    return path.join(directory, exe)
  })
}

export class FriendRooms {
  room?: FriendRoom
  private controller?: AbortController
  private operation?: Promise<void>
  private child?: ChildProcess
  private port?: number
  private game?: ChildProcess
  private relayAvailable = false
  private lastState?: string
  private lastError?: string

  constructor(
    private root: string,
    private changed: () => void
  ) {}

  assertAvailable(): void {
    if (this.operation || (this.room && this.room.phase !== 'error')) throw new Error('请先离开当前房间')
  }

  start(
    role: FriendRoom['role'],
    player: string,
    invitation?: string,
    releaseUrl?: string,
    game?: ChildProcess,
    node?: string
  ): void {
    this.assertAvailable()
    const invite = role === 'guest' ? parseInvitation(invitation ?? '') : undefined
    const release = invite?.releaseUrl ?? (releaseUrl ? httpsUrl(releaseUrl) : undefined)
    const shared = parseSharedNode(node ?? '') ?? invite?.node
    const controller = new AbortController()
    this.relayAvailable = false
    this.lastState = undefined
    this.lastError = undefined
    this.controller = controller
    this.watchGame(game)
    this.set({ role, phase: 'preparing', code: invite?.code, releaseUrl: release, node: shared })
    this.operation = this.run(controller.signal, player, invite?.code, shared)
      .catch((error: unknown) => {
        this.lastError = error instanceof Error ? error.message : String(error)
        if (!controller.signal.aborted && this.room)
          this.set({
            ...this.room,
            phase: 'error',
            error: error instanceof Error ? error.message : String(error)
          })
      })
      .finally(async () => {
        this.watchGame(undefined)
        await this.stopHelper()
        this.controller = undefined
        this.operation = undefined
        this.changed()
      })
    if (game && (game.exitCode !== null || game.signalCode !== null)) this.gameEnded()
  }

  attachGame(game: ChildProcess): void {
    if (this.room?.role !== 'guest' || this.room.phase !== 'ready') return
    this.watchGame(game)
    if (game.exitCode !== null || game.signalCode !== null) this.gameEnded()
  }

  private watchGame(game?: ChildProcess): void {
    this.game?.removeListener('exit', this.gameEnded)
    this.game?.removeListener('error', this.gameEnded)
    this.game = game
    game?.once('exit', this.gameEnded)
    game?.once('error', this.gameEnded)
  }

  private gameEnded = () => {
    void this.leave()
  }

  private set(room?: FriendRoom): void {
    if (JSON.stringify(this.room) === JSON.stringify(room)) return
    this.room = room
    this.changed()
  }

  private async run(signal: AbortSignal, player: string, code?: string, node?: string): Promise<void> {
    const exe = await install(this.root, signal, (detail) => {
      if (this.room) this.set({ ...this.room, error: detail })
    })
    signal.throwIfAborted()
    // Separate temp roots keep Terracotta's global lock away from other launchers.
    const temp = await fs.mkdtemp(path.join(tmpdir(), 'moko-room-'))
    try {
      const output = path.join(temp, 'port.json')
      const child = spawn(exe, ['--hmcl2', output], {
        cwd: path.dirname(exe),
        windowsHide: true,
        stdio: 'ignore',
        env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, MOKO_ALLOW_ROOM_RELAY: '1' }
      })
      this.child = child
      let failed: Error | undefined
      child.once('error', (error) => {
        failed = error
      })
      for (let tries = 0; tries < 60 && !this.port; tries++) {
        signal.throwIfAborted()
        if (failed || child.exitCode !== null) throw new Error('陶瓦联机启动失败', { cause: failed })
        const state = await fs
          .readFile(output, 'utf8')
          .then((raw) => JSON.parse(raw))
          .catch(() => null)
        if (Number.isInteger(state?.port) && state.port > 0 && state.port <= 65535) this.port = state.port
        else await delay(200, undefined, { signal })
      }
      if (!this.port) throw new Error('陶瓦联机启动超时')
      const meta = (await (await this.request('/meta', signal)).json()) as { version?: string }
      if (meta.version !== version) throw new Error('陶瓦联机组件版本不匹配')
      this.relayAvailable = await enableFriendRelay(temp)
      const params = new URLSearchParams({ player })
      if (code) params.set('room', code)
      for (const shared of node ? [node] : friendDiscoveryNodes) params.append('public_nodes', shared)
      await this.request(`/state/${code ? 'guesting' : 'scanning'}?${params}`, signal)
      let connectingSince = Date.now()
      let failures = 0
      let verifiedHost = false
      let discoveryReady = false
      let discoveryCheckAt = 0
      let peerCheckAt = 0
      let transport: FriendRoom['transport']
      while (!signal.aborted) {
        let state
        try {
          state = (await (await this.request('/state', signal)).json()) as {
            state: string
            room?: string
            url?: string
            type?: number
            difficulty?: string
            profiles?: { name?: string }[]
          }
          failures = 0
          this.lastState = state.state
        } catch (error) {
          signal.throwIfAborted()
          if (child.exitCode !== null || ++failures >= 3) throw error
          await delay(650, undefined, { signal })
          continue
        }
        if (state.state === 'exception') {
          const logs = await readFriendLogs(temp)
          throw new Error(friendConnectionError(state.type, logs.application + '\n' + logs.network))
        }
        if (state.state === 'waiting') throw new Error('房间已结束')
        let phase: FriendRoom['phase'] = state.state.endsWith('-ok')
          ? 'ready'
          : state.state === 'host-scanning'
            ? 'scanning'
            : 'connecting'
        if (state.state === 'host-ok' && !verifiedHost) {
          await this.verifyHostPort(temp, state.room, signal)
          verifiedHost = true
        }
        if (state.state === 'host-ok' && !discoveryReady) {
          if (Date.now() - discoveryCheckAt > 1500) {
            discoveryCheckAt = Date.now()
            discoveryReady = await this.discoveryConnected(temp, signal)
          }
          if (!discoveryReady) phase = 'connecting'
        }
        if (phase !== 'connecting') connectingSince = Date.now()
        if (phase === 'connecting' && Date.now() - connectingSince > (code ? 120000 : 45000)) {
          const logs = await readFriendLogs(temp)
          throw new Error(code ? friendConnectionError(0, logs.application + '\n' + logs.network) : '公共联机节点尚未连通，请检查网络或更换共享节点后重新开房')
        }
        if (code && phase === 'ready' && Date.now() - peerCheckAt > 5000) {
          peerCheckAt = Date.now()
          const peers = await this.networkPeers(temp, signal)
          const host = peers.find((peer) => peer.hostname?.startsWith('scaffolding-mc-server-') && peer.cost !== 'Local')
          transport = host?.cost === 'p2p' ? 'direct' : host?.cost?.startsWith('relay') ? 'relay' : undefined
        }
        const address = state.url ? serverAddress(state.url) : undefined
        if (address && address.host !== '127.0.0.1') throw new Error('联机组件返回了无效的本机地址')
        if (this.room)
          this.set({
            role: this.room.role,
            phase,
            code: this.room.role === 'host' && !discoveryReady ? undefined : state.room ?? this.room.code,
            releaseUrl: this.room.releaseUrl,
            node: this.room.node,
            address: address?.value,
            members: state.profiles?.map((profile) => profile.name ?? '').filter(Boolean),
            transport,
            error: state.state === 'host-ok' && !discoveryReady ? '世界已开放，正在连接公共联机节点…'
              : state.state === 'guest-starting' ? state.difficulty && state.difficulty !== 'UNKNOWN'
                ? '已找到房主，正在建立联机通道…' : '正在寻找房主…' : undefined
          })
        await delay(650, undefined, { signal })
      }
    } catch (error) {
      this.lastError = signal.aborted ? '连接已取消' : error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      await this.stopHelper()
      await this.saveDiagnostics(temp).catch(() => {})
      await fs.rm(temp, { recursive: true, force: true }).catch(() => {})
    }
  }

  private async networkPeers(temp: string, signal: AbortSignal): Promise<{ hostname?: string; cost?: string }[]> {
    const logs = await readFriendLogs(temp)
    const port = /Starting easytier: .*rpc=(\d+)/.exec(logs.application)?.[1]
    if (!port || !logs.directory) return []
    const cli = path.join(logs.directory, 'embedded-easytier', 'easytier-cli.exe')
    try {
      const { stdout } = await execute(cli, ['-p', '127.0.0.1:' + port, '-o', 'json', 'peer', 'list'], {
        signal, timeout: 2500, windowsHide: true, maxBuffer: 256 * 1024
      })
      const peers: unknown = JSON.parse(stdout)
      return Array.isArray(peers) ? peers.filter((peer) => peer && typeof peer === 'object') : []
    } catch {
      signal.throwIfAborted()
      return []
    }
  }

  private async discoveryConnected(temp: string, signal: AbortSignal): Promise<boolean> {
    return hasDiscoveryPeer(await this.networkPeers(temp, signal))
  }

  private async saveDiagnostics(temp: string): Promise<void> {
    const logs = await readFriendLogs(temp)
    const file = path.join(this.root, 'diagnostics', 'multiplayer', 'last-session.log')
    await noLinks(this.root, file)
    await fs.mkdir(path.dirname(file), { recursive: true })
    // One bounded local report; invitations and the room's network secret stay private.
    await fs.writeFile(file, redactFriendLog(
      `${new Date().toISOString()} Terracotta ${version}\nMoko relay fallback: ${this.relayAvailable}; last state: ${this.lastState ?? 'unknown'}; error: ${this.lastError ?? 'none'}\n${logs.application}\n${logs.network}`
    ), { mode: 0o600 })
  }

  private async verifyHostPort(temp: string, code: string | undefined, signal: AbortSignal): Promise<void> {
    const root = path.join(temp, 'terracotta')
    const logs = await fs.readdir(root, { withFileTypes: true })
    let port: number | undefined
    for (const log of logs) {
      if (!log.isDirectory()) continue
      const content = await fs.readFile(path.join(root, log.name, 'application.log'), 'utf8').catch(() => '')
      const match = /AppState::HostOk \{ code: "([A-Z0-9/\-]+)", port: (\d+)/.exec(content)
      if (match?.[1] === code && match?.[2]) port = Number(match[2])
    }
    if (!port || !this.game?.pid) throw new Error('无法核对开放的世界，请关闭房间后重新开放局域网')
    const netstat = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'netstat.exe')
    const { stdout } = await execute(netstat, ['-ano'], { signal, timeout: 5000, windowsHide: true })
    const belongsToGame = stdout.split(/\r?\n/).some((line) => {
      const [protocol, local, remote, , pid] = line.trim().split(/\s+/)
      return (
        protocol === 'TCP' &&
        local?.endsWith(':' + port) &&
        remote?.endsWith(':0') &&
        Number(pid) === this.game?.pid
      )
    })
    if (!belongsToGame) throw new Error('检测到其他局域网世界，请关闭它们，再用所选实例开放局域网')
  }

  private async request(route: string, signal: AbortSignal): Promise<Response> {
    const response = await fetch(`http://127.0.0.1:${this.port}${route}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
      redirect: 'error'
    })
    if (!response.ok) throw new Error('陶瓦联机无法完成操作，请检查房间码后重试')
    return response
  }

  private async stopHelper(): Promise<void> {
    const child = this.child
    const port = this.port
    this.child = undefined
    this.port = undefined
    if (!child?.pid || child.exitCode !== null) return
    if (port) {
      await fetch(`http://127.0.0.1:${port}/state/ide`, {
        signal: AbortSignal.timeout(1500),
        redirect: 'error'
      }).catch(() => {})
    }
    if (child.exitCode === null)
      await execute('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 4000
      }).catch(() => child.kill())
  }

  async leave(): Promise<void> {
    this.controller?.abort()
    this.set(undefined)
    await this.operation
  }
}
