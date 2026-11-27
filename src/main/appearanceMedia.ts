// Media range handling adapted from ModMind src/main/appearanceMedia.ts at
// 89b6fdc6f377e0fd188a94a9d1424e91e1c0950c (AGPL-3.0-only).
import { promises as fs, constants, createReadStream } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import path from 'node:path'
import { isBackgroundMediaFile, type BackgroundMedia } from '../shared/vendor/modmind/appTheme'
import { noLinks } from './storage'

const mediaTypes: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm'
}
export const backgroundExtensions = Object.keys(mediaTypes)
const maxBytes = 250 * 1024 * 1024

function mediaPath(root: string, file: string): string {
  if (!isBackgroundMediaFile(file)) throw new Error('背景文件名无效')
  return path.join(root, 'appearance-media', file)
}

export async function removeBackgroundMedia(root: string, file: string): Promise<void> {
  const target = mediaPath(root, file)
  await noLinks(root, target)
  await fs.rm(target, { force: true })
}

export async function importBackgroundMedia(source: string, root: string): Promise<BackgroundMedia> {
  const extension = path.extname(source).slice(1).toLowerCase()
  if (!Object.hasOwn(mediaTypes, extension))
    throw new Error('请选择 PNG、JPG、WebP、GIF 图片或 MP4、WebM 视频')
  const sourceStat = await fs.stat(source)
  if (!sourceStat.isFile() || !sourceStat.size || sourceStat.size > maxBytes)
    throw new Error('背景文件须在 250 MB 以内且不能为空')
  const file = `${randomUUID()}.${extension}`
  const target = mediaPath(root, file)
  await noLinks(root, target)
  await fs.mkdir(path.dirname(target), { recursive: true })
  try {
    await fs.copyFile(source, target, constants.COPYFILE_EXCL)
    const handle = await fs.open(target, 'r')
    try {
      const stat = await handle.stat()
      if (!stat.size || stat.size > maxBytes) throw new Error('背景文件须在 250 MB 以内且不能为空')
      const header = Buffer.alloc(12)
      await handle.read(header)
      const matches: Record<string, boolean> = {
        'image/png': header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
        'image/jpeg': header.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
        'image/webp': header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP',
        'image/gif': ['GIF87a', 'GIF89a'].includes(header.toString('ascii', 0, 6)),
        'video/mp4': header.toString('ascii', 4, 8) === 'ftyp',
        'video/webm': header.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'))
      }
      if (!matches[mediaTypes[extension]]) throw new Error('背景文件内容与格式不匹配')
    } finally {
      await handle.close()
    }
    return {
      file,
      name: path.basename(source),
      kind: mediaTypes[extension].startsWith('video/') ? 'video' : 'image'
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
      await removeBackgroundMedia(root, file).catch(() => {})
    throw error
  }
}

export async function serveBackgroundMedia(request: Request, root: string, file?: string): Promise<Response> {
  const url = new URL(request.url)
  if (!file || url.hostname !== 'background' || url.username || url.password || url.pathname !== `/${file}`)
    return new Response(null, { status: 404 })
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
  try {
    const target = mediaPath(root, file)
    await noLinks(root, target)
    const stat = await fs.stat(target)
    if (!stat.isFile() || !stat.size || stat.size > maxBytes) return new Response(null, { status: 404 })
    const headers = new Headers({
      'Content-Type': mediaTypes[path.extname(file).slice(1).toLowerCase()],
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    })
    let start = 0,
      end = stat.size - 1
    const range = request.headers.get('range')
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      const invalid = () =>
        new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } })
      if (!match || (!match[1] && !match[2])) return invalid()
      const offset = Number(match[1]),
        limit = Number(match[2])
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(limit)) return invalid()
      start = match[1] ? offset : Math.max(0, stat.size - limit)
      end = match[1] && match[2] ? Math.min(limit, end) : end
      if (start > end || start >= stat.size) return invalid()
      headers.set('Content-Range', `bytes ${start}-${end}/${stat.size}`)
    }
    headers.set('Content-Length', String(end - start + 1))
    const body =
      request.method === 'HEAD'
        ? null
        : (Readable.toWeb(createReadStream(target, { start, end })) as ReadableStream<Uint8Array>)
    return new Response(body, { status: range ? 206 : 200, headers })
  } catch {
    return new Response(null, { status: 404 })
  }
}
