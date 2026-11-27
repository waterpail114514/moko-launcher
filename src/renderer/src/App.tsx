import { Select } from './Select'
import LauncherUpdates from './LauncherUpdates'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Box,
  Download,
  Compass,
  Globe2,
  Users,
  Settings2,
  Play,
  Plus,
  FolderOpen,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
  Minus,
  Square,
  Star,
  MoreHorizontal,
  RefreshCw,
  Copy,
  Trash2,
  FileArchive,
  ShieldCheck,
  Terminal,
  Check,
  AlertCircle,
  Loader2,
  ArrowDownToLine,
  Pause,
  ExternalLink,
  Sun,
  Moon,
  Monitor,
  HardDrive,
  Coffee,
  SlidersHorizontal,
  Package,
  CheckCircle2,
  FolderHeart,
  Camera,
  ImagePlus,
  RotateCcw
} from 'lucide-react'
import type {
  Snapshot,
  Account,
  Instance,
  InstanceMemoryMode,
  Loader,
  ContentKind,
  ContentFile,
  Catalog,
  GameVersion,
  GameGpu,
  ResourceHit,
  ResourceVersion,
  Backup,
  MokoBridge,
  DeviceLogin,
  PclAccountPreview,
  LocalGameDirectory
} from '../../shared/types'
import logo from '../../../assets/branding/moko-launcher-logo-v11-eyes.svg'
import sidebarLogo from '../../../assets/branding/moko-launcher-logo-v11-eyes-128.png'
import { ContentPanel } from './ContentPanel'
import { ResourceDetail } from './ResourceDetail'
import { CreationPage } from './CreationPage'
import { ModMindWorksPage } from './ModMindWorks'
import { InstanceCover, InstanceIcon } from './InstanceArtwork'
import { NewInstanceCard } from './NewInstanceCard'
import { NEW_INSTANCE } from '../../shared/installationRuntime'
import { AccountAvatar, skinUrl } from './AccountAvatar'
import { SkinCharacter } from './SkinCharacter'
import { AppearanceSettings, LauncherBackground, useAppearance } from './Appearance'
import { MultiplayerPage, type MultiplayerLink } from './MultiplayerPage'
import { MemorySettings } from './MemorySettings'
import { MotionPresence, moveTo } from './Motion'
import { SettingsLayout, SettingsCategory } from './SettingsLayout'
declare global {
  interface Window {
    moko: MokoBridge
  }
}
const api = <T = any,>(command: string, input?: Record<string, unknown>) =>
  window.moko.invoke<T>(command, input)
const loaderNames: Record<string, string> = {
  vanilla: '原版',
  fabric: 'Fabric',
  forge: 'Forge',
  neoforge: 'NeoForge',
  quilt: 'Quilt'
}
const size = (n: number) =>
  n >= 1024 ** 3
    ? (n / 1024 ** 3).toFixed(2) + ' GB'
    : n >= 1024 ** 2
      ? (n / 1024 ** 2).toFixed(1) + ' MB'
      : n >= 1024
        ? (n / 1024).toFixed(0) + ' KB'
        : n + ' B'
const date = (n: number) =>
  new Date(n).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
