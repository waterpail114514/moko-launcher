import yauzl from 'yauzl'
import yazl from 'yazl'
import { createWriteStream, promises as fs } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { within, noLinks } from './storage'
export interface ArchiveEntry {
  name: string
  size: number
}
export async function walkZip<T>(
  file: string,
  visit: (zip: yauzl.ZipFile, entry: yauzl.Entry) => Promise<T | void>
): Promise<void> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false }, (error, value) =>
      error ? reject(error) : resolve(value!)
    )
  )
  try {
    let count = 0,
      total = 0
    await new Promise<void>((resolve, reject) => {
      zip.on('error', reject)
      zip.on('end', resolve)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (++count > 40000 || (total += entry.uncompressedSize) > 4 * 1024 ** 3) {
          reject(new Error('压缩包展开超过安全限制'))
          return
        }
        if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) {
          reject(new Error('压缩包含符号链接'))
          return
        }
        if (entry.generalPurposeBitFlag & 1) {
          reject(new Error('请使用未加密的整合包'))
          return
        }
        Promise.resolve()
          .then(() => {
            within(path.resolve('.local/zip-check'), entry.fileName.replace(/\/$/, ''))
            return visit(zip, entry)
          })
          .then(() => zip.readEntry(), reject)
      })
      zip.readEntry()
    })
  } finally {
    zip.close()
  }
}
export function readEntry(zip: yauzl.ZipFile, entry: yauzl.Entry, limit = 8 * 1024 ** 2): Promise<Buffer> {
  if (entry.uncompressedSize > limit) return Promise.reject(new Error('压缩包元数据过大'))
  return new Promise((resolve, reject) =>
    zip.openReadStream(entry, (error, stream) => {
      if (error) {
        reject(error)
        return
      }
      const data: Buffer[] = []
      let size = 0
      stream!.on('data', (chunk) => {
        size += chunk.length
        if (size > limit) stream!.destroy(new Error('压缩包元数据超过限制'))
        else data.push(chunk)
      })
      stream!.on('error', reject)
      stream!.on('end', () => resolve(Buffer.concat(data)))
    })
  )
}
export async function zipJson(file: string, name: string): Promise<any | undefined> {
  let result: unknown
  await walkZip(file, async (zip, entry) => {
    if (entry.fileName === name) result = JSON.parse((await readEntry(zip, entry)).toString('utf8'))
  })
  return result
}
export async function extractZip(
  file: string,
  root: string,
  select: (name: string) => string | undefined = (name) => name,
  signal?: AbortSignal
): Promise<void> {
  await fs.mkdir(root, { recursive: true })
  await walkZip(file, async (zip, entry) => {
    signal?.throwIfAborted()
    const relative = select(entry.fileName)
    if (!relative) return
    const destination = within(root, relative.replace(/\/$/, ''))
    await noLinks(root, destination)
    if (entry.fileName.endsWith('/')) {
      await fs.mkdir(destination, { recursive: true })
      return
    }
    await fs.mkdir(path.dirname(destination), { recursive: true })
    const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) =>
      zip.openReadStream(entry, (e, value) => (e ? reject(e) : resolve(value!)))
    )
    const temporary = destination + '.moko-extract'
    try {
      await pipeline(stream, createWriteStream(temporary, { mode: 0o600 }), { signal })
      await fs.rename(temporary, destination)
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {})
    }
  })
}
export async function createZip(
  source: string,
  destination: string,
  include: (relative: string) => boolean = () => true,
  signal?: AbortSignal
): Promise<void> {
  const zip = new yazl.ZipFile()
  const scan = async (directory: string, prefix = '') => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      signal?.throwIfAborted()
      const relative = prefix + entry.name
      if (entry.isSymbolicLink()) throw new Error('备份目录包含符号链接，请先移除')
      if (!include(relative)) continue
      if (entry.isDirectory()) await scan(path.join(directory, entry.name), relative + '/')
      else if (entry.isFile()) zip.addFile(path.join(directory, entry.name), relative)
    }
  }
  await fs.mkdir(path.dirname(destination), { recursive: true })
  const temporary = destination + '.tmp'
  const writing = pipeline(zip.outputStream, createWriteStream(temporary), { signal })
  try {
    await scan(source)
    zip.end()
    await writing
    await fs.rename(temporary, destination)
  } catch (e) {
    ;(zip.outputStream as import('node:stream').Readable).destroy(e as Error)
    await writing.catch(() => {})
    throw e
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {})
  }
}
