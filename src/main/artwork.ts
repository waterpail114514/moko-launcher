import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Store, within, noLinks } from './storage'
import { requestFetch } from './network'

export type ArtworkSlot = 'cover' | 'icon'
export type ImageCodec = (bytes: Buffer, slot: ArtworkSlot | 'project') => Buffer | Promise<Buffer>
const maxBytes = 12 * 1024 ** 2
const filename = /^(cover|icon|project)-[a-f0-9]{64}\.png$/
function imageBytes(bytes: Buffer) {
  return (
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
  )
}
export class Artwork {
  constructor(
    private store: Store,
    private codec?: ImageCodec
  ) {}
  get enabled() {
    return Boolean(this.codec)
  }

  async set(id: string, slot: ArtworkSlot, source?: string) {
    this.store.instance(id)
    if (!['cover', 'icon'].includes(slot)) throw new Error('请选择封面或实例图标')
    if (!source) {
      await this.store.update((state) => {
        const item = state.instances.find((instance) => instance.id === id)!
        if (item.artwork) delete item.artwork[slot]
      })
      return
    }
    if (!path.isAbsolute(source) || !/\.(png|jpe?g|webp)$/i.test(source))
      throw new Error('请选择 PNG、JPG 或 WebP 图片')
    const stat = await fs.stat(source)
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('图片需要小于 12 MB')
    await this.save(id, slot, await fs.readFile(source))
  }

  async save(id: string, slot: ArtworkSlot | 'project', bytes: Buffer) {
    this.store.instance(id)
    if (bytes.length > maxBytes || !imageBytes(bytes))
      throw new Error('图片格式无效，请选择 PNG、JPG 或 WebP')
    if (!this.codec) throw new Error('图像解码器尚未就绪')
    const png = await this.codec(bytes, slot)
    if (
      !png.length ||
      png.length > maxBytes ||
      !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
      throw new Error('图片处理失败，请换一张图片')
    const name = `${slot}-${createHash('sha256').update(png).digest('hex')}.png`,
      directory = within(this.store.root, `instances/${id}/artwork`),
      file = within(directory, name),
      temporary = file + '.' + randomUUID() + '.tmp'
    await noLinks(this.store.root, file)
    await fs.mkdir(directory, { recursive: true })
    try {
      await fs.writeFile(temporary, png, { flag: 'wx' })
      await fs.rename(temporary, file)
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {})
    }
    await this.store.update((state) => {
      const item = state.instances.find((instance) => instance.id === id)!
      item.artwork = { ...item.artwork, [slot]: name }
    })
    return name
  }

  async read(id: string, name: string) {
    this.store.instance(id)
    if (!filename.test(name)) throw new Error('图片路径无效')
    const file = within(this.store.root, `instances/${id}/artwork/${name}`)
    await noLinks(this.store.root, file)
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('图片无效')
    return fs.readFile(file)
  }

  async project(id: string, url: string, signal?: AbortSignal) {
    if (!this.codec) return
    const target = new URL(url)
    if (
      target.protocol !== 'https:' ||
      !['cdn.modrinth.com', 'cdn-raw.modrinth.com'].includes(target.hostname) ||
      target.username ||
      target.password
    )
      throw new Error('项目图片地址无效')
    const response = await requestFetch(target.href, {
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(8000)])
    })
    if (!response.ok || !response.body) throw new Error('项目图片暂时不可用')
    const reader = response.body.getReader(),
      chunks: Buffer[] = []
    let length = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        length += value.length
        if (length > maxBytes) throw new Error('项目图片过大')
        chunks.push(Buffer.from(value))
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
    signal?.throwIfAborted()
    await this.save(id, 'project', Buffer.concat(chunks))
  }
}