function Button({
  children,
  primary = false,
  danger = false,
  small = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; danger?: boolean; small?: boolean }) {
  return (
    <button
      {...props}
      className={[
        'button',
        primary ? 'primary' : '',
        danger ? 'danger' : '',
        small ? 'small' : '',
        props.className ?? ''
      ].join(' ')}
    >
      {children}
    </button>
  )
}
function IconButton({
  title,
  children,
  onClick,
  disabled,
  busy
}: {
  title: string
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
  busy?: boolean
}) {
  return (
    <button
      className="icon-button"
      aria-label={title}
      title={title}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
    >
      {children}
    </button>
  )
}
function Modal({ title, children, close }: { title: string; children: React.ReactNode; close: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [close])
  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <IconButton title="关闭对话框" onClick={close}>
            <X size={18} />
          </IconButton>
        </header>
        {children}
      </section>
    </div>
  )
}
function Empty({
  title,
  detail,
  children,
  mascot = false
}: {
  title: string
  detail?: string
  children?: React.ReactNode
  mascot?: boolean
}) {
  return (
    <div className="empty">
      {mascot ? <img src={logo} className="empty-mascot" /> : <Box size={38} strokeWidth={1} />}
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      <div className="actions">{children}</div>
    </div>
  )
}
function ErrorBox({ error, retry, details }: { error: string; retry?: () => void; details?: string }) {
  return (
    <div className="notice error" role="alert">
      <AlertCircle size={17} />
      <span title={details}>{error}</span>
      {retry && (
        <Button small onClick={retry}>
          重试
        </Button>
      )}
    </div>
  )
}
function Busy() {
  return (
    <div className="loading">
      <Loader2 className="spin" size={23} />
      <span>正在加载</span>
    </div>
  )
}
function useQuery<T>(key: string, load: () => Promise<T>) {
  const [data, setData] = useState<T>(),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [revision, setRevision] = useState(0)
  const reload = () => setRevision((n) => n + 1)
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    load()
      .then((v) => {
        if (active) setData(v)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [key, revision])
  return { data, error, loading, reload }
}
type Run = (command: string, input?: Record<string, unknown>, success?: string) => Promise<any>
export function App() {
  const [multiplayerLink, setMultiplayerLink] = useState<MultiplayerLink>()
  const [discoverRequest, setDiscoverRequest] = useState<{ id: string; kind: ContentKind }>()
  const [state, setState] = useState<Snapshot>(),
    [bootError, setBootError] = useState(''),
    [page, setPage] = useState('library'),
    [detail, setDetail] = useState<string>(),
    [toast, setToast] = useState<{ text: string; error?: boolean }>(),
    [modal, setModal] = useState<React.ReactNode>(),
    [initialImport, setInitialImport] = useState<{ type: 'pack' | 'directory'; path?: string }>(),
    [dragging, setDragging] = useState(false)
  const [startingGames, setStartingGames] = useState<ReadonlySet<string>>(() => new Set())
  const dragDepth = useRef(0)
  const refresh = useCallback(
    () =>
      api<Snapshot>('state')
        .then(setState)
        .catch((e) => setBootError(e.message)),
    []
  )
  const run: Run = async (command, input, success) => {
    try {
      const value = await api(command, input)
      await refresh()
      if (success) setToast({ text: success })
      return value
    } catch (e) {
      setToast({ text: (e as Error).message, error: true })
      throw e
    }
  }
  const act = (command: string, input?: Record<string, unknown>, success?: string) => {
    void run(command, input, success).catch(() => {})
  }
  const launchGame = (id: string) => {
    if (startingGames.has(id)) return
    setStartingGames((pending) => new Set(pending).add(id))
    void run('game.launch', { id })
      .catch(() => {})
      .finally(() => {
        setStartingGames((pending) => {
          const next = new Set(pending)
          next.delete(id)
          return next
        })
      })
  }
  const acceptProtocol = useCallback((link: string) => {
    try {
      const parsed = new URL(link),
        url = parsed.searchParams.get('url')
      if (parsed.protocol === 'mokolauncher:' && parsed.hostname === 'join-room') {
        moveTo(() => {
          setMultiplayerLink({ kind: 'room', value: link })
          setPage('multiplayer')
        })
        return
      }
      if (
        parsed.protocol === 'mokolauncher:' &&
        parsed.hostname === 'server' &&
        url &&
        new URL(url).protocol === 'https:'
      ) {
        moveTo(() => {
          setMultiplayerLink({ kind: 'server', value: url })
          setPage('multiplayer')
        })
        return
      }
      if (parsed.hostname !== 'install' || !url || new URL(url).protocol !== 'https:')
        throw new Error('安装链接格式无效')
      setModal(
        <Modal title="安装 ModMind 作品" close={() => setModal(undefined)}>
          <p className="wrap">来源：{new URL(url).hostname}</p>
          <p>将下载整合包、游戏和所需资源，并创建独立实例。</p>
          <div className="modal-actions">
            <Button onClick={() => setModal(undefined)}>取消</Button>
            <Button
              primary
              onClick={() => {
                act('pack.url', { url }, '安装任务已创建')
                setModal(undefined)
                moveTo(() => setPage('tasks'))
              }}
            >
              下载并安装
            </Button>
          </div>
        </Modal>
      )
    } catch (e) {
      setToast({ text: (e as Error).message, error: true })
    }
  }, [])
  useEffect(() => {
    void refresh()
    const dispose = window.moko.subscribe((event) => {
      if (event.type === 'state.changed') void refresh()
      if (event.type === 'log')
        setState((s) =>
          s ? { ...s, logs: [...s.logs, event.data as Snapshot['logs'][number]].slice(-1500) } : s
        )
      if (event.type === 'auth.error') setToast({ text: String(event.data), error: true })
      if (event.type === 'auth.success') {
        setToast({ text: 'Microsoft 账号已登录' })
        setModal(undefined)
        void refresh()
      }
      if (event.type === 'protocol') acceptProtocol(String(event.data))
    })
    void api<string[]>('protocol.pending').then((links) => links.forEach(acceptProtocol))
    return dispose
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), toast.error ? 10000 : 4500)
    return () => clearTimeout(timer)
  }, [toast])
  const themeMode = useAppearance(state?.settings)
  const [backgroundStatus, setBackgroundStatus] = useState<{ file: string; ready: boolean }>()
  const background = state?.settings.background
  const currentBackground = background?.media && background.media.file === backgroundStatus?.file
  const navigate = (next: string) => {
    moveTo(
      () => {
        setDiscoverRequest(undefined)
        setDetail(undefined)
        setPage(next)
      },
      next === page && !detail
    )
  }
  const showImport = (type: 'pack' | 'directory') => {
    setInitialImport({ type })
  }
  const confirm = (title: string, body: string, action: () => Promise<any>) =>
    setModal(
      <Modal title={title} close={() => setModal(undefined)}>
        <p>{body}</p>
        <div className="modal-actions">
          <Button onClick={() => setModal(undefined)}>取消</Button>
          <Button
            danger
            onClick={() => {
              setModal(undefined)
              void action().catch(() => {})
            }}
          >
            {title}
          </Button>
        </div>
      </Modal>
    )
  const current = state?.instances.find((i) => i.id === detail)
  const activeJobs =
    state?.jobs.filter(
      (j) =>
        ['running', 'queued'].includes(j.status) &&
        ['install', 'java', 'remotePack', 'importPack', 'packUrl', 'resource', 'communityInstall'].includes(
          j.kind
        )
    ) ?? []
  const jobs = activeJobs.length
  const knownProgress = jobs > 0 && activeJobs.every((job) => job.total > 0)
  const taskProgress = knownProgress
    ? Math.min(
        1,
        activeJobs.reduce((sum, job) => sum + job.progress, 0) /
          activeJobs.reduce((sum, job) => sum + job.total, 0)
      )
    : 0
  const account = state?.accounts.find((a) => a.id === state.selectedAccount)
  return (
    <div
      className="app"
      data-background={
        currentBackground && backgroundStatus?.ready && background?.opacity ? 'visible' : undefined
      }
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        dragDepth.current++
        setDragging(true)
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDragLeave={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        if (--dragDepth.current <= 0) {
          dragDepth.current = 0
          setDragging(false)
        }
      }}
      onDrop={(event) => {
        event.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        if (event.dataTransfer.files.length !== 1) {
          setToast({ text: '一次拖入一个整合包即可', error: true })
          return
        }
        if (initialImport || modal) {
          setToast({ text: '请先关闭当前对话框，再拖入整合包', error: true })
          return
        }
        try {
          const file = event.dataTransfer.files[0]
          if (!/\.(mrpack|zip)$/i.test(file.name)) throw new Error('请拖入 .mrpack 或整合包 .zip 文件')
          setInitialImport({ type: 'pack', path: window.moko.droppedFilePath(file) })
        } catch (error) {
          setToast({ text: (error as Error).message, error: true })
        }
      }}
    >
      <LauncherBackground settings={state?.settings} onStatus={setBackgroundStatus} />
      <div className="window-chrome">
        <div className="window-drag" aria-hidden="true" />
        <div className="window-controls" role="group" aria-label="窗口控制">
          <button aria-label="最小化" onClick={() => window.moko.window('minimize')}>
            <Minus size={15} />
          </button>
          <button aria-label="最大化" onClick={() => window.moko.window('maximize')}>
            <Square size={12} />
          </button>
          <button className="window-close" aria-label="关闭窗口" onClick={() => window.moko.window('close')}>
            <X size={17} />
          </button>
        </div>
      </div>
      <div className="workspace">
        <aside className="sidebar">
          <div className="brand">
            <img src={sidebarLogo} />
            <div>
              <strong>Moko</strong>
              <span>LAUNCHER</span>
            </div>
          </div>
          <nav aria-label="主导航">
            {[
              [Box, 'library', '我的游戏'],
              [Users, 'multiplayer', '联机'],
              [FolderHeart, 'creations', '创作库'],
              [Download, 'install', '下载游戏'],
              [Compass, 'discover', '资源中心'],
              [Globe2, 'community', '社区']
            ].map(([Icon, id, label]) => {
              const I = Icon as typeof Box
              return (
                <button
                  key={String(id)}
                  className={page === id ? 'active' : ''}
                  onClick={() => navigate(String(id))}
                >
                  <I size={19} />
                  <span>{String(label)}</span>
                </button>
              )
            })}
          </nav>
          <div className="sidebar-bottom">
            <nav>
              {[
                [Terminal, 'logs', '日志诊断'],
                [Settings2, 'settings', '设置']
              ].map(([Icon, id, label]) => {
                const I = Icon as typeof Box
                return (
                  <button
                    key={String(id)}
                    className={page === id ? 'active' : ''}
                    onClick={() => navigate(String(id))}
                  >
                    <I size={18} />
                    <span>{String(label)}</span>
                  </button>
                )
              })}
            </nav>
            <button
              className={'sidebar-account' + (page === 'accounts' ? ' active' : '')}
              aria-label="游戏账号"
              title="游戏账号"
              onClick={() => navigate('accounts')}
            >
              <span className="avatar">
                {account ? <AccountAvatar account={account} /> : <Users size={17} />}
              </span>
              <span>
                <strong>{account?.name ?? '添加游戏账号'}</strong>
                <small>
                  {account
                    ? account.kind === 'microsoft'
                      ? 'Microsoft 账号'
                      : '离线账号'
                    : '选择你的游戏身份'}
                </small>
              </span>
            </button>
          </div>
        </aside>
        <main>
          {!state ? (
            bootError ? (
              <ErrorBox error={bootError} retry={() => void refresh()} />
            ) : (
              <Busy />
            )
          ) : (
            <>
              {page === 'library' && !current && (
                <Library
                  create={() => navigate('install')}
                  state={state}
                  startingGames={startingGames}
                  launchGame={launchGame}
                  open={(id) => {
                    moveTo(() => setDetail(id))
                    act('instance.select', { id })
                  }}
                  importDirectory={(path) =>
                    path ? setInitialImport({ type: 'directory', path }) : showImport('directory')
                  }
                  run={run}
                  confirm={confirm}
                />
              )}
              {page === 'library' && current && (
                <InstanceView
                  item={current}
                  state={state}
                  starting={startingGames.has(current.id) && !state.running[current.id]}
                  launchGame={() => launchGame(current.id)}
                  back={() => moveTo(() => setDetail(undefined))}
                  run={run}
                  confirm={confirm}
                  discover={(kind) => {
                    moveTo(() => {
                      setDiscoverRequest({ id: current.id, kind })
                      setDetail(undefined)
                      setPage('discover')
                    })
                  }}
                />
              )}
              {page === 'install' && (
                <InstallPage
                  state={state}
                  run={run}
                  done={(id) => {
                    moveTo(() => {
                      setPage('library')
                      setDetail(id)
                    })
                  }}
                />
              )}
              {page === 'discover' && (
                <Discover
                  initial={discoverRequest}
                  state={state}
                  run={run}
                  done={(id) => {
                    moveTo(() => {
                      setPage('library')
                      setDetail(id)
                    })
                  }}
                />
              )}
              {page === 'accounts' && <AccountsPage state={state} run={run} confirm={confirm} />}
              {page === 'multiplayer' && (
                <MultiplayerPage
                  state={state}
                  run={run}
                  link={multiplayerLink}
                  consume={() => setMultiplayerLink(undefined)}
                  showTasks={() => navigate('tasks')}
                />
              )}
              {page === 'creations' && (
                <CreationPage
                  state={state}
                  run={run}
                  done={(id, task) => {
                    moveTo(() => {
                      setPage(task ? 'tasks' : 'library')
                      setDetail(task ? undefined : id)
                    })
                  }}
                />
              )}
              {page === 'community' && (
                <section className="mm-community-page">
                  <header className="page-toolbar">
                    <div>
                      <h1>社区</h1>
                      <p className="muted">来自 ModMind 社区的认证模组与整合包。</p>
                    </div>
                  </header>
                  <ModMindWorksPage
                    state={state}
                    run={run}
                    scope="verified"
                    done={(id, task) =>
                      moveTo(() => {
                        setPage(task ? 'tasks' : 'library')
                        setDetail(task ? undefined : id)
                      })
                    }
                  />
                </section>
              )}
              {page === 'tasks' && <TasksPage state={state} run={run} />}
              {page === 'logs' && <LogsPage state={state} run={run} />}
              <LauncherUpdates compact />
              {page === 'settings' && (
                <SettingsPage
                  state={state}
                  run={run}
                  themeMode={themeMode}
                  backgroundFailed={Boolean(currentBackground && backgroundStatus?.ready === false)}
                />
              )}
            </>
          )}
        </main>
      </div>
      <MotionPresence>
        {jobs > 0 && (
          <button
            className={'task-fab' + (jobs ? ' has-tasks' : '') + (page === 'tasks' ? ' active' : '')}
            aria-label="下载任务"
            aria-current={page === 'tasks' ? 'page' : undefined}
            title={
              jobs
                ? `${jobs} 个任务进行中${knownProgress ? ` · ${Math.round(taskProgress * 100)}%` : ''}`
                : '下载任务'
            }
            onClick={() => navigate('tasks')}
          >
            {jobs > 0 && (
              <svg viewBox="0 0 52 52" className={knownProgress ? '' : 'indeterminate'} aria-hidden="true">
                <circle cx="26" cy="26" r="23" className="task-ring-track" />
                <circle
                  cx="26"
                  cy="26"
                  r="23"
                  className="task-ring-progress"
                  strokeDasharray="144.51"
                  strokeDashoffset={144.51 * (1 - (knownProgress ? taskProgress : 0.28))}
                />
              </svg>
            )}
            <ArrowDownToLine size={21} />
            {jobs > 0 && <b>{jobs}</b>}
          </button>
        )}
      </MotionPresence>
      {dragging && (
        <div className="drop-overlay" role="status">
          <FileArchive size={42} />
          <strong>松开以导入整合包</strong>
          <span>.mrpack · CurseForge / MultiMC 整合包 .zip</span>
        </div>
      )}
      <MotionPresence>
        {toast && (
          <div className={'toast ' + (toast.error ? 'toast-error' : '')} role="status">
            {toast.error ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
            <span>{toast.text}</span>
            <button aria-label="关闭提示" onClick={() => setToast(undefined)}>
              <X size={16} />
            </button>
          </div>
        )}
      </MotionPresence>
      <MotionPresence>{modal}</MotionPresence>
      <MotionPresence>
        {initialImport && state && (
          <ImportDialog
            key={initialImport.path ?? initialImport.type}
            type={initialImport.type}
            initialPath={initialImport.path}
            run={run}
            close={() => setInitialImport(undefined)}
            done={(id) => {
              setInitialImport(undefined)
              moveTo(() => {
                setPage('library')
                if (id) setDetail(id)
              })
            }}
          />
        )}
      </MotionPresence>
    </div>
  )
}
function Library({
  create,
  state,
  startingGames,
  launchGame,
  open,
  importDirectory,
  run,
  confirm
}: {
  create: () => void
  state: Snapshot
  startingGames: ReadonlySet<string>
  launchGame: (id: string) => void
  open: (id: string) => void
  importDirectory: (path?: string) => void
  run: Run
  confirm: (t: string, b: string, a: () => Promise<any>) => void
}) {
  const [query, setQuery] = useState(''),
    [onlyFavorites, setFavorites] = useState(false),
    [location, setLocation] = useState('all'),
    [artworkId, setArtworkId] = useState<string>(),
    [trash, setTrash] = useState<Instance[]>()
  const locations = [
      ...new Map([
        ...(state.localDirectories ?? []).map((directory) => [directory.root, directory] as const),
        ...state.instances
          .filter((item) => item.local)
          .map(
            (item) =>
              [
                item.resourceRoot!,
                (state.localDirectories ?? []).find((directory) => directory.root === item.resourceRoot) ?? {
                  root: item.resourceRoot!,
                  versionCount: 0,
                  available: !item.unavailable
                }
              ] as const
          )
      ]).values()
    ],
    selectedDirectory = locations.find((directory) => directory.root === location),
    inLocation = (item: Instance) =>
      location === 'all' ||
      (location === 'moko' ? !item.local : item.local && item.resourceRoot === location),
    items = state.instances
      .filter(
        (i) =>
          inLocation(i) &&
          (!onlyFavorites || i.favorite) &&
          i.name.toLowerCase().includes(query.toLowerCase())
      )
      .sort(
        (a, b) =>
          Number(Boolean(a.local)) - Number(Boolean(b.local)) ||
          Number(b.favorite) - Number(a.favorite) ||
          (b.lastPlayed ?? b.createdAt) - (a.lastPlayed ?? a.createdAt)
      )
  return (
    <>
      <header className="page-toolbar">
        <div>
          <h1>我的游戏</h1>
          <span className="muted">{state.instances.length} 个实例</span>
        </div>
        <button className="local-connect-button" onClick={() => importDirectory()}>
          <span className="local-connect-icon">
            <FolderOpen size={18} />
          </span>
          导入本地游戏
          <Plus size={15} />
        </button>
      </header>
      {(locations.length > 0 || state.scanningLocal) && (
        <div className="location-toolbar">
          <div className="location-pills" role="group" aria-label="游戏所在目录">
            <button aria-pressed={location === 'all'} onClick={() => setLocation('all')}>
              全部位置 <small>{state.instances.length}</small>
            </button>
            <button aria-pressed={location === 'moko'} onClick={() => setLocation('moko')}>
              <Box size={14} />
              Moko <small>{state.instances.filter((item) => !item.local).length}</small>
            </button>
            {locations.map((directory) => (
              <button
                key={directory.root}
                title={directory.root}
                aria-pressed={location === directory.root}
                className={directory.available === false ? 'unavailable' : ''}
                onClick={() => setLocation(directory.root)}
              >
                <HardDrive size={14} />
                <span>{gameDirectoryName(directory.root)}</span>
                {directory.available === false ? (
                  <span className="availability-dot" title="路径不可用" />
                ) : (
                  <small>
                    {
                      state.instances.filter((item) => item.local && item.resourceRoot === directory.root)
                        .length
                    }
                  </small>
                )}
              </button>
            ))}
          </div>
          <IconButton
            title="重新扫描游戏目录"
            disabled={state.scanningLocal}
            onClick={() => void run('instance.discover', { refresh: true }).catch(() => {})}
          >
            <RefreshCw size={15} className={state.scanningLocal ? 'spin' : ''} />
          </IconButton>
        </div>
      )}
      {selectedDirectory && (
        <div className="location-caption">
          <code title={selectedDirectory.root}>{selectedDirectory.root}</code>
          {selectedDirectory.available === false && <span>路径不可用</span>}
        </div>
      )}
      <div className="filters">
        <div className="segmented">
          <button className={!onlyFavorites ? 'selected' : ''} onClick={() => setFavorites(false)}>
            全部游戏
          </button>
          <button className={onlyFavorites ? 'selected' : ''} onClick={() => setFavorites(true)}>
            <Star size={14} />
            收藏
          </button>
        </div>
        <label className="search">
          <Search size={16} />
          <input
            aria-label="搜索实例"
            placeholder="搜索实例"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <IconButton title="回收站" onClick={() => void api<Instance[]>('instance.trash').then(setTrash)}>
          <Trash2 size={17} />
        </IconButton>
      </div>
      {selectedDirectory && !state.instances.some(inLocation) ? (
        <Empty
          title={selectedDirectory.available === false ? '这个目录暂时不可用' : '此目录暂无游戏实例'}
          detail={
            selectedDirectory.available === false
              ? '接回原磁盘后重新检测，接入记录会保留。'
              : '直接管理原目录中的模组、配置和存档。'
          }
        >
          {selectedDirectory.available !== false && (
            <Button primary onClick={() => importDirectory(selectedDirectory.root)}>
              选择游戏版本
            </Button>
          )}
        </Empty>
      ) : items.length === 0 && (!!query || onlyFavorites) ? (
        <Empty title="没有找到匹配的实例" />
      ) : (
        <div className="instance-grid">
          {items.map((i) => {
            const active = state.running[i.id],
              starting = !active && startingGames.has(i.id),
              job = state.jobs.find((j) => j.instanceId === i.id && j.status === 'running')
            return (
              <article className="instance-card" key={i.id}>
                <button className="instance-open" onClick={() => open(i.id)}>
                  <InstanceCover item={i} />
                  <div className="instance-label">
                    <InstanceIcon item={i} />
                    <div className="instance-label-text">
                      <h2>{i.name}</h2>
                      <span>
                        {loaderNames[i.loader]}
                        {i.loaderVersion ? ' ' + i.loaderVersion : ''}
                      </span>
                    </div>
                  </div>
                </button>
                <div className="card-artwork-action">
                  <IconButton title={`自定义外观：${i.name}`} onClick={() => setArtworkId(i.id)}>
                    <Camera size={16} />
                  </IconButton>
                </div>
                <div className="instance-card-footer">
                  <span
                    role="status"
                    className={
                      active
                        ? 'running-label'
                        : starting
                          ? 'launching-label'
                          : i.unavailable
                            ? 'unavailable-label'
                            : 'muted'
                    }
                  >
                    {active
                      ? '游戏运行中'
                      : starting
                        ? '正在启动…'
                        : i.unavailable
                          ? '路径不可用'
                          : job
                            ? '安装中'
                            : i.status === 'ready'
                              ? i.lastPlayed
                                ? date(i.lastPlayed)
                                : '准备就绪'
                              : i.status === 'error'
                                ? '安装需要重试'
                                : '等待安装'}
                  </span>
                  <div className="actions">
                    <IconButton
                      title={i.favorite ? '取消收藏' : '收藏实例'}
                      onClick={() =>
                        void run('instance.patch', { id: i.id, favorite: !i.favorite }).catch(() => {})
                      }
                    >
                      <Star size={15} fill={i.favorite ? 'currentColor' : 'none'} />
                    </IconButton>
                    <IconButton
                      title={
                        active
                          ? '关闭游戏'
                          : starting
                            ? '正在启动…'
                            : i.status === 'ready'
                              ? '启动游戏'
                              : '查看实例'
                      }
                      busy={starting}
                      disabled={!!job || Boolean(i.unavailable && !active)}
                      onClick={() => {
                        if (active) {
                          void run('game.stop', { id: i.id }).catch(() => {})
                          return
                        }
                        if (i.status !== 'ready') {
                          open(i.id)
                          return
                        }
                        launchGame(i.id)
                      }}
                    >
                      {starting ? (
                        <Loader2 size={16} className="spin launch-spinner" aria-hidden="true" />
                      ) : active ? (
                        <Square size={13} />
                      ) : (
                        <Play size={15} fill="currentColor" />
                      )}
                    </IconButton>
                  </div>
                </div>
                {job && (
                  <div className="card-progress">
                    <span
                      style={{
                        width: job.total ? Math.min(100, (job.progress / job.total) * 100) + '%' : '24%'
                      }}
                    />
                  </div>
                )}
              </article>
            )
          })}
          <NewInstanceCard onClick={create} />
        </div>
      )}
      <MotionPresence>
        {trash && (
          <Modal title="实例回收站" close={() => setTrash(undefined)}>
            {trash.length > 0 && (
              <div className="trash-toolbar">
                <span className="muted">{trash.length} 个条目</span>
                <Button
                  small
                  danger
                  onClick={() =>
                    confirm(
                      '清空回收站',
                      '永久删除回收站中的 Moko 文件和记录。本地接入的原游戏目录会保留。',
                      async () => {
                        try {
                          await run('instance.emptyTrash', { confirmed: true }, '回收站已清空')
                        } finally {
                          setTrash(await api<Instance[]>('instance.trash'))
                        }
                      }
                    )
                  }
                >
                  <Trash2 size={14} />
                  清空回收站
                </Button>
              </div>
            )}
            {trash.length === 0 ? (
              <p className="muted">回收站是空的。</p>
            ) : (
              trash.map((i) => (
                <div className="list-row trash-row" key={i.id}>
                  <InstanceIcon item={i} />
                  <div className="trash-item-name">
                    <strong>{i.name}</strong>
                    <small>{i.local ? '本地接入记录 · 原游戏保留' : 'Moko 实例文件'}</small>
                  </div>
                  <div className="actions">
                    <Button
                      small
                      onClick={() =>
                        void run('instance.restore', { id: i.id }, '实例已恢复')
                          .then(() => setTrash(trash.filter((x) => x.id !== i.id)))
                          .catch(() => {})
                      }
                    >
                      恢复实例
                    </Button>
                    <Button
                      small
                      danger
                      onClick={() =>
                        confirm(
                          '永久删除',
                          i.local
                            ? `删除“${i.name}”的 Moko 接入记录，原游戏文件会保留。`
                            : `永久删除“${i.name}”的实例文件，此操作无法撤销。`,
                          async () => {
                            try {
                              await run('instance.purge', { id: i.id, confirmed: true }, '已永久删除')
                            } finally {
                              setTrash(await api<Instance[]>('instance.trash'))
                            }
                          }
                        )
                      }
                    >
                      <Trash2 size={13} />
                      永久删除
                    </Button>
                  </div>
                </div>
              ))
            )}
          </Modal>
        )}
      </MotionPresence>
      <MotionPresence>
        {artworkId && state.instances.find((i) => i.id === artworkId) && (
          <AppearanceDialog
            item={state.instances.find((i) => i.id === artworkId)!}
            run={run}
            close={() => setArtworkId(undefined)}
          />
        )}
      </MotionPresence>
    </>
  )
}
function gameDirectoryName(root: string) {
  const parts = root.replaceAll('\\', '/').split('/').filter(Boolean)
  return (parts.at(-1) === '.minecraft' ? parts.at(-2) : parts.at(-1)) || root
}
function InstallPage({ state, run, done }: { state: Snapshot; run: Run; done: (id: string) => void }) {
  const versions = useQuery<Catalog<GameVersion[]>>('versions', () => api('versions')),
    [channel, setChannel] = useState('release'),
    [query, setQuery] = useState(''),
    [selected, setSelected] = useState(''),
    [loader, setLoader] = useState<Loader>('vanilla'),
    [loaderVersion, setLoaderVersion] = useState(''),
    [name, setName] = useState(''),
    [autoJava, setAutoJava] = useState(true),
    [busy, setBusy] = useState(false)
  const loaderKey = `${selected}:${loader}`
  const loaders = useQuery(loaderKey, async () => ({
    key: loaderKey,
    catalog:
      selected && loader !== 'vanilla'
        ? await api<Catalog<string[]>>('loaders', { game: selected, loader })
        : undefined
  }))
  const loaderCatalog =
    loaders.data?.key === loaderKey && !loaders.loading && !loaders.error ? loaders.data.catalog : undefined
  const loaderVersions = loaderCatalog?.data ?? []
  useEffect(() => {
    setLoaderVersion('')
  }, [selected, loader])
  const rows =
    versions.data?.data.filter(
      (v) => (channel === 'all' || v.type === channel) && v.id.toLowerCase().includes(query.toLowerCase())
    ) ?? []
  return (
    <>
      <header className="page-toolbar">
        <div>
          <h1>下载游戏</h1>
        </div>
        <Button
          onClick={() => {
            void api('versions', { refresh: true })
              .then(() => versions.reload())
              .catch(() => versions.reload())
          }}
        >
          <RefreshCw size={16} />
          刷新目录
        </Button>
      </header>
      <div className="install-layout">
        <section className="version-browser">
          <div className="filters">
            <div className="segmented">
              {[
                ['release', '正式版'],
                ['snapshot', '快照'],
                ['all', '全部']
              ].map(([id, label]) => (
                <button key={id} className={channel === id ? 'selected' : ''} onClick={() => setChannel(id)}>
                  {label}
                </button>
              ))}
            </div>
            <label className="search">
              <Search size={15} />
              <input
                aria-label="搜索游戏版本"
                placeholder="查找版本"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>
          {versions.error ? (
            <ErrorBox error={versions.error} retry={versions.reload} />
          ) : versions.loading ? (
            <Busy />
          ) : (
            <>
              <div className="list-caption">
                <span>版本</span>
                <span>发布日期</span>
              </div>
              {versions.data?.stale && <div className="notice">网络暂不可用，正在显示已缓存的版本目录。</div>}
              <div
                className="version-list"
                role="region"
                aria-label="游戏版本列表"
                tabIndex={0}
                key={channel + ':' + query}
              >
                {rows.slice(0, 400).map((v) => (
                  <button
                    className={'version-row ' + (selected === v.id ? 'selected' : '')}
                    key={v.id}
                    onClick={() => {
                      setSelected(v.id)
                      setName('')
                    }}
                  >
                    <span className={'version-icon ' + (v.type === 'release' ? '' : 'snapshot')}>
                      <Box size={20} />
                    </span>
                    <div>
                      <strong>{v.id}</strong>
                      <span>
                        {v.type === 'release' ? '正式版' : v.type === 'snapshot' ? '快照' : '历史版本'}
                      </span>
                    </div>
                    <time>{v.releaseTime.slice(0, 10)}</time>
                    {selected === v.id ? <Check size={17} /> : <ChevronRight size={16} />}
                  </button>
                ))}
                {!rows.length && <Empty title="没有匹配的版本" />}
              </div>
            </>
          )}
        </section>
        <section className="install-options">
          <h2>创建游戏实例</h2>
          <label>
            游戏版本
            <input readOnly value={selected} placeholder="从左侧选择一个版本" />
          </label>
          <label>
            实例名称
            <input
              value={name}
              placeholder={selected ? `Minecraft ${selected}` : '为你的实例起个名字'}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            加载器
            <Select aria-label="加载器" value={loader} onValueChange={(value) => setLoader(value as Loader)}>
              {Object.entries(loaderNames).map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </Select>
          </label>
          {loader !== 'vanilla' && (
            <label>
              加载器版本
              <Select
                aria-label="加载器版本"
                value={loaderVersion}
                onValueChange={(value) => setLoaderVersion(value)}
                disabled={!loaderVersions.length}
              >
                <option value="">
                  {!selected
                    ? '请先选择游戏版本'
                    : loaders.loading
                      ? '正在获取版本…'
                      : loaders.error
                        ? '加载失败'
                        : loaderVersions.length
                          ? '使用最新兼容版本'
                          : '没有兼容版本'}
                </option>
                {loaderVersions.map((v) => <option key={v}>{v}</option>)}
              </Select>
              {loaders.error && (
                <ErrorBox error="版本列表获取失败" retry={loaders.reload} details={loaders.error} />
              )}
              {loaderCatalog?.stale && <div className="notice">正在显示已缓存的加载器版本。</div>}
            </label>
          )}
          <label className="checkbox">
            <input type="checkbox" checked={autoJava} onChange={(e) => setAutoJava(e.target.checked)} />
            缺少合适的 Java 时自动安装
          </label>
          <div className="download-note">
            <HardDrive size={18} />
            <span>将下载游戏、依赖和资源。现代版本通常约 0.5–2 GB，已有缓存会自动校验复用。</span>
          </div>
          <Button
            primary
            disabled={!selected || busy || (loader !== 'vanilla' && !loaderVersions.length)}
            onClick={() => {
              setBusy(true)
              void run(
                'instance.create',
                {
                  name: name.trim() || `Minecraft ${selected}`,
                  game: selected,
                  loader,
                  loaderVersion: loaderVersion || undefined,
                  allowJava: autoJava
                },
                '安装任务已创建'
              )
                .then((r) => done(r.instance.id))
                .catch(() => {})
                .finally(() => setBusy(false))
            }}
          >
            {busy ? <Loader2 size={17} className="spin" /> : <ArrowDownToLine size={17} />}下载并创建
          </Button>
        </section>
      </div>
    </>
  )
}
function AppearanceDialog({ item, run, close }: { item: Instance; run: Run; close: () => void }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const change = async (slot: 'cover' | 'icon', reset = false) => {
    setError('')
    setBusy(true)
    try {
      const file = reset ? undefined : await api<string | null>('dialog.image')
      if (!reset && !file) return
      await run(
        'instance.artwork',
        { id: item.id, slot, ...(reset ? { reset: true } : { path: file }) },
        reset ? '已恢复默认图片' : slot === 'cover' ? '封面已更新' : '实例图标已更新'
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="自定义外观" close={close}>
      <div className="artwork-preview">
        <InstanceCover item={item} />
        <div className="artwork-preview-identity">
          <InstanceIcon item={item} />
          <div>
            <strong>{item.name}</strong>
            <span>
              Minecraft {item.minecraft} · {loaderNames[item.loader]}
            </span>
          </div>
        </div>
      </div>
      <div className="artwork-setting-row">
        <div>
          <strong>实例封面</strong>
          <span>横向图片会更适合卡片。</span>
        </div>
        <Button small disabled={busy} onClick={() => void change('cover')}>
          <ImagePlus size={15} />
          选择封面
        </Button>
        <IconButton
          title="恢复默认封面"
          disabled={busy || !item.artwork?.cover}
          onClick={() => void change('cover', true)}
        >
          <RotateCcw size={16} />
        </IconButton>
      </div>
      <div className="artwork-setting-row">
        <div>
          <strong>实例图标</strong>
          <span>用于游戏列表和详情页头像。</span>
        </div>
        <Button small disabled={busy} onClick={() => void change('icon')}>
          <ImagePlus size={15} />
          选择图标
        </Button>
        <IconButton
          title="恢复默认图标"
          disabled={busy || !item.artwork?.icon}
          onClick={() => void change('icon', true)}
        >
          <RotateCcw size={16} />
        </IconButton>
      </div>
      {error && <ErrorBox error={error} />}
      <div className="modal-actions">
        <Button disabled={busy} onClick={close}>
          完成
        </Button>
      </div>
    </Modal>
  )
}
function ImportDialog({
  type,
  initialPath,
  run,
  close,
  done
}: {
  type: 'pack' | 'directory'
  initialPath?: string
  run: Run
  close: () => void
  done: (id?: string) => void
}) {
  const [file, setFile] = useState(''),
    [info, setInfo] = useState<any>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [directories, setDirectories] = useState<LocalGameDirectory[]>([]),
    [discovering, setDiscovering] = useState(type === 'directory' && !initialPath),
    [name, setName] = useState(''),
    [version, setVersion] = useState('')
  const manuallyChosen = useRef(false)
  const inspect = async (value: string) => {
    setError('')
    setInfo(undefined)
    setBusy(true)
    try {
      setFile(value)
      const result = await api(type === 'pack' ? 'pack.inspect' : 'instance.inspect', { path: value })
      setInfo(result)
      setName(result.name ?? '')
      setVersion(result.preferredVersion ?? result.versions?.[0]?.id ?? '')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const choose = async () => {
    try {
      manuallyChosen.current = true
      const value = await api<string | null>(type === 'pack' ? 'dialog.pack' : 'dialog.directory')
      if (value) await inspect(value)
    } catch (error) {
      setError((error as Error).message)
    }
  }
  useEffect(() => {
    let active = true
    if (initialPath) void inspect(initialPath)
    else if (type === 'pack') void choose()
    else {
      void api<LocalGameDirectory[]>('instance.discover')
        .then(async (found) => {
          if (!active) return
          setDirectories(found)
          const available = found.find((directory) => directory.available !== false)
          if (available && !manuallyChosen.current) await inspect(available.root)
        })
        .catch((e) => {
          if (active) setError((e as Error).message)
        })
        .finally(() => {
          if (active) setDiscovering(false)
        })
    }
    return () => {
      active = false
    }
  }, [])
  return (
    <Modal title={type === 'pack' ? '导入整合包' : '导入本地游戏'} close={close}>
      <div className="form-stack">
        {type === 'directory' && (
          <>
            {discovering && (
              <div className="discovery-loading">
                <Loader2 size={15} className="spin" />
                正在查找本机已有游戏
              </div>
            )}
            <div className="discovery-caption">
              <span>直接管理原目录</span>
              <button
                disabled={discovering || busy}
                onClick={() => {
                  setDiscovering(true)
                  void api<LocalGameDirectory[]>('instance.discover', { refresh: true })
                    .then(setDirectories)
                    .catch((e) => setError((e as Error).message))
                    .finally(() => setDiscovering(false))
                }}
              >
                <RefreshCw size={13} />
                重新检测
              </button>
            </div>
            {directories.length > 0 && (
              <div className="local-directories" aria-label="本机已有游戏目录">
                {directories.map((directory) => (
                  <button
                    key={directory.root}
                    className={file === directory.root ? 'selected' : ''}
                    disabled={busy || directory.available === false}
                    onClick={() => {
                      manuallyChosen.current = true
                      void inspect(directory.root)
                    }}
                  >
                    <FolderOpen size={21} />
                    <span>
                      <strong>
                        本机已有{' '}
                        <small>
                          {gameDirectoryName(directory.root)} ·{' '}
                          {directory.available === false ? '路径不可用' : `${directory.versionCount} 个版本`}
                        </small>
                      </strong>
                      <code title={directory.root}>{directory.root}</code>
                    </span>
                    {file === directory.root && <Check size={17} />}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        <Button onClick={() => void choose()}>
          <FolderOpen size={16} />
          {type === 'directory' ? '选择其他目录' : file ? '重新选择' : '选择文件或目录'}
        </Button>
        {file && !directories.some((directory) => directory.root === file) && (
          <div className="path-box">{file}</div>
        )}
        {busy && <Busy />}
        {error && <ErrorBox error={error} />}{' '}
        {info && (
          <>
            <label>
              实例名称
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="保留原名称" />
            </label>
            {type === 'directory' ? (
              <label>
                游戏版本
                <Select aria-label="游戏版本" value={version} onValueChange={(value) => setVersion(value)}>
                  {info.versions?.map((v: any) => (
                    <option key={v.id} value={v.id}>
                      {v.id === v.game && v.loader === 'vanilla'
                        ? v.id
                        : `${v.id} · ${v.game} · ${loaderNames[v.loader]}`}
                    </option>
                  ))}
                </Select>
                {!info.versions?.length && (
                  <span className="field-error">
                    此目录没有可用版本，请检查版本 JSON 和游戏 JAR，或在原启动器修复。
                  </span>
                )}
              </label>
            ) : (
              <div className="notice">
                <Package size={17} />
                {info.minecraft} · {loaderNames[info.loader]} {info.loaderVersion ?? ''}
              </div>
            )}
            <p className="muted">
              {type === 'pack'
                ? '安装时会下载整合包需要的游戏、Java 和资源。'
                : '模组、配置和存档直接在原位置管理，游戏文件不复制。'}
            </p>
          </>
        )}
      </div>
      <div className="modal-actions">
        <Button onClick={close}>取消</Button>
        <Button
          primary
          disabled={!info || busy || (type === 'directory' && !version)}
          onClick={() => {
            setBusy(true)
            void run(
              type === 'pack' ? 'pack.import' : 'instance.import',
              { path: file, name, version },
              type === 'pack' ? '导入任务已创建' : '本地接入任务已创建'
            )
              .then((r) => done(r?.instance?.id))
              .catch(() => {})
              .finally(() => setBusy(false))
          }}
        >
          导入{type === 'pack' ? '并安装' : ''}
        </Button>
      </div>
    </Modal>
  )
}
function InstanceView({
  item,
  state,
  starting,
  launchGame,
  back,
  run,
  confirm,
  discover
}: {
  item: Instance
  state: Snapshot
  starting: boolean
  launchGame: () => void
  back: () => void
  run: Run
  confirm: (t: string, b: string, a: () => Promise<any>) => void
  discover: (kind: ContentKind) => void
}) {
  const [tab, setTab] = useState('overview'),
    [menu, setMenu] = useState(false),
    [appearance, setAppearance] = useState(false),
    [revision, setRevision] = useState(0)
  const menuRoot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = menuRoot.current
    if (!menu || !root) return
    const trigger = root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')
    const items = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    items[0]?.focus({ preventScroll: true })
    const outside = (event: PointerEvent) => {
      if (!root.contains(event.target as Node)) setMenu(false)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopImmediatePropagation()
        }
        trigger?.focus({ preventScroll: true })
        setMenu(false)
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault()
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        items[next]?.focus({ preventScroll: true })
      }
    }
    const blur = () => setMenu(false)
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', blur)
    }
  }, [menu])
  const busy = state.jobs.find((j) => j.instanceId === item.id && j.status === 'running'),
    running = state.running[item.id]
  const tabs = [
    ['overview', '概览'],
    ['mods', '模组'],
    ['resourcepacks', '资源包'],
    ['shaderpacks', '光影'],
    ['backups', '存档备份'],
    ['settings', '实例设置']
  ]
  const completed = state.jobs
    .filter((j) => j.instanceId === item.id && j.finishedAt)
    .map((j) => j.id + j.status)
    .join(',')
  const content = useQuery<ContentFile[]>(item.id + tab + revision + completed, () =>
    ['mods', 'resourcepacks', 'shaderpacks'].includes(tab)
      ? api('content.list', { id: item.id, kind: tab })
      : Promise.resolve([])
  )
  const backups = useQuery<Backup[]>(item.id + tab + revision + completed, () =>
    tab === 'backups' ? api('instance.backups', { id: item.id }) : Promise.resolve([])
  )
  const localRun: Run = async (c, i, m) => {
    const r = await run(c, i, m)
    setRevision((n) => n + 1)
    return r
  }
  const [updates, setUpdates] = useState<{ file: string; version: ResourceVersion }[]>()
  useEffect(() => {
    if (item.source && !item.artwork?.project)
      void run('instance.artwork.project', { id: item.id }).catch(() => {})
  }, [item.id])
  const launch = () => {
    if (running) void run('game.stop', { id: item.id }, '游戏已关闭').catch(() => {})
    else if (item.status === 'ready') launchGame()
    else void run('instance.install', { id: item.id }, '安装任务已创建').catch(() => {})
  }
  return (
    <>
      <header className="page-toolbar instance-toolbar">
        <div className="actions">
          <IconButton title="返回实例列表" onClick={back}>
            <ChevronLeft size={20} />
          </IconButton>
          <button
            className="instance-avatar-button"
            aria-label="更换实例图标"
            title="更换实例图标"
            onClick={() => setAppearance(true)}
          >
            <InstanceIcon item={item} />
          </button>
          <div>
            <h1>{item.name}</h1>
            <span className="muted">
              Minecraft {item.minecraft} · {loaderNames[item.loader]} {item.loaderVersion ?? ''}
            </span>
          </div>
        </div>
        <div className="actions">
          <IconButton
            title="打开实例目录"
            onClick={() => void run('folder.open', { id: item.id }).catch(() => {})}
          >
            <FolderOpen size={18} />
          </IconButton>
          <div className="menu-container" ref={menuRoot}>
            <button
              type="button"
              className="icon-button"
              title="更多实例操作"
              aria-label="更多实例操作"
              aria-haspopup="menu"
              aria-expanded={menu}
              aria-controls={menu ? 'instance-actions-menu' : undefined}
              onClick={() => setMenu(!menu)}
            >
              <MoreHorizontal size={20} />
            </button>
            <MotionPresence>
              {menu && (
                <div className="dropdown" id="instance-actions-menu" role="menu" aria-label="实例操作">
                  {[
                    ['自定义外观', async () => setAppearance(true)],
                    ['复制实例', () => run('instance.clone', { id: item.id }, '复制任务已创建')],
                    [
                      '导出整合包',
                      async () => {
                        const dest = await api<string | null>('dialog.export', { name: item.name })
                        if (dest) await run('instance.export', { id: item.id, path: dest }, '导出任务已创建')
                      }
                    ],
                    ['校验并修复', () => run('instance.install', { id: item.id }, '修复任务已创建')],
                    [
                      '移到回收站',
                      () => {
                        confirm(
                          '移到回收站',
                          `“${item.name}”的文件会保留，可在实例回收站恢复。`,
                          async () => {
                            await run('instance.remove', { id: item.id }, '实例已移到回收站')
                            back()
                          }
                        )
                        return Promise.resolve()
                      }
                    ]
                  ].map(([label, fn]) => (
                    <button
                      key={String(label)}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        menuRoot.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus()
                        setMenu(false)
                        void (fn as () => Promise<any>)().catch(() => {})
                      }}
                    >
                      {String(label)}
                    </button>
                  ))}
                </div>
              )}
            </MotionPresence>
          </div>
          <Button
            primary
            className="instance-launch-button"
            aria-busy={starting || undefined}
            disabled={starting || !!busy || Boolean(item.unavailable && !running)}
            onClick={launch}
          >
            {starting ? (
              <Loader2 size={16} className="spin launch-spinner" aria-hidden="true" />
            ) : running ? (
              <Square size={14} />
            ) : (
              <Play size={16} fill="currentColor" />
            )}
            {starting
              ? '正在启动…'
              : running
                ? '关闭游戏'
                : item.status === 'ready'
                  ? '启动游戏'
                  : '安装 / 重试'}
          </Button>
        </div>
      </header>
      {busy && (
        <div className="job-banner">
          <Loader2 className="spin" size={17} />
          <span>{busy.detail}</span>
          <span className="muted">
            {busy.total ? `${Math.min(100, (busy.progress / busy.total) * 100).toFixed(0)}%` : ''}
          </span>
          <Button small onClick={() => void run('task.cancel', { id: busy.id }).catch(() => {})}>
            取消
          </Button>
        </div>
      )}
      {!busy && item.pack?.complete === false && (
        <div className="notice error" role="status">
          <AlertCircle size={18} />
          <span>整合包安装尚未完成，模组和配置还未就绪。点击“安装 / 重试”继续下载，已校验的文件会复用。</span>
        </div>
      )}
      {!busy && item.contentInstall?.complete === false && (
        <div className="notice error" role="status">
          <AlertCircle size={18} />
          <span>游戏与资源安装尚未完成。点击“安装 / 重试”继续，已下载并校验的文件会复用。</span>
        </div>
      )}
      {item.unavailable && (
        <div className="notice unavailable-notice" role="status">
          <AlertCircle size={17} />
          <span>{item.unavailable}</span>
          <Button
            small
            disabled={state.scanningLocal}
            onClick={() => void run('instance.discover', { refresh: true }).catch(() => {})}
          >
            <RefreshCw size={13} />
            重新检测
          </Button>
        </div>
      )}
      {item.local && (
        <div className="instance-location-line">
          <HardDrive size={13} />
          <code title={item.local.gamePath}>{item.local.gamePath}</code>
          <span>原位管理</span>
        </div>
      )}
      <div className="tabs">
        {tabs.map(([id, title]) => (
          <button
            key={id}
            className={tab === id ? 'active' : ''}
            onClick={() => moveTo(() => setTab(id), tab === id)}
          >
            {title}
          </button>
        ))}
      </div>
      {tab === 'overview' && (
        <div className="instance-overview">
          <section className="instance-summary visual-summary">
            <InstanceCover item={item} className="summary-cover" showBadges={false} />
            <div className="summary-identity">
              <button
                className="summary-icon artwork-avatar"
                aria-label="自定义实例头像"
                title="自定义实例头像"
                onClick={() => setAppearance(true)}
              >
                <InstanceIcon item={item} />
              </button>
              <div>
                <span
                  role="status"
                  className={running ? 'badge success' : starting ? 'badge launching-label' : 'badge'}
                >
                  {running
                    ? '正在运行'
                    : starting
                      ? '正在启动…'
                      : item.status === 'ready'
                        ? '准备就绪'
                        : item.status === 'error'
                          ? '安装需要重试'
                          : '等待安装'}
                </span>
                {item.origin === 'local' && <span className="badge local-origin">本机已有</span>}
                <h2>{item.name}</h2>
                <p>
                  Minecraft {item.minecraft} · {loaderNames[item.loader]}
                </p>
              </div>
            </div>
            <button className="summary-cover-edit" onClick={() => setAppearance(true)}>
              <Camera size={15} />
              更换封面
            </button>
          </section>
          <div className="overview-stats">
            <div>
              <span>分配内存</span>
              <strong>
                {state.running[item.id]?.maxMemory ? (
                  <>
                    {(state.running[item.id].maxMemory! / 1024).toFixed(2)} <small>GB</small>
                  </>
                ) : item.memoryMode === 'auto' ||
                  (item.memoryMode === 'inherit' && state.settings.memoryMode !== 'manual') ? (
                  '自动'
                ) : (
                  <>
                    {((item.memoryMode === 'inherit' ? state.settings.memory : item.memory) / 1024).toFixed(
                      1
                    )}{' '}
                    <small>GB</small>
                  </>
                )}
              </strong>
            </div>
            <div>
              <span>累计游玩</span>
              <strong>
                {item.playTime < 3600 ? Math.floor(item.playTime / 60) : Math.floor(item.playTime / 3600)}{' '}
                <small>{item.playTime < 3600 ? '分钟' : '小时'}</small>
              </strong>
            </div>
            <div>
              <span>上次启动</span>
              <strong className="date-value">{item.lastPlayed ? date(item.lastPlayed) : '尚未游玩'}</strong>
            </div>
          </div>
          <section className="section">
            <h3>游戏账号</h3>
            <Select
              aria-label="当前游戏账号"
              value={state.selectedAccount ?? ''}
              onValueChange={(value) => void run('account.select', { id: value }).catch(() => {})}
            >
              <option value="" disabled>
                请在游戏账号页添加账号
              </option>
              {state.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.kind === 'microsoft' ? 'Microsoft' : '离线'}
                </option>
              ))}
            </Select>
          </section>
          <section className="section">
            <h3>最近游戏日志</h3>
            <LogView lines={state.logs.filter((l) => l.instanceId === item.id).slice(-80)} />
          </section>
        </div>
      )}
      <MotionPresence>
        {appearance && <AppearanceDialog item={item} run={run} close={() => setAppearance(false)} />}
      </MotionPresence>
      {['mods', 'resourcepacks', 'shaderpacks'].includes(tab) && (
        <ContentPanel
          key={item.id + tab}
          id={item.id}
          kind={tab as ContentKind}
          files={content.data}
          error={content.error}
          loading={content.loading}
          disabled={!!busy || !!running}
          run={run}
          refresh={() => setRevision((n) => n + 1)}
          download={() => discover(tab as ContentKind)}
          checkUpdates={() =>
            void run('content.updates', { id: item.id })
              .then(setUpdates)
              .catch(() => {})
          }
          confirm={confirm}
        />
      )}
      {tab === 'backups' && (
        <div className="panel-content">
          <div className="sub-toolbar">
            <span className="muted">包含存档、配置与实例内容</span>
            <Button
              primary
              small
              disabled={!!busy || !!running}
              onClick={() =>
                void localRun('instance.backup', { id: item.id }, '备份任务已创建').catch(() => {})
              }
            >
              <Plus size={16} />
              创建备份
            </Button>
          </div>
          <Button
            small
            onClick={() => {
              setRevision((n) => n + 1)
            }}
          >
            <RefreshCw size={14} />
            刷新备份
          </Button>
          {backups.loading ? (
            <Busy />
          ) : backups.error ? (
            <ErrorBox error={backups.error} retry={backups.reload} />
          ) : !backups.data?.length ? (
            <Empty title="还没有备份" detail="更新整合包或更改内容前，可以先备份这个实例。" />
          ) : (
            backups.data.map((b) => (
              <div className="file-row" key={b.name}>
                <FileArchive size={20} />
                <div>
                  <strong>{date(b.createdAt)}</strong>
                  <span>{size(b.size)}</span>
                </div>
                <Button
                  small
                  disabled={!!busy || !!running}
                  onClick={() =>
                    confirm('恢复此备份', '当前实例会先创建一份安全备份，再恢复所选内容。', () =>
                      localRun(
                        'instance.restoreBackup',
                        { id: item.id, name: b.name, confirmed: true },
                        '恢复任务已创建'
                      )
                    )
                  }
                >
                  恢复备份
                </Button>
              </div>
            ))
          )}
        </div>
      )}
      {tab === 'settings' && (
        <InstanceSettings key={item.id} item={item} state={state} run={run} disabled={!!busy || !!running} />
      )}
      <MotionPresence>
        {updates && (
          <Modal title="资源更新" close={() => setUpdates(undefined)}>
            {!updates.length ? (
              <p>已管理的启用资源都是当前兼容版本。</p>
            ) : (
              updates.map((u) => (
                <div className="list-row" key={u.file}>
                  <div>
                    <strong>{u.file}</strong>
                    <p className="muted">{u.version.version_number}</p>
                  </div>
                  <Button
                    small
                    disabled={!!busy || !!running}
                    onClick={() =>
                      void localRun(
                        'resources.install',
                        {
                          id: item.id,
                          project: u.version.project_id,
                          version: u.version.id,
                          kind: u.file.split('/')[0]
                        },
                        '更新任务已创建'
                      )
                        .then(() => setUpdates(undefined))
                        .catch(() => {})
                    }
                  >
                    更新
                  </Button>
                </div>
              ))
            )}
          </Modal>
        )}
      </MotionPresence>
    </>
  )
}
function InstanceSettings({
  item,
  state,
  run,
  disabled
}: {
  item: Instance
  state: Snapshot
  run: Run
  disabled: boolean
}) {
  const [name, setName] = useState(item.name),
    [memory, setMemory] = useState(item.memory),
    [memoryMode, setMemoryMode] = useState<InstanceMemoryMode>(item.memoryMode ?? 'manual'),
    [width, setWidth] = useState(item.width),
    [height, setHeight] = useState(item.height),
    [java, setJava] = useState(item.javaPath ?? ''),
    [args, setArgs] = useState(item.jvmArgs.join('\n'))
  useEffect(() => {
    void run('java.scan', { refresh: false }).catch(() => {})
  }, [])
  return (
    <div className="settings-form">
      <section>
        <h3>常规</h3>
        <label>
          实例名称
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <MemorySettings
          item={item}
          settings={state.settings}
          mode={memoryMode}
          memory={memory}
          onMode={setMemoryMode}
          onMemory={setMemory}
        />
        <div className="form-columns">
          <label>
            窗口宽度
            <input
              type="number"
              value={width}
              min="640"
              max="7680"
              onChange={(e) => setWidth(Number(e.target.value))}
            />
          </label>
          <label>
            窗口高度
            <input
              type="number"
              value={height}
              min="360"
              max="4320"
              onChange={(e) => setHeight(Number(e.target.value))}
            />
          </label>
        </div>
      </section>
      <section>
        <h3>运行环境</h3>
        <label>
          Java
          <Select aria-label="Java" value={java} onValueChange={(value) => setJava(value)}>
            <option value="">自动匹配游戏版本</option>
            {state.java.map((j) => (
              <option key={j.path} value={j.path}>
                Java {j.version} · {j.path}
              </option>
            ))}
          </Select>
        </label>
        <label>
          JVM 参数
          <textarea
            rows={4}
            value={args}
            placeholder="每行一个参数；内存大小请在上方调整"
            onChange={(e) => setArgs(e.target.value)}
          />
        </label>
      </section>
      <Button
        primary
        disabled={disabled}
        onClick={() =>
          void run(
            'instance.patch',
            {
              id: item.id,
              name,
              ...(memoryMode === 'manual' ? { memory } : {}),
              memoryMode,
              width,
              height,
              javaPath: java,
              jvmArgs: args
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean)
            },
            '实例设置已保存'
          ).catch(() => {})
        }
      >
        <Check size={16} />
        保存设置
      </Button>
    </div>
  )
}
function Discover({
  state,
  run,
  done,
  initial
}: {
  state: Snapshot
  run: Run
  done: (id: string) => void
  initial?: { id: string; kind: ContentKind }
}) {
  const [type, setType] = useState(
      initial?.kind === 'mods'
        ? 'mod'
        : initial?.kind === 'resourcepacks'
          ? 'resourcepack'
          : initial?.kind === 'shaderpacks'
            ? 'shader'
            : 'mod'
    ),
    [query, setQuery] = useState(''),
    [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0),
    [target, setTarget] = useState(
      initial?.id ?? state.selectedInstance ?? state.instances[0]?.id ?? NEW_INSTANCE
    ),
    [chosen, setChosen] = useState<ResourceHit>(),
    [follow, setFollow] = useState(Boolean(initial?.id ?? state.selectedInstance ?? state.instances[0]?.id)),
    [gameFilter, setGameFilter] = useState(''),
    [loaderFilter, setLoaderFilter] = useState(''),
    [category, setCategory] = useState(''),
    [sort, setSort] = useState('downloads')
  const instance = state.instances.find((i) => i.id === target)
  const game = follow && instance ? instance.minecraft : gameFilter,
    loader = follow && instance ? instance.loader : loaderFilter
  const games = useQuery<Catalog<GameVersion[]>>('resource-game-versions', () => api('versions'))
  const categories: Record<string, [string, string][]> = {
    mod: [
      ['optimization', '性能优化'],
      ['utility', '实用工具'],
      ['technology', '科技'],
      ['magic', '魔法'],
      ['adventure', '冒险'],
      ['worldgen', '世界生成'],
      ['decoration', '装饰'],
      ['equipment', '装备'],
      ['mobs', '生物'],
      ['storage', '存储'],
      ['food', '食物'],
      ['transportation', '交通'],
      ['library', '前置依赖']
    ],
    modpack: [
      ['optimization', '性能优化'],
      ['lightweight', '轻量'],
      ['adventure', '冒险'],
      ['quests', '任务'],
      ['technology', '科技'],
      ['magic', '魔法'],
      ['combat', '战斗'],
      ['multiplayer', '多人'],
      ['challenging', '挑战'],
      ['kitchen-sink', '综合']
    ],
    resourcepack: [
      ['vanilla-like', '原版风格'],
      ['realistic', '写实'],
      ['simplistic', '简约'],
      ['modded', '模组扩展'],
      ['gui', '界面'],
      ['audio', '音效'],
      ['models', '模型'],
      ['16x', '16×'],
      ['32x', '32×'],
      ['64x', '64×'],
      ['128x', '128×']
    ],
    shader: [
      ['low', '低配'],
      ['medium', '中等配置'],
      ['high', '高配'],
      ['vanilla-like', '原版风格'],
      ['realistic', '写实'],
      ['cartoon', '卡通'],
      ['fantasy', '幻想'],
      ['path-tracing', '路径追踪'],
      ['pbr', 'PBR'],
      ['reflections', '反射']
    ]
  }
  const results = useQuery<Catalog<{ hits: ResourceHit[]; total_hits: number }>>(
    JSON.stringify([type, search, offset, game, loader, category, sort]),
    () =>
      api('resources.search', {
        type,
        query: search,
        offset,
        game: game || undefined,
        loader: ['mod', 'modpack'].includes(type) ? loader || undefined : undefined,
        sort,
        categories: category ? [category] : []
      })
  )
  return (
    <>
      <header className="page-toolbar">
        <h1>资源中心</h1>
        <span className="provider-label">Modrinth</span>
      </header>
      <div className="filters resource-filters">
        <div className="segmented">
          {[
            ['modpack', '整合包'],
            ['mod', '模组'],
            ['resourcepack', '资源包'],
            ['shader', '光影']
          ].map(([id, title]) => (
            <button
              className={id === type ? 'selected' : ''}
              key={id}
              onClick={() => {
                setType(id)
                setCategory('')
                setOffset(0)
              }}
            >
              {title}
            </button>
          ))}
        </div>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault()
            setSearch(query)
            setOffset(0)
          }}
        >
          <Search size={16} />
          <input
            aria-label="搜索资源"
            value={query}
            placeholder="搜索中文名、英文名或关键词"
            onChange={(e) => setQuery(e.target.value)}
          />
          <button aria-label="提交搜索">
            <ChevronRight size={17} />
          </button>
        </form>
      </div>
      <div className="discover-layout">
        <aside className="discover-sidebar">
          <div className="filter-heading">
            <strong>
              <SlidersHorizontal size={15} />
              筛选作品
            </strong>
            <button
              onClick={() => {
                setFollow(false)
                setGameFilter('')
                setLoaderFilter('')
                setCategory('')
                setSort('downloads')
                setQuery('')
                setSearch('')
                setOffset(0)
              }}
            >
              清空
            </button>
          </div>
          <label className="filter-follow">
            <input
              type="checkbox"
              checked={follow}
              disabled={!instance}
              onChange={(e) => {
                setGameFilter(game)
                setLoaderFilter(loader)
                setFollow(e.target.checked)
                setOffset(0)
              }}
            />
            跟随目标实例
          </label>
          <div className="target-bar">
            <span>{type === 'modpack' ? '参考实例' : '安装到'}</span>
            <Select
              aria-label="目标实例"
              value={target}
              onValueChange={(value) => {
                setTarget(value)
                if (value === NEW_INSTANCE) setFollow(false)
                setOffset(0)
              }}
            >
              {state.instances.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} · {i.minecraft} · {loaderNames[i.loader]}
                </option>
              ))}
              <option value={NEW_INSTANCE}>新建 · 自动匹配版本与环境</option>
            </Select>
          </div>
          <label>
            游戏版本
            <Select
              aria-label="筛选游戏版本"
              value={game}
              onValueChange={(value) => {
                setLoaderFilter(loader)
                setFollow(false)
                setGameFilter(value.trim())
                setOffset(0)
              }}
            >
              <option value="">全部版本</option>
              {game &&
                !games.data?.data.some((version) => version.id === game && version.type === 'release') && (
                  <option value={game}>{game}</option>
                )}
              {games.data?.data
                .filter((version) => version.type === 'release')
                .map((version) => (
                  <option key={version.id} value={version.id}>
                    {version.id}
                  </option>
                ))}
            </Select>
            {games.loading && <small>正在读取版本列表…</small>}
            {games.error && <button onClick={games.reload}>版本列表加载失败，点击重试</button>}
          </label>
          {['mod', 'modpack'].includes(type) && (
            <label>
              加载器
              <Select
                aria-label="筛选加载器"
                value={loader}
                onValueChange={(value) => {
                  setGameFilter(game)
                  setFollow(false)
                  setLoaderFilter(value)
                  setOffset(0)
                }}
              >
                <option value="">全部加载器</option>
                {Object.entries(loaderNames).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label>
            排序
            <Select
              aria-label="资源排序"
              value={sort}
              onValueChange={(value) => {
                setSort(value)
                setOffset(0)
              }}
            >
              {[
                ['downloads', '下载最多'],
                ['relevance', '最相关'],
                ['follows', '收藏最多'],
                ['updated', '最近更新'],
                ['newest', '最新发布']
              ].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          <div className="category-filter">
            <strong>分类</strong>
            <div>
              <button
                className={!category ? 'selected' : ''}
                onClick={() => {
                  setCategory('')
                  setOffset(0)
                }}
              >
                全部
              </button>
              {categories[type].map(([id, name]) => (
                <button
                  key={id}
                  className={category === id ? 'selected' : ''}
                  onClick={() => {
                    setCategory(category === id ? '' : id)
                    setOffset(0)
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
        </aside>
        <section className="discover-results" aria-label="资源搜索结果">
          <div className="result-summary">
            <span>
              {results.loading
                ? '正在搜索…'
                : `找到 ${Intl.NumberFormat('zh-CN').format(results.data?.data.total_hits ?? 0)} 个作品`}
            </span>
            {(game || category) && (
              <span>
                {[game, categories[type].find(([id]) => id === category)?.[1]].filter(Boolean).join(' · ')}
              </span>
            )}
          </div>
          {results.error ? (
            <ErrorBox error={results.error} retry={results.reload} />
          ) : results.loading ? (
            <Busy />
          ) : (
            <>
              {results.data?.stale && <div className="notice">正在显示缓存结果。安装资源需要连接网络。</div>}
              <div className="resource-list" role="region" aria-label="在线资源列表" tabIndex={0}>
                {results.data?.data.hits.map((hit) => (
                  <button
                    className="resource-row"
                    data-resource-id={hit.project_id}
                    key={hit.project_id}
                    onClick={() => setChosen(hit)}
                  >
                    {hit.icon_url ? (
                      <img src={hit.icon_url} loading="lazy" alt="" />
                    ) : (
                      <span className="resource-placeholder">
                        <Package size={25} />
                      </span>
                    )}
                    <div>
                      <h2>{hit.localizedTitle ?? hit.title}</h2>
                      {hit.localizedTitle && <div className="resource-original">{hit.title}</div>}
                      <p>{hit.localizedDescription ?? hit.description}</p>
                      <small>
                        {hit.author} ·{' '}
                        {Intl.NumberFormat('zh-CN', { notation: 'compact' }).format(hit.downloads)} 次下载
                      </small>
                    </div>
                    <ChevronRight size={18} />
                  </button>
                ))}
              </div>
              {!results.data?.data.hits.length && <Empty title="没有找到匹配的作品" />}
              <div className="pagination">
                <Button small disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>
                  <ChevronLeft size={15} />
                  上一页
                </Button>
                <span>
                  {Math.floor(offset / 20) + 1} /{' '}
                  {Math.max(1, Math.ceil((results.data?.data.total_hits ?? 0) / 20))}
                </span>
                <Button
                  small
                  disabled={offset + 20 >= (results.data?.data.total_hits ?? 0)}
                  onClick={() => setOffset(offset + 20)}
                >
                  下一页
                  <ChevronRight size={15} />
                </Button>
              </div>
            </>
          )}
        </section>
      </div>
      <MotionPresence>
        {chosen && (
          <ResourceDetail
            hit={chosen}
            game={game}
            loader={loader}
            target={target}
            state={state}
            run={run}
            done={done}
            close={() => setChosen(undefined)}
          />
        )}
      </MotionPresence>
    </>
  )
}
function AccountsPage({
  state,
  run,
  confirm
}: {
  state: Snapshot
  run: Run
  confirm: (t: string, b: string, a: () => Promise<any>) => void
}) {
  const [offline, setOffline] = useState(false),
    [name, setName] = useState(''),
    [auth, setAuth] = useState<DeviceLogin>(),
    [authError, setAuthError] = useState(''),
    [copied, setCopied] = useState(false),
    [busy, setBusy] = useState(false),
    [pclOpen, setPclOpen] = useState(false),
    [pclPreview, setPclPreview] = useState<PclAccountPreview>(),
    [pclError, setPclError] = useState(''),
    [pclReading, setPclReading] = useState(false),
    [pclSyncing, setPclSyncing] = useState(false),
    [pclTarget, setPclTarget] = useState<string>(),
    [editing, setEditing] = useState<string>(),
    [editName, setEditName] = useState(''),
    [editModel, setEditModel] = useState<'classic' | 'slim'>('classic'),
    [skinPath, setSkinPath] = useState<string>(),
    [skinPreview, setSkinPreview] = useState<string>(),
    [resetSkin, setResetSkin] = useState(false),
    [editBusy, setEditBusy] = useState(false),
    [editError, setEditError] = useState('')
  const edited = state.accounts.find((a) => a.id === editing)
  const openAccount = (account: Account) => {
    setEditing(account.id)
    setEditName(account.name)
    setEditModel(account.skin?.model ?? 'classic')
    setSkinPath(undefined)
    setSkinPreview(undefined)
    setResetSkin(false)
    setEditError('')
  }
  const chooseSkin = async () => {
    setEditError('')
    setEditBusy(true)
    try {
      const file = await api<string | null>('dialog.skin')
      if (file) {
        const preview = await api<string>('account.skin.preview', { path: file })
        setSkinPath(file)
        setSkinPreview(preview)
        setResetSkin(false)
      }
    } catch (error) {
      setEditError((error as Error).message)
    } finally {
      setEditBusy(false)
    }
  }
  const saveAccount = () => {
    if (!edited) return
    setEditError('')
    setEditBusy(true)
    void run(
      'account.patch',
      { id: edited.id, name: editName, model: editModel, ...(skinPath ? { skinPath } : {}), resetSkin },
      '账号信息已保存'
    )
      .then(() => setEditing(undefined))
      .catch((error) => setEditError(error.message))
      .finally(() => setEditBusy(false))
  }
  const pclRequest = useRef(0)
  const readPcl = (expected?: string) => {
    const request = ++pclRequest.current
    setPclOpen(true)
    setPclTarget(expected)
    setPclPreview(undefined)
    setPclError('')
    setPclReading(true)
    void api<PclAccountPreview>('account.pcl.inspect')
      .then((value) => {
        if (request !== pclRequest.current) return
        if (expected && value.uuid !== expected)
          setPclError('PCL 当前使用其他账号。请在 PCL 中切回这个账号，再重新读取。')
        else setPclPreview(value)
      })
      .catch((error) => {
        if (request === pclRequest.current) setPclError(error.message)
      })
      .finally(() => {
        if (request === pclRequest.current) setPclReading(false)
      })
  }
  const closePcl = () => {
    ++pclRequest.current
    setPclOpen(false)
    setPclSyncing(false)
    setPclReading(false)
    void api('account.pcl.cancel').catch(() => {})
  }
  const syncPcl = () => {
    if (!pclPreview) return
    const request = pclRequest.current
    setPclSyncing(true)
    setPclError('')
    void run('account.pcl.sync', { uuid: pclPreview.uuid }, 'PCL 账号已同步并选中')
      .then(() => {
        if (request === pclRequest.current) setPclOpen(false)
      })
      .catch((error) => {
        if (request === pclRequest.current) setPclError(error.message)
      })
      .finally(() => {
        if (request === pclRequest.current) setPclSyncing(false)
      })
  }
  useEffect(
    () => () => {
      ++pclRequest.current
      void api('account.pcl.cancel').catch(() => {})
    },
    []
  )
  const login = () => {
    setAuthError('')
    setBusy(true)
    void run('account.microsoft')
      .then((value) => {
        setAuth(value)
        setCopied(value.copied === true)
      })
      .catch((e) => setAuthError(e.message))
      .finally(() => setBusy(false))
  }
  useEffect(
    () =>
      window.moko.subscribe((e) => {
        if (e.type === 'auth.success' || e.type === 'auth.error') setAuth(undefined)
        if (e.type === 'auth.error') setAuthError(String(e.data))
      }),
    []
  )
  return (
    <>
      <header className="page-toolbar">
        <h1>游戏账号</h1>
        <div className="actions">
          <Button disabled={busy || pclSyncing} onClick={() => readPcl()}>
            <RefreshCw size={16} />从 PCL 同步
          </Button>
          <Button onClick={() => setOffline(true)}>
            <Plus size={16} />
            离线账号
          </Button>
          <Button primary disabled={busy || pclSyncing} onClick={login}>
            <Users size={17} />
            添加 Microsoft 账号
          </Button>
        </div>
      </header>
      {authError && (
        <div className="auth-failure notice error" role="alert">
          <AlertCircle size={18} />
          <span>{authError}</span>
          {authError.includes('应用注册') && (
            <Button
              small
              onClick={() => void run('url.open', { url: 'https://aka.ms/mce-reviewappid' }).catch(() => {})}
            >
              应用审核入口
              <ExternalLink size={14} />
            </Button>
          )}
        </div>
      )}
      {!state.accounts.length ? (
        <Empty title="选择你的游戏身份" detail="登录 Microsoft 账号、从 PCL 同步，或添加离线账号。" mascot />
      ) : (
        <div className="account-list">
          {state.accounts.map((a) => (
            <div className="account-row" key={a.id}>
              <button className="account-open" title={'编辑账号 ' + a.name} onClick={() => openAccount(a)}>
                <span className="large-avatar">
                  <AccountAvatar account={a} />
                </span>
                <div>
                  <h2>
                    {a.name}
                    {state.selectedAccount === a.id && <span className="badge success">当前账号</span>}
                    {a.source === 'pcl' && (a.expiresAt ?? 0) <= Date.now() && (
                      <span className="badge warning">需要同步</span>
                    )}
                  </h2>
                  <p>
                    {a.kind === 'microsoft'
                      ? a.source === 'pcl'
                        ? 'Microsoft 账号 · PCL 同步'
                        : 'Microsoft 账号'
                      : '离线账号'}{' '}
                    · {a.uuid.slice(0, 8)}
                  </p>
                </div>
              </button>
              {a.source === 'pcl' && (
                <Button small disabled={pclSyncing} onClick={() => readPcl(a.uuid)}>
                  <RefreshCw size={15} />
                  重新同步
                </Button>
              )}
              {state.selectedAccount !== a.id && (
                <Button
                  small
                  onClick={() => void run('account.select', { id: a.id }, '已切换账号').catch(() => {})}
                >
                  切换账号
                </Button>
              )}
              <IconButton
                title={'移除账号 ' + a.name}
                onClick={() =>
                  confirm('移除账号', `从此启动器移除 ${a.name} 的登录信息。`, () =>
                    run('account.remove', { id: a.id }, '账号已移除')
                  )
                }
              >
                <Trash2 size={17} />
              </IconButton>
            </div>
          ))}
        </div>
      )}
      <MotionPresence>
        {edited && (
          <Modal
            title="账号信息"
            close={() => {
              if (!editBusy) setEditing(undefined)
            }}
          >
            <div className="account-editor">
              <div className="account-skin-preview">
                <SkinCharacter
                  model={edited.kind === 'offline' ? editModel : edited.skin?.model}
                  url={skinPreview ?? (resetSkin ? undefined : skinUrl(edited))}
                />
              </div>
              <div className="account-editor-fields">
                <label>
                  游戏用户名
                  <input
                    value={editName}
                    readOnly={edited.kind !== 'offline'}
                    maxLength={16}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                </label>
                <label>
                  UUID
                  <input className="account-uuid" readOnly value={edited.uuid} />
                </label>
                {edited.kind === 'offline' ? (
                  <>
                    <label>
                      皮肤模型
                      <Select
                        aria-label="皮肤模型"
                        value={editModel}
                        onValueChange={(value) => setEditModel(value as 'classic' | 'slim')}
                      >
                        <option value="classic">宽臂（Steve）</option>
                        <option value="slim">细臂（Alex）</option>
                      </Select>
                    </label>
                    <div className="actions">
                      <Button disabled={editBusy} onClick={() => void chooseSkin()}>
                        <ImagePlus size={16} />
                        选择皮肤
                      </Button>
                      <Button
                        disabled={editBusy}
                        onClick={() => {
                          setSkinPath(undefined)
                          setSkinPreview(undefined)
                          setResetSkin(true)
                        }}
                      >
                        <RotateCcw size={15} />
                        恢复默认
                      </Button>
                    </div>
                    <p className="muted">
                      支持 64×64 / 64×32 PNG。改名保留当前 UUID，本地皮肤在下次启动游戏时应用。
                    </p>
                  </>
                ) : (
                  <>
                    <p className="muted">
                      {edited.source === 'pcl'
                        ? '名称与皮肤跟随 PCL 的 Minecraft 正版档案。'
                        : '名称与皮肤跟随 Minecraft 正版档案。'}
                    </p>
                    <Button
                      disabled={editBusy}
                      onClick={() => {
                        setEditBusy(true)
                        setEditError('')
                        void run('account.skin.refresh', { id: edited.id, refresh: true }, '正版皮肤已刷新')
                          .catch((e) => setEditError(e.message))
                          .finally(() => setEditBusy(false))
                      }}
                    >
                      <RefreshCw size={16} />
                      刷新正版皮肤
                    </Button>
                    {edited.source === 'pcl' && (
                      <Button
                        disabled={editBusy}
                        onClick={() => {
                          setEditing(undefined)
                          readPcl(edited.uuid)
                        }}
                      >
                        重新同步 PCL 账号
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
            {editError && (
              <div className="notice error" role="alert">
                <AlertCircle size={17} />
                <span>{editError}</span>
              </div>
            )}
            <div className="modal-actions">
              <Button disabled={editBusy} onClick={() => setEditing(undefined)}>
                {edited.kind === 'offline' ? '取消' : '关闭'}
              </Button>
              {edited.kind === 'offline' && (
                <Button primary disabled={editBusy} onClick={saveAccount}>
                  {editBusy ? <Loader2 size={16} className="spin" /> : <Check size={16} />}保存账号
                </Button>
              )}
            </div>
          </Modal>
        )}
      </MotionPresence>
      <MotionPresence>
        {pclOpen && (
          <Modal title="从 PCL 同步账号" close={closePcl}>
            <div className="pcl-account-preview">
              {pclReading && (
                <div className="notice">
                  <Loader2 size={17} className="spin" />
                  正在读取 PCL 登录
                </div>
              )}
              {pclPreview && (
                <>
                  <div className="account-row">
                    <span className="large-avatar">
                      <AccountAvatar
                        account={
                          state.accounts.find((a) => a.uuid === pclPreview.uuid) ?? {
                            id: 'preview',
                            uuid: pclPreview.uuid,
                            name: pclPreview.name,
                            kind: 'microsoft'
                          }
                        }
                        source={pclPreview.skinPreview}
                        refresh={false}
                      />
                    </span>
                    <div>
                      <h2>{pclPreview.name}</h2>
                      <p>PCL · Microsoft 账号</p>
                    </div>
                  </div>
                  <p className="muted">
                    {pclPreview.expired
                      ? '登录已过期，请先在 PCL 中重新登录。'
                      : '同步后可直接用于启动游戏；PCL 刷新登录后，启动前会自动读取。'}
                  </p>
                </>
              )}
            </div>
            {pclError && (
              <div className="notice error" role="alert">
                <AlertCircle size={17} />
                <span>{pclError}</span>
              </div>
            )}
            <div className="modal-actions">
              <Button onClick={closePcl}>取消</Button>
              <Button disabled={pclReading || pclSyncing} onClick={() => readPcl(pclTarget)}>
                <RefreshCw size={15} />
                重新读取
              </Button>
              <Button
                primary
                disabled={pclReading || pclSyncing || !pclPreview || pclPreview.expired}
                onClick={syncPcl}
              >
                {pclSyncing ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}
                {pclSyncing ? '正在同步' : '同步并使用'}
              </Button>
            </div>
          </Modal>
        )}
      </MotionPresence>
      <MotionPresence>
        {offline && (
          <Modal title="添加离线账号" close={() => setOffline(false)}>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void run('account.offline', { name }, '离线账号已添加')
                  .then(() => {
                    setOffline(false)
                    setName('')
                  })
                  .catch(() => {})
              }}
            >
              <label>
                游戏用户名
                <input
                  autoFocus
                  value={name}
                  placeholder="3–16 位字母、数字或下划线"
                  onChange={(e) => setName(e.target.value)}
                  maxLength={16}
                />
              </label>
              <div className="modal-actions">
                <Button type="button" onClick={() => setOffline(false)}>
                  取消
                </Button>
                <Button primary type="submit">
                  添加账号
                </Button>
              </div>
            </form>
          </Modal>
        )}
      </MotionPresence>
      <MotionPresence>
        {auth && (
          <Modal
            title="Microsoft 登录"
            close={() => {
              setAuth(undefined)
              void run('account.cancel').catch(() => {})
            }}
          >
            <p>
              {auth.browserOpened
                ? '已打开微软验证网页，在页面粘贴下方代码完成授权。'
                : '在微软验证网页粘贴下方代码，完成账号授权。'}
            </p>
            <button
              className="device-code"
              aria-label="复制登录验证码"
              title="点击复制验证码"
              onClick={() =>
                void run('account.copyCode', {}, '验证码已复制')
                  .then(() => setCopied(true))
                  .catch(() => setCopied(false))
              }
            >
              {auth.code}
              <Copy size={18} />
            </button>
            <p className="code-copy-status" role="status">
              {copied ? '验证码已复制到剪贴板，可直接粘贴。' : '点击上方验证码复制。'}
            </p>
            {auth.presentationError && <div className="notice error">{auth.presentationError}</div>}
            <div className="notice">
              <Loader2 size={17} className="spin" />
              正在等待微软授权，代码约 {Math.floor(auth.expiresIn / 60)} 分钟内有效。
            </div>
            <div className="modal-actions">
              <Button
                onClick={() => {
                  setAuth(undefined)
                  void run('account.cancel').catch(() => {})
                }}
              >
                取消登录
              </Button>
              <Button
                primary
                onClick={() =>
                  void run('account.openLogin')
                    .then((value) => {
                      setAuth(value)
                      setCopied(value.copied === true)
                    })
                    .catch(() => {})
                }
              >
                <ExternalLink size={16} />
                {auth.browserOpened ? '重新打开验证网页' : '打开微软验证网页'}
              </Button>
            </div>
          </Modal>
        )}
      </MotionPresence>
    </>
  )
}
function TasksPage({ state, run }: { state: Snapshot; run: Run }) {
  const statuses: Record<string, string> = {
    running: '进行中',
    queued: '等待中',
    success: '已完成',
    failed: '失败',
    cancelled: '已取消'
  }
  const [filter, setFilter] = useState('all'),
    jobs = [...state.jobs]
      .reverse()
      .filter(
        (j) =>
          filter === 'all' ||
          (filter === 'active' ? j.status === 'running' : ['failed', 'cancelled'].includes(j.status))
      )
  return (
    <>
      <header className="page-toolbar">
        <h1>下载任务</h1>
        <span className="muted">{state.jobs.filter((j) => j.status === 'running').length} 个任务进行中</span>
      </header>
      <div className="segmented filter-tabs">
        {[
          ['all', '全部'],
          ['active', '进行中'],
          ['failed', '需要处理']
        ].map(([id, label]) => (
          <button className={filter === id ? 'selected' : ''} key={id} onClick={() => setFilter(id)}>
            {label}
          </button>
        ))}
      </div>
      {!jobs.length ? (
        <Empty title="这里还没有下载任务" detail="安装游戏与资源后，可以在这里查看进度、取消或重试。" />
      ) : (
        <div className="task-list">
          {jobs.map((j) => (
            <article className="task-row" key={j.id}>
              <div className={'task-status ' + j.status}>
                {j.status === 'running' ? (
                  <Loader2 className="spin" size={20} />
                ) : j.status === 'success' ? (
                  <CheckCircle2 size={21} />
                ) : j.status === 'failed' ? (
                  <AlertCircle size={21} />
                ) : (
                  <Download size={20} />
                )}
              </div>
              <div className="task-main">
                <div>
                  <strong>{j.title}</strong>
                  <span className="badge">{statuses[j.status]}</span>
                </div>
                <p>{j.detail}</p>
                {j.status === 'running' && (
                  <div className={'progress ' + (!j.total ? 'indeterminate' : '')}>
                    <span
                      style={{ width: j.total ? Math.min(100, (j.progress / j.total) * 100) + '%' : '30%' }}
                    />
                  </div>
                )}
                <small>
                  {date(j.createdAt)}
                  {j.status === 'running' && j.total ? ` · ${size(j.progress)} / ${size(j.total)}` : ''}
                </small>
              </div>
              {j.status === 'running' ? (
                <Button small onClick={() => void run('task.cancel', { id: j.id }).catch(() => {})}>
                  取消
                </Button>
              ) : ['failed', 'cancelled'].includes(j.status) ? (
                <Button
                  small
                  onClick={() => void run('task.retry', { id: j.id }, '重试任务已创建').catch(() => {})}
                >
                  <RefreshCw size={15} />
                  重试
                </Button>
              ) : (
                <Check size={17} className="muted" />
              )}
            </article>
          ))}
        </div>
      )}
    </>
  )
}
function LogView({ lines }: { lines: Snapshot['logs'] }) {
  return (
    <div className="log-view" role="log">
      {!lines.length ? (
        <p className="muted">暂无日志</p>
      ) : (
        lines.map((l, n) => (
          <div className={'log-line ' + l.level} key={l.time + '-' + n}>
            <time>{new Date(l.time).toLocaleTimeString('zh-CN')}</time>
            <span>{l.text}</span>
          </div>
        ))
      )}
    </div>
  )
}
function LogsPage({ state, run }: { state: Snapshot; run: Run }) {
  const [id, setId] = useState(''),
    [query, setQuery] = useState(''),
    [errors, setErrors] = useState(false)
  const lines = state.logs.filter(
    (l) =>
      (!id || l.instanceId === id) &&
      (!query || l.text.toLowerCase().includes(query.toLowerCase())) &&
      (!errors || l.level !== 'info')
  )
  return (
    <>
      <header className="page-toolbar">
        <h1>日志诊断</h1>
        <Button
          onClick={async () => {
            try {
              const dest = await api<string | null>('dialog.diagnostics')
              if (dest) await run('diagnostics.export', { path: dest }, '诊断报告已导出')
            } catch {}
          }}
        >
          <FileArchive size={16} />
          导出诊断报告
        </Button>
      </header>
      <div className="filters">
        <Select aria-label="日志来源" value={id} onValueChange={(value) => setId(value)}>
          <option value="">所有日志</option>
          {state.instances.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
        <label className="search">
          <Search size={16} />
          <input
            aria-label="搜索日志"
            value={query}
            placeholder="搜索日志"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={errors} onChange={(e) => setErrors(e.target.checked)} />
          仅警告与错误
        </label>
      </div>
      <LogView lines={lines} />
    </>
  )
}
function SettingsPage({
  state,
  run,
  themeMode,
  backgroundFailed
}: {
  state: Snapshot
  run: Run
  themeMode: 'light' | 'dark'
  backgroundFailed: boolean
}) {
  const [licenses, setLicenses] = useState<string>()
  const [javaMajor, setJavaMajor] = useState(21)
  const [gpus, setGpus] = useState<GameGpu[]>()
  const [gpuError, setGpuError] = useState('')
  useEffect(() => {
    if (navigator.platform !== 'Win32') return
    let active = true
    api<GameGpu[]>('game.gpus').then(
      (devices) => {
        if (active) setGpus(devices)
      },
      (error: Error) => {
        if (active) setGpuError(error.message)
      }
    )
    return () => {
      active = false
    }
  }, [])
  const save = (input: Record<string, unknown>, message?: string) =>
    void run('settings.save', input, message).catch(() => {})
  return (
    <>
      <SettingsLayout
        state={state}
        onOpenJava={() => void run('java.scan', { refresh: false }).catch(() => {})}
      >
        <SettingsCategory id="game">
          <section>
            <h3>内存与启动行为</h3>
            <div className="setting-row">
              <span>默认游戏内存</span>
              <Select
                aria-label="默认内存分配模式"
                value={state.settings.memoryMode ?? 'auto'}
                onValueChange={(value) => save({ memoryMode: value }, '默认内存模式已保存')}
              >
                <option value="auto">自动分配（推荐）</option>
                <option value="manual">手动分配</option>
              </Select>
            </div>
            <p className="memory-default-help">
              自动模式结合可用内存、游戏版本和模组数量，在启动前计算分配量。游戏可在实例设置中单独调整。
            </p>
            {state.settings.memoryMode === 'manual' && (
              <div className="setting-row">
                <span>默认分配上限</span>
                <div className="inline-input">
                  <input
                    aria-label="默认游戏内存"
                    type="number"
                    min="512"
                    max="65536"
                    step="256"
                    defaultValue={state.settings.memory}
                    onBlur={(e) => {
                      if (Number(e.target.value) !== state.settings.memory)
                        save({ memory: Number(e.target.value), memoryMode: 'manual' }, '默认内存已保存')
                    }}
                  />
                  <span>MB</span>
                </div>
              </div>
            )}
            {navigator.platform === 'Win32' && (
              <div className="setting-row">
                <span>游戏显卡</span>
                <Select
                  aria-label="游戏显卡"
                  disabled={!gpus && !gpuError}
                  title={gpuError || '下次启动时应用。使用同一 Java 的程序共享此 Windows 图形首选项。'}
                  value={state.settings.gameGpu ?? 'system'}
                  onValueChange={(gameGpu) => save({ gameGpu }, '游戏显卡已保存，下次启动生效')}
                >
                  <option value="system">跟随系统</option>
                  {state.settings.gameGpu &&
                    state.settings.gameGpu !== 'system' &&
                    !gpus?.some((gpu) => gpu.id === state.settings.gameGpu) && (
                      <option value={state.settings.gameGpu} disabled>
                        {gpus || gpuError ? '已选显卡暂不可用' : '正在读取显卡…'}
                      </option>
                    )}
                  {gpus?.map((gpu) => (
                    <option key={gpu.id} value={gpu.id}>{gpu.name}</option>
                  ))}
                </Select>
              </div>
            )}
            <div className="setting-row">
              <span>游戏启动后最小化</span>
              <button
                className={'toggle ' + (state.settings.closeOnLaunch ? 'on' : '')}
                role="switch"
                aria-label="游戏启动后最小化"
                aria-checked={state.settings.closeOnLaunch}
                onClick={() => save({ closeOnLaunch: !state.settings.closeOnLaunch })}
              >
                <span />
              </button>
            </div>
          </section>
        </SettingsCategory>
        <SettingsCategory id="appearance">
          <section>
            <h3>主题与背景</h3>
            <div className="setting-row">
              <span>显示模式</span>
              <div className="segmented">
                {[
                  [Sun, 'light', '浅色'],
                  [Moon, 'dark', '深色'],
                  [Monitor, 'system', '跟随系统']
                ].map(([Icon, id, label]) => {
                  const I = Icon as typeof Sun
                  return (
                    <button
                      key={String(id)}
                      aria-pressed={state.settings.theme === id}
                      className={state.settings.theme === id ? 'selected' : ''}
                      onClick={() => save({ theme: id })}
                    >
                      <I size={15} />
                      {String(label)}
                    </button>
                  )
                })}
              </div>
            </div>
            <AppearanceSettings
              settings={state.settings}
              mode={themeMode}
              failed={backgroundFailed}
              run={run}
            />
          </section>
        </SettingsCategory>
        <SettingsCategory id="java">
          <section>
            <div className="section-heading">
              <h3>可用的 Java</h3>
              <div className="actions">
                <Button
                  small
                  onClick={() => void run('java.scan', undefined, 'Java 检测完成').catch(() => {})}
                >
                  <RefreshCw size={15} />
                  重新检测
                </Button>
                <Button
                  small
                  onClick={async () => {
                    try {
                      const p = await api<string | null>('dialog.java')
                      if (p) await run('java.add', { path: p }, '已添加 Java 路径')
                    } catch {}
                  }}
                >
                  <Plus size={15} />
                  添加 Java
                </Button>
              </div>
            </div>
            {state.java.length ? (
              state.java.map((j) => (
                <div className="java-row" key={j.path}>
                  <Coffee size={20} />
                  <div>
                    <strong>Java {j.version}</strong>
                    <span>{j.path}</span>
                  </div>
                  <ShieldCheck size={17} />
                </div>
              ))
            ) : (
              <p className="muted" role="status">
                {state.javaStatus === 'scanning'
                  ? '正在检测本机 Java…'
                  : state.javaStatus === 'idle'
                    ? '等待检测本机 Java。'
                    : '尚未检测到可用 Java，可以手动添加或下载。'}
              </p>
            )}
            <div className="actions java-install">
              <Select
                aria-label="下载 Java 版本"
                value={javaMajor}
                onValueChange={(value) => setJavaMajor(Number(value))}
              >
                {[8, 16, 17, 21, 25].map((v) => (
                  <option key={v} value={v}>
                    Java {v}
                  </option>
                ))}
              </Select>
              <Button
                small
                onClick={() =>
                  void run('java.install', { major: javaMajor }, 'Java 安装任务已创建').catch(() => {})
                }
              >
                <Download size={15} />
                下载 Java
              </Button>
            </div>
          </section>
        </SettingsCategory>
        <SettingsCategory id="downloads">
          <section>
            <h3>下载来源与数据</h3>
            <div className="setting-row">
              <span>下载源优先级</span>
              <Select
                aria-label="下载源优先级"
                value={state.settings.downloadSource}
                onValueChange={(value) => save({ downloadSource: value })}
              >
                <option value="auto">自动 · 国内镜像优先</option>
                <option value="official">官方源优先</option>
                <option value="mirror">国内镜像优先</option>
              </Select>
            </div>
            <div className="setting-row">
              <span>数据目录</span>
              <Button small onClick={() => void run('folder.open').catch(() => {})}>
                <FolderOpen size={15} />
                打开目录
              </Button>
            </div>
            <div className="path-box">{state.root}</div>
          </section>
        </SettingsCategory>
        <SettingsCategory id="advanced">
          <section>
            <details className="settings-advanced">
              <summary>
                <Terminal size={18} />
                <span>
                  <strong>工作台 / MCP</strong>
                  <small>本机服务、端口与连接配置</small>
                </span>
                <ChevronRight size={17} />
              </summary>
              <div className="settings-advanced-body">
                <div className="setting-row">
                  <span>启用本机 MCP 服务</span>
                  <button
                    className={'toggle ' + (state.settings.enableMcp ? 'on' : '')}
                    role="switch"
                    aria-label="启用本机 MCP 服务"
                    aria-checked={state.settings.enableMcp}
                    onClick={() => save({ enableMcp: !state.settings.enableMcp })}
                  >
                    <span />
                  </button>
                </div>
                <div className="setting-row">
                  <span>本机端口</span>
                  <input
                    type="number"
                    aria-label="MCP 端口"
                    defaultValue={state.settings.mcpPort}
                    onBlur={(e) => save({ mcpPort: Number(e.target.value) })}
                  />
                </div>
                <Button
                  small
                  disabled={!state.settings.enableMcp}
                  onClick={() =>
                    void run('mcp.copy', undefined, 'MCP 配置已复制，包含本机访问令牌').catch(() => {})
                  }
                >
                  <Copy size={15} />
                  复制 MCP 连接配置
                </Button>
              </div>
            </details>
          </section>
        </SettingsCategory>
        <SettingsCategory id="about">
          <section>
            <div className="settings-about-brand">
              <img src={logo} alt="" />
              <div>
                <h3>Moko Launcher</h3>
                <p>版本 {state.version}</p>
              </div>
            </div>
            <LauncherUpdates />
            <p className="muted">Moko Launcher · 面向 Minecraft Java 版玩家</p>
            <p className="muted">采用 ModMind 核心能力与 XMCL。AGPL-3.0-only。</p>
            <p className="muted">感谢龙腾猫跃与 PCL 贡献者提供的页面体验参考。</p>
            <div className="actions">
              <Button
                small
                onClick={() =>
                  void run('about.licenses')
                    .then(setLicenses)
                    .catch(() => {})
                }
              >
                开源许可
              </Button>
              <Button
                small
                onClick={() =>
                  void run('url.open', { url: 'https://github.com/Meloong-Git/PCL' }).catch(() => {})
                }
              >
                PCL 项目
              </Button>
            </div>
          </section>
        </SettingsCategory>
      </SettingsLayout>
      <MotionPresence>
        {licenses && (
          <Modal title="开源许可与第三方通知" close={() => setLicenses(undefined)}>
            <pre className="license-notices">{licenses}</pre>
          </Modal>
        )}
      </MotionPresence>
    </>
  )
}
