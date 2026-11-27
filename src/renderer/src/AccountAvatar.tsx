import React, { useEffect, useRef, useState } from 'react'
import type { Account } from '../../shared/types'

export function skinUrl(account: Account): string | undefined {
  return account.skin ? `moko-skin://account/${account.id}/${account.skin.file}` : undefined
}

interface SkinImage {
  url: string
  image: CanvasImageSource
  height: number
}

let fallback: SkinImage | undefined
function defaultSkin(): SkinImage {
  if (fallback) return fallback
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const context = canvas.getContext('2d')!
  context.fillStyle = '#423d39'
  context.fillRect(0, 0, 32, 16)
  context.fillStyle = '#d8b39a'
  context.fillRect(0, 11, 32, 5)
  context.fillRect(9, 11, 6, 1)
  context.fillRect(40, 16, 16, 16)
  context.fillRect(32, 48, 16, 16)
  context.fillStyle = '#f4f0dd'
  context.fillRect(9, 12, 2, 1)
  context.fillRect(13, 12, 2, 1)
  context.fillStyle = '#397d79'
  context.fillRect(10, 12, 1, 1)
  context.fillRect(13, 12, 1, 1)
  context.fillRect(16, 16, 24, 16)
  context.fillStyle = '#455164'
  context.fillRect(0, 16, 16, 16)
  context.fillRect(16, 48, 16, 16)
  fallback = { url: canvas.toDataURL(), image: canvas, height: 64 }
  return fallback
}

export function useSkinImage(url?: string) {
  const [loaded, setLoaded] = useState<SkinImage>()
  useEffect(() => {
    if (!url) return
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => setLoaded({ url, image, height: image.naturalHeight })
    image.src = url
    return () => {
      image.onload = null
    }
  }, [url])
  const textured = !!loaded && loaded.url === url
  return { skin: textured ? loaded : defaultSkin(), textured }
}

export function AccountAvatar({
  account,
  source,
  refresh = true
}: {
  account: Account
  source?: string
  refresh?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null),
    { skin, textured } = useSkinImage(source ?? skinUrl(account))
  useEffect(() => {
    if (refresh && account.kind === 'microsoft' && !account.skin)
      void window.moko.invoke('account.skin.refresh', { id: account.id }).catch(() => {})
  }, [account.id, account.kind, account.skin?.file, refresh])
  useEffect(() => {
    const context = ref.current!.getContext('2d')!
    context.clearRect(0, 0, 8, 8)
    context.drawImage(skin.image, 8, 8, 8, 8, 0, 0, 8, 8)
    context.drawImage(skin.image, 40, 8, 8, 8, 0, 0, 8, 8)
  }, [skin])
  return (
    <canvas
      ref={ref}
      className="skin-avatar"
      width={8}
      height={8}
      data-skin={textured ? 'texture' : 'fallback'}
      aria-label="皮肤头像"
      role="img"
    />
  )
}
