import { expect, it } from 'vitest'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { generateKeyPairSync } from 'node:crypto'
import { BucketTransport } from '../src/main/bucketTransport'
import { requestFetch } from '../src/main/network'
import type { ModMindAccounts } from '../src/main/modmindAccount'
import { directoryMaxBytes, inboxPrefix } from '../src/shared/directoryProtocol'

it('通过实际网络适配器上传加密 multipart 表单并读取对应回执', async () => {
  let uploaded = '',
    contentType = '',
    id = ''
  const server = createServer(async (request, response) => {
    contentType = request.headers['content-type'] ?? ''
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    uploaded = Buffer.concat(chunks).toString('utf8')
    id = /moko\/inbox\/([a-f0-9]{64})\.json/.exec(uploaded)?.[1] ?? ''
    response.writeHead(204).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = (server.address() as { port: number }).port
  const cookie = 'session=private-website-session'
  const account = {
    state: { phase: 'connected', accountId: '42' },
    directoryCredential: () => ({ accountId: '42', sessionCookie: cookie })
  } as unknown as ModMindAccounts
  const pair = generateKeyPairSync('x25519'),
    now = Date.now()
  const config = {
    schemaVersion: 1,
    mode: 'bucket',
    publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
    updatedAt: now,
    expiresAt: now + 90000,
    upload: {
      url: 'https://cn-nb1.rains3.com/mmdesktop',
      maxBytes: directoryMaxBytes,
      fields: {
        key: inboxPrefix + '${filename}',
        'Content-Type': 'application/json',
        Policy: Buffer.from(
          JSON.stringify({
            expiration: new Date(now + 3600000).toISOString(),
            conditions: [
              ['starts-with', '$key', inboxPrefix],
              ['content-length-range', 1, directoryMaxBytes]
            ]
          })
        ).toString('base64')
      }
    }
  }
  const transport = new BucketTransport(
    account,
    async (url) => {
      if (url.endsWith('moko/directory.json')) return config
      expect(id).toMatch(/^[a-f0-9]{64}$/)
      expect(url).toContain(`/results/${id}.json`)
      return { schemaVersion: 1, id, ok: true, data: { published: true } }
    },
    async (_url, init) => requestFetch(`http://127.0.0.1:${port}/upload`, init)
  )
  try {
    expect(await transport.execute('release.publish', { releaseId: 'test' })).toEqual({ published: true })
    expect(contentType).toMatch(/^multipart\/form-data; boundary=/)
    expect(uploaded).toContain('name="file"')
    expect(uploaded).not.toContain(cookie)
    expect(uploaded).not.toContain('release.publish')
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
