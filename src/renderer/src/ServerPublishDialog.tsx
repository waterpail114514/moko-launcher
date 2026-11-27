import { useEffect, useState } from 'react'
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Globe2,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  UserPlus
} from 'lucide-react'
import type { ManagedServer, SavedServer, ServerClaim, Snapshot } from '../../shared/types'
import { Overlay, type Run } from './MultiplayerDialogs'
import { runtimeLabel } from './MultiplayerCards'

const addressKey = (address: string) => address.toLowerCase().replace(/:25565$/, '')
export function ServerPublishDialog({
  saved,
  state,
  run,
  close,
  login
}: {
  saved: SavedServer
  state: Snapshot
  run: Run
  close: () => void
  login: () => void
}) {
  const [managed, setManaged] = useState<ManagedServer>()
  const [claim, setClaim] = useState<ServerClaim>()
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [failed, setFailed] = useState(false)
  const [invite, setInvite] = useState<{ ticket: string; role: string }>()
  const [confirmTransfer, setConfirmTransfer] = useState(false)
  const [error, setError] = useState('')
  const connected = state.modmindAccount?.phase === 'connected',
    owner = managed?.ownerAccountId === state.modmindAccount?.accountId
  async function act(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function load() {
    setLoading(true)
    setFailed(false)
    try {
      const mine: ManagedServer[] = await run('servers.mine')
      setManaged(mine.find((x) => addressKey(x.card.address) === addressKey(saved.card.address)))
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    if (connected) void load()
    else setLoading(false)
  }, [state.modmindAccount?.accountId])
  async function start() {
    const result = await run('server.claim', { card: saved.card })
    if (result.server) setManaged(result.server)
    else setClaim(result)
  }
  async function verify() {
    const result = await run('server.verify', { claimId: claim?.claimId })
    setManaged(result.server)
    setClaim(undefined)
  }
  async function publish() {
    const result = await run(
      'server.publish',
      { card: { ...saved.card, id: managed!.card.id }, revision: managed!.revision },
      '服务器已发布'
    )
    setManaged(result.server)
    await run('server.save', { key: saved.key, url: result.url })
  }
  return (
    <Overlay
      title="发布与认领"
      size="medium"
      close={() => {
        if (!busy) close()
      }}
    >
      <div className="mp-dialog-layout">
        <div className="mp-dialog-scroll">
          <div className="mp-server-preview">
            <span className="mp-server-preview-icon">
              <Server size={28} />
            </span>
            <div>
              <strong>{saved.card.name}</strong>
              <span>{saved.card.address}</span>
              {runtimeLabel(saved.card) && (
                <small className="mp-runtime-badge">{runtimeLabel(saved.card)}</small>
              )}
            </div>
          </div>
          {error && (
            <p className="mp-inline-error" role="alert">
              {error}
            </p>
          )}
          {!connected ? (
            <div className="mp-publish-empty">
              <ShieldCheck size={28} />
              <h3>用 ModMind 账号管理服务器</h3>
              <p>认领后可以发布到公开列表，也可以邀请管理员一起维护。</p>
              <button className="button primary" onClick={login}>
                登录 ModMind
              </button>
            </div>
          ) : loading ? (
            <div className="mp-publish-empty" role="status">
              <Loader2 className="spin" size={24} />
              <p>正在读取你的服务器…</p>
            </div>
          ) : failed ? (
            <div className="mp-publish-empty">
              <p>暂时读不到管理信息</p>
              <button className="button" onClick={() => void load()}>
                <RefreshCw size={15} />
                重试
              </button>
            </div>
          ) : managed ? (
            <>
              <div className="mp-publish-status">
                <ShieldCheck size={19} />
                <strong>{managed.published ? '已公开' : '已认领'}</strong>
                <span>{owner ? '服主' : '管理员'}</span>
              </div>
              <div className="mp-choice-grid">
                <button className="mp-choice" disabled={busy} onClick={() => void act(publish)}>
                  <span className="mp-choice-icon">
                    <Globe2 size={24} />
                  </span>
                  <span className="mp-choice-copy">
                    <strong>{managed.published ? '更新公开信息' : '发布到公开列表'}</strong>
                    <small>使用当前服务器卡片和整合包清单</small>
                  </span>
                </button>
                {managed.published && (
                  <button
                    className="mp-choice"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        const r = await run(
                          'server.unpublish',
                          { serverId: managed.card.id, revision: managed.revision },
                          '服务器已取消公开'
                        )
                        setManaged(r.server)
                      })
                    }
                  >
                    <span className="mp-choice-icon">
                      <Server size={24} />
                    </span>
                    <span className="mp-choice-copy">
                      <strong>取消公开</strong>
                      <small>保留认领和管理权限</small>
                    </span>
                  </button>
                )}
              </div>
              {owner && (
                <section className="form-stack mp-members">
                  <div className="mp-card-title">
                    <h3>共同管理</h3>
                    <button
                      className="button small"
                      disabled={busy}
                      onClick={() =>
                        void act(async () =>
                          setInvite(await run('server.invite', { serverId: managed.card.id, role: 'admin' }))
                        )
                      }
                    >
                      <UserPlus size={15} />
                      邀请管理员
                    </button>
                  </div>
                  {managed.admins.length ? (
                    managed.admins.map((id) => (
                      <div className="mp-member-row" key={id}>
                        <span>{id}</span>
                        <button
                          className="button small"
                          disabled={busy}
                          onClick={() =>
                            void act(async () => {
                              const r = await run('server.revoke', {
                                serverId: managed.card.id,
                                accountId: id,
                                revision: managed.revision
                              })
                              setManaged(r.server)
                            })
                          }
                        >
                          移除
                        </button>
                      </div>
                    ))
                  ) : (
                    <p className="mp-muted">还没有管理员</p>
                  )}
                  <details className="mp-disclosure">
                    <summary>
                      <span>转让服务器</span>
                      <ChevronDown size={15} />
                    </summary>
                    <div className="mp-disclosure-body">
                      <p className="mp-muted">接收方接受邀请后，将获得服主权限。</p>
                      {confirmTransfer ? (
                        <div className="actions">
                          <button className="button" onClick={() => setConfirmTransfer(false)}>
                            取消
                          </button>
                          <button
                            className="button"
                            disabled={busy}
                            onClick={() =>
                              void act(async () => {
                                setInvite(
                                  await run('server.invite', { serverId: managed.card.id, role: 'owner' })
                                )
                                setConfirmTransfer(false)
                              })
                            }
                          >
                            生成转让邀请
                          </button>
                        </div>
                      ) : (
                        <button className="button small" onClick={() => setConfirmTransfer(true)}>
                          发起转让
                        </button>
                      )}
                    </div>
                  </details>
                </section>
              )}
              {invite && (
                <div className="mp-invite-result">
                  <p>{invite.role === 'owner' ? '转让邀请' : '管理员邀请'} · 24 小时内有效</p>
                  <button
                    className="button"
                    onClick={() => void run('clipboard.copy', { text: invite.ticket }, '邀请已复制')}
                  >
                    <Copy size={15} />
                    复制邀请
                  </button>
                </div>
              )}
            </>
          ) : claim ? (
            <div className="form-stack">
              <div className="mp-publish-status">
                <ShieldCheck size={20} />
                <strong>校验服务器</strong>
                <span>10 分钟内有效</span>
              </div>
              <div className="mp-choice-grid">
                <button
                  className="mp-choice"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await run('dialog.claimHelper', { claim })
                    })
                  }
                >
                  <span className="mp-choice-icon">
                    <Download size={24} />
                  </span>
                  <span className="mp-choice-copy">
                    <strong>下载校验插件</strong>
                    <small>Paper / Spigot：放入 plugins 后重启</small>
                  </span>
                </button>
                <button
                  className="mp-choice"
                  onClick={() => void run('clipboard.copy', { text: claim.challenge }, '校验标识已复制')}
                >
                  <span className="mp-choice-icon">
                    <Copy size={24} />
                  </span>
                  <span className="mp-choice-copy">
                    <strong>临时修改服务器介绍</strong>
                    <small>把 MOTD 设为校验标识，校验后改回</small>
                  </span>
                </button>
              </div>
              <p className="mp-muted">校验通过后，插件会自动恢复原来的服务器介绍。</p>
              <button
                className="button primary"
                disabled={busy || Date.now() > claim.expiresAt}
                onClick={() => void act(verify)}
              >
                {busy ? <Loader2 className="spin" size={16} /> : <Check size={16} />}校验并认领
              </button>
              {Date.now() > claim.expiresAt && (
                <button className="button" disabled={busy} onClick={() => void act(start)}>
                  重新生成校验
                </button>
              )}
            </div>
          ) : (
            <div className="mp-publish-empty">
              <ShieldCheck size={32} />
              <h3>先认领，再发布</h3>
              <p>部署一个小校验插件，或者临时修改服务器介绍，即可绑定到你的账号。</p>
              <button className="button primary" disabled={busy} onClick={() => void act(start)}>
                {busy ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}认领这个服务器
              </button>
            </div>
          )}
        </div>
        <footer className="mp-dialog-footer">
          {busy && (
            <span className="mp-processing" role="status">
              <Loader2 className="spin" size={15} />
              正在处理…
            </span>
          )}
          <span className="mp-footer-spacer" />
          <button className="button" disabled={busy} onClick={close}>
            完成
          </button>
        </footer>
      </div>
    </Overlay>
  )
}

