export interface OfficialSkin {
  url: string
  model: 'classic' | 'slim'
}

export function officialSkinUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const url = URL.parse(value)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.hostname !== 'textures.minecraft.net' ||
    url.username ||
    url.password ||
    url.port ||
    !/^\/texture\/[a-f0-9]{32,128}$/.test(url.pathname)
  )
    return
  return `https://textures.minecraft.net${url.pathname}`
}

export function profileSkin(profile: { skins?: unknown }): OfficialSkin | undefined {
  if (!Array.isArray(profile?.skins)) return
  const active = profile.skins.find((skin) => skin?.state === 'ACTIVE')
  const url = officialSkinUrl(active?.url)
  if (url) return { url, model: active.variant === 'SLIM' ? 'slim' : 'classic' }
}
