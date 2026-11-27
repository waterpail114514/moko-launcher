import { createServer, type Server } from 'node:http'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { Account } from '../shared/types'
import type { AccountSkins } from './accountSkins'

export class OfflineSkin {
  private server?: Server
  private starting?: Promise<void>
  private root = ''
  private profiles = new Map<string, { account: Account; bytes: Buffer }>()
  private keys?: ReturnType<typeof generateKeyPairSync>
  constructor(
    private skins: AccountSkins,
    private agentPath: string
  ) {}
  private metadata() {
    this.keys ??= generateKeyPairSync('rsa', { modulusLength: 2048 })
    return {
      meta: {
        serverName: 'Moko Local Skins',
        implementationName: 'Moko Launcher',
        implementationVersion: '0.1.0',
        'feature.no_mojang_namespace': true,
        'feature.enable_profile_key': false
      },
      skinDomains: ['127.0.0.1'],
      signaturePublickey: this.keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
    }
  }
  private async start(): Promise<void> {
    if (this.server) return
    if (this.starting) return this.starting
    this.starting = (async () => {
      this.metadata()
      const secret = randomBytes(24).toString('hex'),
        server = createServer(async (req, res) => {
          const json = (status: number, value: unknown) => {
            res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            res.end(JSON.stringify(value))
          }
          if (
            req.headers.origin ||
            req.headers.host !== new URL(this.root).host ||
            !req.url?.startsWith('/' + secret + '/')
          ) {
            json(404, {})
            return
          }
          const pathname = req.url.slice(secret.length + 2).split('?')[0]
          if (req.method !== 'GET') {
            json(403, {
              error: 'ForbiddenOperationException',
              errorMessage: 'Local offline skin service only'
            })
            return
          }
          if (!pathname) {
            json(200, this.metadata())
            return
          }
          const profile = /^sessionserver\/session\/minecraft\/profile\/([a-f0-9]{32})$/.exec(pathname)
          if (profile) {
            const entry = this.profiles.get(profile[1])
            if (!entry) {
              res.writeHead(204)
              res.end()
              return
            }
            const texture = {
                timestamp: Date.now(),
                profileId: entry.account.uuid,
                profileName: entry.account.name,
                textures: {
                  SKIN: {
                    url: `${this.root}textures/${entry.account.skin!.file}`,
                    metadata: { model: entry.account.skin!.model === 'slim' ? 'slim' : 'default' }
                  }
                }
              },
              value = Buffer.from(JSON.stringify(texture)).toString('base64'),
              signature = sign('RSA-SHA1', Buffer.from(value), this.keys!.privateKey).toString('base64')
            json(200, {
              id: entry.account.uuid,
              name: entry.account.name,
              properties: [{ name: 'textures', value, signature }]
            })
            return
          }
          const texture = /^textures\/([a-f0-9]{64}\.png)$/.exec(pathname)
          if (texture) {
            const entry = [...this.profiles.values()].find((p) => p.account.skin?.file === texture[1])
            if (entry) {
              res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public,max-age=86400' })
              res.end(entry.bytes)
              return
            }
          }
          res.writeHead(204)
          res.end()
        })
      server.on('clientError', (_error, socket) => socket.destroy())
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      this.root = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/${secret}/`
      this.server = server
      server.unref()
    })().finally(() => {
      this.starting = undefined
    })
    return this.starting
  }
  async arguments(account: Account, dryRun = false): Promise<string[]> {
    if (account.kind !== 'offline' || account.skin?.source !== 'local') return []
    const bytes = await fs.readFile(this.agentPath)
    if (
      createHash('sha256').update(bytes).digest('hex') !==
      '9c7f4343e6c82034958ffb48c14a2cb0c85928be7283103ce17da00c6d5a7b10'
    )
      throw new Error('本地皮肤组件缺失或校验失败，请重新安装 Moko')
    const skin = await this.skins.read(account.id, account.skin.file)
    if (!dryRun) {
      await this.start()
      this.profiles.set(account.uuid, { account: structuredClone(account), bytes: skin })
    }
    return [
      `-javaagent:${this.agentPath}=${dryRun ? 'http://127.0.0.1:1/preview/' : this.root}`,
      '-Dauthlibinjector.side=client'
    ]
  }
  async close(): Promise<void> {
    await this.starting
    const server = this.server
    this.server = undefined
    this.profiles.clear()
    if (server)
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
  }
}
