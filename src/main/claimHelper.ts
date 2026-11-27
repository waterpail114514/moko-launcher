import { promises as fs, createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { ZipFile } from 'yazl'
import { walkZip, readEntry } from './archive'
import type { ServerClaim } from '../shared/types'

export async function createClaimHelper(claim: ServerClaim, destination: string, template: string) {
  if (
    !/^[a-f0-9]{64}$/.test(claim?.claimId) ||
    !/^moko-claim:[a-f0-9]{64}$/.test(claim.challenge) ||
    !Number.isSafeInteger(claim.expiresAt) ||
    claim.expiresAt <= Date.now() ||
    claim.expiresAt > Date.now() + 660000
  )
    throw new Error('校验已过期，请重新生成')
  if (!path.isAbsolute(destination) || !destination.toLowerCase().endsWith('.jar'))
    throw new Error('请选择 JAR 保存位置')
  const zip = new ZipFile(),
    temporary = destination + '.' + randomUUID() + '.tmp'
  const writing = pipeline(zip.outputStream, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }))
  void writing.catch(() => {})
  try {
    await walkZip(template, async (reader, entry) => {
      if (entry.fileName.endsWith('/') || entry.fileName === 'moko-claim.properties') return
      zip.addBuffer(await readEntry(reader, entry, 128 * 1024), entry.fileName)
    })
    zip.addBuffer(
      Buffer.from(`claimId=${claim.claimId}\nchallenge=${claim.challenge}\nexpiresAt=${claim.expiresAt}\n`),
      'moko-claim.properties'
    )
    zip.end()
    await writing
    await fs.rename(temporary, destination)
  } catch (error) {
    ;(zip.outputStream as import('node:stream').Readable).destroy(error as Error)
    await writing.catch(() => {})
    throw error
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {})
  }
  return { path: destination }
}
