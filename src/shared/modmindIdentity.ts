/** Both the launcher and directory operator use the website's authenticated account response. */
export function modmindProfile(value: unknown): {
  accountId: string
  name: string
  avatarUrl?: string
  avatarFrameUrl?: string
  helperExpiresAt?: string
} {
  const envelope = value as { success?: boolean; data?: Record<string, unknown> }
  if (envelope?.success !== true || !envelope.data) throw new Error('ModMind 账号验证失败')
  const data = (envelope.data.user ?? envelope.data.account ?? envelope.data) as Record<string, unknown>
  const id = data.id ?? data.accountId ?? data.userId,
    name = data.username ?? data.displayName ?? data.name
  if (
    (typeof id !== 'string' && typeof id !== 'number') ||
    !String(id) ||
    String(id).length > 128 ||
    typeof name !== 'string' ||
    !name.trim()
  )
    throw new Error('ModMind 账号资料格式无效')
  const image = (value: unknown) => {
    if (typeof value !== 'string' || value.length > 4096) return undefined
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
    } catch {
      return undefined
    }
  }
  const avatarUrl = image(data.avatarUrl)
  const helperExpiresAt =
    typeof data.helperExpiresAt === 'string' && Date.parse(data.helperExpiresAt) > Date.now()
      ? data.helperExpiresAt
      : undefined
  const avatarFrameUrl = helperExpiresAt ? image(data.avatarFrameUrl) : undefined
  return {
    accountId: String(id),
    name: name.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 80),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(avatarFrameUrl ? { avatarFrameUrl } : {}),
    ...(helperExpiresAt ? { helperExpiresAt } : {})
  }
}
