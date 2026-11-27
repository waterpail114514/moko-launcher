import { useEffect, useState } from 'react'
import type { ModMindAccount } from '../../shared/types'

export function ModMindAvatar({ account }: { account?: ModMindAccount }) {
  const [failed, setFailed] = useState('')
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    setFailed('')
    setNow(Date.now())
    const refresh = () => setNow(Date.now())
    const timer = setInterval(refresh, 30_000)
    const expires = Date.parse(account?.helperExpiresAt ?? '') - Date.now()
    const expiryTimer = expires > 0 && expires < 2147483647 ? setTimeout(refresh, expires + 1) : undefined
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      clearTimeout(expiryTimer)
      window.removeEventListener('focus', refresh)
    }
  }, [account?.accountId, account?.avatarUrl, account?.avatarFrameUrl, account?.helperExpiresAt])
  const frame = account?.avatarFrameUrl && Date.parse(account.helperExpiresAt ?? '') > now
  return (
    <span className="mm-avatar" aria-hidden="true">
      {account?.avatarUrl && failed !== account.avatarUrl ? (
        <img
          className="mm-avatar-image"
          src={account.avatarUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(account.avatarUrl!)}
        />
      ) : (
        <span>{Array.from(account?.name?.trim() || 'M')[0].toLocaleUpperCase()}</span>
      )}
      {frame && (
        <img
          key={account.avatarFrameUrl}
          className="mm-avatar-frame"
          src={account.avatarFrameUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={(event) => {
            event.currentTarget.style.display = 'none'
          }}
        />
      )}
    </span>
  )
}
