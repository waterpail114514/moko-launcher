import { randomBytes } from 'node:crypto'
import { catalogBase, parsePublicRoom, roomHeartbeatMs, serverIndexKey } from '../shared/multiplayerDirectory'
import { roomIndexKey } from '../shared/directoryProtocol'
import type { OnlineDirectory, PublicRoom } from '../shared/types'
import { parseServerCard } from '../shared/multiplayerSchema'
import { BucketTransport, directoryJson } from './bucketTransport'

export class MultiplayerDirectory {
  status?: 'publishing' | 'listed' | 'retrying'
  private lease?: {
    id: string
    sequence: number
    read: () => Omit<PublicRoom, 'expiresAt'> | undefined
    controller: AbortController
  }
  private timer?: NodeJS.Timeout
  private pending?: Promise<void>
  private cached: OnlineDirectory = {
    rooms: [],
    servers: [],
    roomsAvailable: false,
    serversAvailable: false,
    publishingAvailable: false
  }
  constructor(
    private changed: () => void,
    readonly transport: BucketTransport
  ) {}
  async list(rooms: boolean): Promise<OnlineDirectory> {
    const available = await this.transport.available()
    const result: OnlineDirectory = {
      ...this.cached,
      publishingAvailable: available,
      rooms: this.cached.rooms.filter((x) => x.expiresAt > Date.now())
    }
    try {
      const data = await directoryJson(new URL(rooms ? roomIndexKey : serverIndexKey, catalogBase).href)
      if (data.schemaVersion !== 1) throw new Error('目录版本无效')
      if (rooms) {
        if (!Array.isArray(data.rooms) || data.rooms.length > 1000) throw new Error('房间目录无效')
        result.rooms = data.rooms.flatMap((entry: PublicRoom) => {
          try {
            if (
              !Number.isSafeInteger(entry.expiresAt) ||
              entry.expiresAt <= Date.now() ||
              entry.expiresAt > Date.now() + 120_000
            )
              return []
            return [{ ...parsePublicRoom(entry), expiresAt: entry.expiresAt }]
          } catch {
            return []
          }
        })
        result.roomsAvailable = true
      } else {
        if (!Array.isArray(data.servers) || data.servers.length > 300) throw new Error('服务器目录无效')
        result.servers = data.servers.flatMap((entry: unknown) => {
          try {
            const card = parseServerCard(entry)
            if (!/^[a-f0-9-]{36}$/.test(card.id)) return []
            return [{ card, url: new URL(`moko/servers/${card.id}.json`, catalogBase).href }]
          } catch {
            return []
          }
        })
        result.serversAvailable = true
      }
      result.stale = false
    } catch {
      result.stale = true
    }
    this.cached = result
    return structuredClone(result)
  }
  start(read: () => Omit<PublicRoom, 'expiresAt'> | undefined) {
    if (this.lease) throw new Error('房间已经公开')
    const lease = {
      id: randomBytes(32).toString('hex'),
      sequence: 0,
      read,
      controller: new AbortController()
    }
    this.lease = lease
    this.set('publishing')
    this.schedule(lease)
  }
  private schedule(lease: NonNullable<MultiplayerDirectory['lease']>, wait = 0) {
    this.timer = setTimeout(() => {
      const room = lease.read()
      if (!room) {
        void this.stop()
        return
      }
      this.pending = (async () => {
        try {
          await this.transport.execute(
            'rooms.put',
            { id: lease.id, sequence: ++lease.sequence, room },
            lease.controller.signal
          )
          if (this.lease === lease) this.set('listed')
        } catch {
          if (this.lease === lease) this.set('retrying')
        }
        if (this.lease === lease) this.schedule(lease, roomHeartbeatMs)
      })()
    }, wait)
    this.timer.unref()
  }
  async stop() {
    const lease = this.lease
    if (!lease) return
    this.lease = undefined
    clearTimeout(this.timer)
    lease.controller.abort()
    this.set(undefined)
    await this.pending
    await this.transport
      .execute('rooms.stop', { id: lease.id, sequence: ++lease.sequence }, AbortSignal.timeout(8000))
      .catch(() => {})
  }
  private set(value: MultiplayerDirectory['status']) {
    if (this.status !== value) {
      this.status = value
      this.changed()
    }
  }
}
