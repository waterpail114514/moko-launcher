import { BrowserWindow, nativeImage } from 'electron'
import type { ImageCodec } from './artwork'
import { skinDimensions } from './accountSkins'

// Chromium decodes WebP; nativeImage on Windows supports PNG and JPEG.
async function decodeWebp(base64: string, width: number, height: number) {
  const image = new Image()
  image.src = `data:image/webp;base64,${base64}`
  await image.decode()
  const w = image.naturalWidth,
    h = image.naturalHeight
  if (!w || !h || w * h > 40_000_000) throw new Error('Invalid image dimensions')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const cropWidth = Math.min(w, (h * width) / height),
    cropHeight = Math.min(h, (w * height) / width),
    context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(
    image,
    (w - cropWidth) / 2,
    (h - cropHeight) / 2,
    cropWidth,
    cropHeight,
    0,
    0,
    width,
    height
  )
  return canvas.toDataURL('image/png').split(',')[1]
}

export const normalizeImage: ImageCodec = async (bytes, slot) => {
  const width = slot === 'cover' ? 1280 : 256,
    height = slot === 'cover' ? 640 : 256
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    const decoder = new BrowserWindow({
      show: false,
      width: 1,
      height: 1,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        (async () => {
          await decoder.loadURL(
            'data:text/html,' +
              encodeURIComponent(
                '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:">'
              )
          )
          const png = await decoder.webContents.executeJavaScript(
            `(${decodeWebp.toString()})(${JSON.stringify(bytes.toString('base64'))},${width},${height})`
          )
          return Buffer.from(png, 'base64')
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Image decoding timed out')), 10000)
        })
      ])
    } catch {
      throw new Error('图片无法读取或分辨率过大，请选择其他图片')
    } finally {
      clearTimeout(timer)
      if (!decoder.isDestroyed()) decoder.destroy()
    }
  }
  const image = nativeImage.createFromBuffer(bytes),
    size = image.getSize()
  if (image.isEmpty() || !size.width || !size.height || size.width * size.height > 40_000_000)
    throw new Error('图片无法读取或分辨率过大，请选择其他图片')
  const cropWidth = Math.max(1, Math.min(size.width, Math.round((size.height * width) / height))),
    cropHeight = Math.max(1, Math.min(size.height, Math.round((size.width * height) / width)))
  return image
    .crop({
      x: Math.floor((size.width - cropWidth) / 2),
      y: Math.floor((size.height - cropHeight) / 2),
      width: cropWidth,
      height: cropHeight
    })
    .resize({ width, height, quality: 'best' })
    .toPNG()
}

export function normalizeSkin(bytes: Buffer): Buffer {
  const expected = skinDimensions(bytes),
    image = nativeImage.createFromBuffer(bytes),
    size = image.getSize()
  if (image.isEmpty() || size.width !== expected.width || size.height !== expected.height)
    throw new Error('皮肤 PNG 无法读取，请选择其他文件')
  return image.toPNG()
}
