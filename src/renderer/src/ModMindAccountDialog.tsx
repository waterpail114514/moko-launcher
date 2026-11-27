import { Check, ChevronRight, ExternalLink, Loader2, LogOut, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { ModMindAccount } from '../../shared/types'
import logo from '../../../assets/branding/moko-launcher-logo-v11-eyes.svg'
import { Overlay, type Run } from './MultiplayerDialogs'
import { ModMindAvatar } from './ModMindAvatar'

export function ModMindAccountDialog({
  account,
  run,
  close
}: {
  account?: ModMindAccount
  run: Run
  close: () => void
}) {
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const connected = account?.phase === 'connected'
  const waiting = account?.phase === 'waiting'
  const name = account?.name?.trim() || 'ModMind 用户'
  async function act(command: string) {
    setPending(command)
    setError('')
    try {
      await run(command)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setPending('')
    }
  }
  return (
    <Overlay title="ModMind 账号" size="compact" close={close}>
      <div className="mp-dialog-layout">
        <div className="mp-dialog-scroll mp-account-body" aria-busy={!!pending}>
          {connected ? (
            <div className="mp-account-profile">
              <ModMindAvatar account={account} />
              <div className="mp-account-identity">
                <h3 title={name}>{name}</h3>
                <span className="mp-account-connected">
                  <Check size={13} />
                  已登录 ModMind
                </span>
              </div>
            </div>
          ) : (
            <div className="mp-account-welcome">
              <div>
                <h3>和朋友一起玩</h3>
                <p>使用自己的作品，发布房间，管理服务器。</p>
              </div>
              <img src={logo} alt="" />
            </div>
          )}
          {(error || account?.error) && (
            <p className="mp-inline-error" role="alert">
              {error || account?.error}
            </p>
          )}
          {waiting ? (
            <div className="mp-account-waiting" role="status">
              <span className="mp-state-icon">
                <Loader2 size={21} className="spin" />
              </span>
              <div>
                <h3>等待完成登录</h3>
                <p>在系统浏览器完成登录，随后会自动返回。</p>
              </div>
            </div>
          ) : connected ? (
            <div className="mp-account-actions">
              {!account?.nativeLogin && (
                <button
                  type="button"
                  className="mp-action-row"
                  disabled={!!pending}
                  onClick={() => void act('modmind.login')}
                >
                  <span className="mp-action-icon">
                    <ExternalLink size={19} />
                  </span>
                  <span className="mp-action-copy">
                    <strong>连接作品库</strong>
                    <small>授权这台 Moko 设备使用你的作品</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              )}
              <button
                className="mp-action-row"
                disabled={!!pending}
                onClick={() => void act('modmind.refresh')}
              >
                <span className="mp-action-icon">
                  <RefreshCw size={19} className={pending === 'modmind.refresh' ? 'spin' : undefined} />
                </span>
                <span className="mp-action-copy">
                  <strong>{pending === 'modmind.refresh' ? '正在刷新…' : '刷新账号'}</strong>
                  <small>更新当前登录状态</small>
                </span>
                <ChevronRight size={16} />
              </button>
              <button
                className="mp-action-row"
                disabled={!!pending}
                onClick={() => void act('modmind.logout')}
              >
                <span className="mp-action-icon">
                  {pending === 'modmind.logout' ? (
                    <Loader2 size={19} className="spin" />
                  ) : (
                    <LogOut size={19} />
                  )}
                </span>
                <span className="mp-action-copy">
                  <strong>退出登录</strong>
                  <small>在这台设备上退出 ModMind</small>
                </span>
                <ChevronRight size={16} />
              </button>
            </div>
          ) : null}
        </div>
        {!connected && (
          <footer className="mp-dialog-footer mp-account-footer">
            {waiting && (
              <button className="button" disabled={!!pending} onClick={() => void act('modmind.logout')}>
                取消登录
              </button>
            )}
            <button
              className="button primary"
              disabled={!!pending}
              onClick={() => void act(waiting ? 'modmind.openLogin' : 'modmind.login')}
            >
              {pending ? <Loader2 size={16} className="spin" /> : <ExternalLink size={16} />}
              {waiting ? '返回登录网页' : '使用 ModMind 登录'}
            </button>
          </footer>
        )}
      </div>
    </Overlay>
  )
}
