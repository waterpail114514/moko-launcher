import { useEffect, useState } from 'react'
import {
  Check,
  ChevronDown,
  Copy,
  FileJson,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Star,
  Users
} from 'lucide-react'
import type { OnlineDirectory, SavedServer, Snapshot } from '../../shared/types'
import { SelectedGame, runtimeLabel } from './MultiplayerCards'
import { ModMindAccountDialog } from './ModMindAccountDialog'
import { ModMindAvatar } from './ModMindAvatar'
import { MotionPresence, moveTo } from './Motion'
import { ServerPublishDialog, ServerInvitationDialog } from './ServerPublishDialog'
import {
  activeInstances,
  GamePickerDialog,
  ServerEditor,
  JoinDialog,
  ReleaseEditor,
  type Destination,
  type Preview,
  type Run
} from './MultiplayerDialogs'

export type MultiplayerLink = { kind: 'room' | 'server'; value: string }
const tabKey = 'moko.multiplayer.tab'

export function MultiplayerPage({
  state,
  run,
  link,
  consume,
  showTasks
}: {
  state: Snapshot
  run: Run
  link?: MultiplayerLink
  consume: () => void
  showTasks: () => void
}) {
  const [tab, setTab] = useState(localStorage.getItem(tabKey) === 'servers' ? 'servers' : 'friends')
  const [instanceId, setInstanceId] = useState(state.selectedInstance ?? '')
  const [invite, setInvite] = useState('')
  const [hostNode, setHostNode] = useState('')
  const [guestNode, setGuestNode] = useState('')
  const [releaseUrl, setReleaseUrl] = useState('')
  const [pickingGame, setPickingGame] = useState(false)
  const [serverEditor, setServerEditor] = useState<{ saved?: SavedServer; url?: string }>()
  const [exporting, setExporting] = useState(false)
  const [destination, setDestination] = useState<Destination>()
  const [busy, setBusy] = useState(false)
  const [directory, setDirectory] = useState<OnlineDirectory>()
  const [publicName, setPublicName] = useState('')
  const [accountOpen, setAccountOpen] = useState(false)
  const [publishing, setPublishing] = useState<SavedServer>()
  const [acceptingInvite, setAcceptingInvite] = useState(false)
  const room = state.friendRoom
  const ready = activeInstances(state)
  const chosen = ready.find((item) => item.id === instanceId)?.id ?? ready[0]?.id ?? ''
  const servers = [...(state.servers ?? [])].sort(
    (a, b) =>
      Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)
  )
  function selectTab(value: string) {
    setTab(value)
    localStorage.setItem(tabKey, value)
  }
  useEffect(() => {
    if (!link) return
    selectTab(link.kind === 'server' ? 'servers' : 'friends')
    if (link.kind === 'server') setServerEditor({ url: link.value })
    else setInvite(link.value)
    consume()
  }, [link])
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const next: OnlineDirectory = await run('directory.list', { rooms: tab === 'friends' })
        if (active) setDirectory(next)
      } finally {
        if (active) timer = setTimeout(() => void load().catch(() => {}), tab === 'friends' ? 12_000 : 45_000)
      }
    }
    setDirectory(undefined)
    void load().catch(() => {})
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [tab])
  async function act(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
    } catch {
      /* The app shows the service error. */
    } finally {
      setBusy(false)
    }
  }
  async function preview(server?: SavedServer) {
    await act(async () => {
      const saved: SavedServer | undefined = server?.url
        ? await run('server.refresh', { key: server.key })
        : server
      const release: Preview | undefined = await run('multiplayer.preview', { key: saved?.key })
      setDestination({ server: saved, room: !saved ? true : undefined, preview: release })
    })
  }
  function copyRoom() {
    if (!room?.code) return
    const params = new URLSearchParams({ code: room.code })
    if (room.releaseUrl) params.set('release', room.releaseUrl)
    if (room.node) params.set('node', room.node)
    void act(() => run('clipboard.copy', { text: 'mokolauncher://join-room?' + params }, '已复制邀请链接'))
  }
  const phaseLabel =
    room?.phase === 'scanning'
      ? '等待开放局域网'
      : room?.phase === 'connecting'
        ? '正在连接'
        : room?.phase === 'ready'
          ? room.role === 'host'
            ? '房间已开放'
            : '已连接到房间'
          : room?.phase === 'error'
            ? '联机中断'
            : '正在准备联机'
  return (
    <section className="mp-page">
      <header className="page-toolbar">
        <div>
          <h1>联机</h1>
        </div>
        <div className="actions">
          <button className="button mp-account-chip" onClick={() => setAccountOpen(true)}>
            <ModMindAvatar account={state.modmindAccount} />
            <span>
              {state.modmindAccount?.phase === 'connected'
                ? (state.modmindAccount.name ?? 'ModMind 已登录')
                : '登录 ModMind'}
            </span>
          </button>
          {tab === 'servers' && (
            <>
              <button
                className="button"
                onClick={() =>
                  state.modmindAccount?.phase === 'connected'
                    ? setAcceptingInvite(true)
                    : setAccountOpen(true)
                }
              >
                接受邀请
              </button>
              <button className="button" onClick={() => setExporting(true)}>
                <FileJson size={16} />
                制作整合包清单
              </button>
              <button className="button primary" onClick={() => setServerEditor({})}>
                <Plus size={16} />
                添加服务器
              </button>
            </>
          )}
        </div>
      </header>
      <div className="tabs mp-tabs" role="tablist" aria-label="联机类型">
        <button
          role="tab"
          aria-selected={tab === 'friends'}
          className={tab === 'friends' ? 'active' : ''}
          onClick={() => moveTo(() => selectTab('friends'), tab === 'friends')}
        >
          <Users size={16} />
          好友联机
        </button>
        <button
          role="tab"
          aria-selected={tab === 'servers'}
          className={tab === 'servers' ? 'active' : ''}
          onClick={() => moveTo(() => selectTab('servers'), tab === 'servers')}
        >
          <Server size={16} />
          服务器
        </button>
      </div>
      {tab === 'friends' ? (
        <div className="mp-body">
          {room && (
            <section className="mp-card mp-current">
              <div className="mp-card-title">
                {room.phase === 'ready' ? (
                  <Check size={20} />
                ) : (
                  room.phase !== 'error' && <Loader2 size={20} className="launch-spinner" />
                )}
                <h2>{phaseLabel}</h2>
              </div>
              {room.phase === 'scanning' && <p>进入你要分享的世界，在游戏菜单里点「对局域网开放」。</p>}
              {room.error && <p role={room.phase === 'error' ? 'alert' : 'status'}>{room.error}</p>}
              {room.code && <code className="mp-code">{room.code}</code>}
              {!!room.members?.length && <p>玩家 · {room.members.join('、')}</p>}
              {room.address && <p className="mp-muted">本机连接地址 · {room.address}</p>}
              {room.phase === 'ready' && room.transport && (
                <p className="mp-muted">
                  {room.transport === 'direct' ? '已与房主直连' : '通过中转连接，直连可用时自动切换'}
                </p>
              )}
              <div className="actions">
                {room.phase === 'ready' && room.role === 'host' && (
                  <>
                    <button className="button primary" onClick={copyRoom}>
                      <Copy size={16} />
                      复制邀请链接
                    </button>
                    <button
                      className="button"
                      onClick={() =>
                        void act(() => run('clipboard.copy', { text: room.code }, '已复制房间码'))
                      }
                    >
                      复制房间码
                    </button>
                  </>
                )}
                {room.phase === 'ready' && room.role === 'guest' && (
                  <>
                    <button className="button primary" disabled={busy} onClick={() => void preview()}>
                      启动并加入
                    </button>
                    <button
                      className="button"
                      onClick={() =>
                        void act(() => run('clipboard.copy', { text: room.address }, '已复制连接地址'))
                      }
                    >
                      <Copy size={16} />
                      复制地址
                    </button>
                  </>
                )}
                {room.phase === 'error' && room.role === 'guest' && room.code && (
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        const params = new URLSearchParams({ code: room.code! })
                        if (room.releaseUrl) params.set('release', room.releaseUrl)
                        if (room.node) params.set('node', room.node)
                        await run('friend.leave')
                        await run('friend.join', { invite: 'mokolauncher://join-room?' + params })
                      })
                    }
                  >
                    <RefreshCw size={16} />
                    重新连接
                  </button>
                )}
                <button className="button" onClick={() => void act(() => run('friend.leave'))}>
                  {room.phase === 'error' ? '关闭提示' : room.role === 'host' ? '关闭房间' : '离开房间'}
                </button>
              </div>
            </section>
          )}
          {(!room || room.phase === 'error') && (
            <div className="mp-columns">
              <form
                className="mp-card mp-room-action form-stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  void act(() =>
                    run('friend.host', {
                      id: chosen,
                      releaseUrl: releaseUrl.trim() || undefined,
                      node: hostNode.trim() || undefined
                    })
                  )
                }}
              >
                <h2>创建房间</h2>
                <SelectedGame
                  item={ready.find((item) => item.id === chosen)}
                  change={() => setPickingGame(true)}
                  disabled={busy}
                />
                <details className="mp-room-options">
                  <summary>
                    更多选项
                    <ChevronDown size={14} />
                  </summary>
                  <div className="mp-room-options-body">
                    <label className="mp-field">
                      整合包清单链接
                      <input
                        type="url"
                        placeholder="https://…"
                        value={releaseUrl}
                        onChange={(event) => setReleaseUrl(event.target.value)}
                      />
                    </label>
                    <label className="mp-field">
                      自定义共享节点
                      <input
                        placeholder="留空使用默认节点"
                        value={hostNode}
                        onChange={(event) => setHostNode(event.target.value)}
                      />
                    </label>
                    <p>使用自建联机节点时填写，邀请链接会一并带给好友。</p>
                  </div>
                </details>
                <button className="button primary" disabled={busy || !chosen}>
                  创建房间
                </button>
              </form>
              <form
                className="mp-card mp-room-action form-stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  void act(() =>
                    run('friend.join', { invite: invite.trim(), node: guestNode.trim() || undefined })
                  )
                }}
              >
                <h2>加入房间</h2>
                <label className="mp-field mp-room-invite">
                  <input
                    aria-label="房间码或邀请链接"
                    placeholder="粘贴房间码或邀请链接"
                    value={invite}
                    onChange={(event) => setInvite(event.target.value)}
                  />
                </label>
                <details className="mp-room-options">
                  <summary>
                    更多选项
                    <ChevronDown size={14} />
                  </summary>
                  <div className="mp-room-options-body">
                    <label className="mp-field">
                      自定义共享节点
                      <input
                        placeholder="自动跟随邀请链接"
                        value={guestNode}
                        onChange={(event) => setGuestNode(event.target.value)}
                      />
                    </label>
                    <p>默认跟随邀请链接，仅在需要手动指定节点时填写。</p>
                  </div>
                </details>
                <button className="button primary" disabled={busy || !invite.trim()}>
                  加入房间
                </button>
              </form>
            </div>
          )}
          {room?.role === 'host' &&
            room.phase === 'ready' &&
            (directory?.publishingAvailable || state.publicRoomStatus) && (
              <section className="mp-card form-stack">
                <h2>公开房间</h2>
                {state.publicRoomStatus ? (
                  <div className="actions">
                    <span role="status">
                      {state.publicRoomStatus === 'listed'
                        ? '已在公开房间列表显示'
                        : state.publicRoomStatus === 'retrying'
                          ? '目录连接失败，正在重试'
                          : '正在公开房间…'}
                    </span>
                    <button
                      type="button"
                      className="button"
                      onClick={() => void act(() => run('friend.public', { visible: false }))}
                    >
                      取消公开
                    </button>
                  </div>
                ) : (
                  <form
                    className="mp-row-options"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void act(() => run('friend.public', { visible: true, name: publicName.trim() }))
                    }}
                  >
                    <input
                      aria-label="公开房间名称"
                      placeholder="公开房间名称"
                      maxLength={60}
                      value={publicName}
                      onChange={(event) => setPublicName(event.target.value)}
                    />
                    <button
                      className="button"
                      disabled={busy || !publicName.trim()}
                      onClick={(event) => {
                        if (state.modmindAccount?.phase !== 'connected') {
                          event.preventDefault()
                          setAccountOpen(true)
                        }
                      }}
                    >
                      公开房间
                    </button>
                  </form>
                )}
              </section>
            )}
          {directory?.roomsAvailable && (
            <section className="form-stack">
              <h2>公开房间</h2>
              {!directory.rooms.length && <p className="mp-muted">当前没有公开房间</p>}
              {directory.rooms
                .filter((entry) => entry.expiresAt > Date.now())
                .map((entry) => (
                  <article className="mp-card mp-server" key={entry.code}>
                    <div className="mp-server-info">
                      <h2>{entry.name}</h2>
                      <p>
                        {entry.minecraft} · {entry.loader} · {entry.players} 人
                      </p>
                    </div>
                    <button
                      className="button primary small"
                      disabled={busy || Boolean(room && room.phase !== 'error')}
                      onClick={() => {
                        const params = new URLSearchParams({ code: entry.code })
                        if (entry.releaseUrl) params.set('release', entry.releaseUrl)
                        if (entry.node) params.set('node', entry.node)
                        void act(() => run('friend.join', { invite: 'mokolauncher://join-room?' + params }))
                      }}
                    >
                      加入房间
                    </button>
                  </article>
                ))}
            </section>
          )}
        </div>
      ) : (
        <div className="mp-body">
          {!servers.length && (
            <div className="empty">
              <Server size={30} />
              <h2>还没有服务器</h2>
              <p>添加服务器地址，或导入服主分享的服务器卡片。</p>
            </div>
          )}
          {servers.map((server) => (
            <article className="mp-card mp-server" key={server.key}>
              <div className="mp-server-icon">
                <Server size={21} />
              </div>
              <div className="mp-server-info">
                <h2>{server.card.name}</h2>
                <p>{server.card.address}</p>
                {runtimeLabel(server.card) && (
                  <span className="mp-runtime-badge">{runtimeLabel(server.card)}</span>
                )}
                {server.card.description && <p>{server.card.description}</p>}
              </div>
              <div className="actions">
                <button
                  className="button small"
                  title={server.favorite ? '取消收藏' : '收藏'}
                  aria-label={server.favorite ? '取消收藏' : '收藏'}
                  aria-pressed={!!server.favorite}
                  onClick={() =>
                    void act(() => run('server.favorite', { key: server.key, favorite: !server.favorite }))
                  }
                >
                  <Star size={15} fill={server.favorite ? 'currentColor' : 'none'} />
                </button>
                {server.url && (
                  <button
                    className="button small"
                    title="刷新服务器"
                    aria-label="刷新服务器"
                    onClick={() => void act(() => run('server.refresh', { key: server.key }, '服务器已刷新'))}
                  >
                    <RefreshCw size={15} />
                  </button>
                )}
                <button className="button small" onClick={() => setServerEditor({ saved: server })}>
                  管理
                </button>
                <button className="button small" onClick={() => setPublishing(server)}>
                  发布
                </button>
                <button className="button primary small" disabled={busy} onClick={() => void preview(server)}>
                  加入服务器
                </button>
              </div>
            </article>
          ))}
          {directory?.serversAvailable && (
            <section className="form-stack">
              <h2>公开服务器</h2>
              {!directory.servers.length && <p className="mp-muted">当前没有已发布的服务器</p>}
              {directory.servers.map(({ card, url }) => {
                const saved = servers.find((server) => server.url === url)
                return (
                  <article className="mp-card mp-server" key={card.id}>
                    <div className="mp-server-info">
                      <h2>{card.name}</h2>
                      <p>{card.address}</p>
                      {runtimeLabel(card) && <span className="mp-runtime-badge">{runtimeLabel(card)}</span>}
                      {card.description && <p>{card.description}</p>}
                    </div>
                    <button
                      className="button primary small"
                      disabled={busy}
                      onClick={() => {
                        if (saved) void preview(saved)
                        else
                          void act(async () => {
                            const server = (await run('server.save', { url })) as SavedServer
                            const manifest = (await run('multiplayer.preview', { key: server.key })) as
                              | Preview
                              | undefined
                            setDestination({ server, preview: manifest })
                          })
                      }}
                    >
                      加入服务器
                    </button>
                  </article>
                )
              })}
            </section>
          )}
        </div>
      )}
      <MotionPresence>
        {serverEditor && (
          <ServerEditor
            run={run}
            initial={serverEditor}
            instances={ready}
            close={() => setServerEditor(undefined)}
          />
        )}
      </MotionPresence>
      <MotionPresence>
        {accountOpen && (
          <ModMindAccountDialog
            account={state.modmindAccount}
            run={run}
            close={() => setAccountOpen(false)}
          />
        )}
      </MotionPresence>
      <MotionPresence>
        {publishing && (
          <ServerPublishDialog
            saved={publishing}
            state={state}
            run={run}
            close={() => setPublishing(undefined)}
            login={() => {
              setPublishing(undefined)
              setAccountOpen(true)
            }}
          />
        )}
      </MotionPresence>
      <MotionPresence>
        {acceptingInvite && <ServerInvitationDialog run={run} close={() => setAcceptingInvite(false)} />}
      </MotionPresence>
      <MotionPresence>
        {pickingGame && (
          <GamePickerDialog
            instances={ready}
            selected={chosen}
            choose={setInstanceId}
            close={() => setPickingGame(false)}
          />
        )}
      </MotionPresence>
      <MotionPresence>
        {destination && (
          <JoinDialog
            destination={destination}
            state={state}
            run={run}
            close={() => setDestination(undefined)}
            showTasks={showTasks}
          />
        )}
      </MotionPresence>
      <MotionPresence>
        {exporting && (
          <ReleaseEditor
            account={state.modmindAccount}
            instances={ready}
            selected={chosen}
            run={run}
            canPublish={state.modmindAccount?.phase === 'connected'}
            close={() => setExporting(false)}
          />
        )}
      </MotionPresence>
    </section>
  )
}