export function ServerInvitationDialog({ run, close }: { run: Run; close: () => void }) {
  const [ticket, setTicket] = useState(''),
    [busy, setBusy] = useState(false),
    [server, setServer] = useState<ManagedServer>()
  const [error, setError] = useState('')
  async function accept() {
    setBusy(true)
    setError('')
    try {
      const result = await run('server.accept', { ticket: ticket.trim() })
      setServer(result.server)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Overlay
      title="接受管理邀请"
      size="compact"
      close={() => {
        if (!busy) close()
      }}
    >
      <form
        className="mp-dialog-layout"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy && /^[a-f0-9]{64}$/.test(ticket.trim())) void accept()
        }}
      >
        <div className="mp-dialog-scroll">
          {server ? (
            <div className="mp-invitation-success" role="status">
              <span className="mp-state-icon">
                <Check size={24} />
              </span>
              <h3>已加入 {server.card.name}</h3>
              <p>现在可以在「发布与认领」中管理服务器。</p>
            </div>
          ) : (
            <>
              <div className="mp-dialog-intro">
                <span className="mp-state-icon">
                  <UserPlus size={23} />
                </span>
                <div>
                  <h3>一起管理服务器</h3>
                  <p>使用服主发给你的管理员或转让邀请。</p>
                </div>
              </div>
              <label className="mp-field">
                管理邀请码
                <textarea
                  rows={3}
                  placeholder="在这里粘贴邀请码"
                  value={ticket}
                  spellCheck={false}
                  autoCapitalize="off"
                  disabled={busy}
                  onChange={(e) => setTicket(e.target.value)}
                />
              </label>
              {error && (
                <p className="mp-inline-error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
        <footer className="mp-dialog-footer">
          <span className="mp-footer-spacer" />
          {server ? (
            <button type="button" className="button primary" onClick={close}>
              完成
            </button>
          ) : (
            <>
              <button type="button" className="button" disabled={busy} onClick={close}>
                取消
              </button>
              <button className="button primary" disabled={busy || !/^[a-f0-9]{64}$/.test(ticket.trim())}>
                {busy ? <Loader2 className="spin" size={16} /> : <Check size={16} />}
                {busy ? '正在加入…' : '接受邀请'}
              </button>
            </>
          )}
        </footer>
      </form>
    </Overlay>
  )
}
