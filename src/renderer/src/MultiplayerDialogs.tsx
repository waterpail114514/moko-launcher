import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  FileJson,
  FilePlus2,
  FolderOpen,
  Globe2,
  Link2,
  Loader2,
  Package,
  Search,
  Server,
  X
} from 'lucide-react'
import type {
  ContentFile,
  ModMindAccount,
  Instance,
  Loader,
  MultiplayerFile,
  MultiplayerRelease,
  SavedServer,
  Snapshot
} from '../../shared/types'
import { matchesServerRuntime } from '../../shared/multiplayerRuntime'
import { Choice, InstancePicker, loaderNames, runtimeLabel } from './MultiplayerCards'
import { ModMindWorkPicker } from './ModMindWorks'

export type Run = (command: string, input?: Record<string, unknown>, success?: string) => Promise<any>
export type Preview = { release: MultiplayerRelease; releaseUrl: string; key: string }
export type Destination = { server?: SavedServer; room?: true; preview?: Preview }
export const activeInstances = (state: Snapshot) =>
  state.instances.filter(
    (item) => item.status === 'ready' && !item.unavailable && !item.multiplayer?.temporary
  )
const matchesRelease = (item: Instance, release: MultiplayerRelease) =>
  item.minecraft === release.minecraft &&
  item.loader === release.loader &&
  (release.loader === 'vanilla' || item.loaderVersion === release.loaderVersion)

export function Overlay({
  title,
  subtitle,
  size = 'wide',
  children,
  close
}: {
  title: string
  subtitle?: string
  size?: 'compact' | 'medium' | 'wide'
  children: ReactNode
  close: () => void
}) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    ref.current?.focus()
    return () => {
      if (previous?.isConnected) previous.focus()
    }
  }, [])
  return (
    <div
      className="modal-overlay mp-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <section
        ref={ref}
        className="modal mp-dialog"
        data-size={size}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            close()
          }
          if (event.key !== 'Tab') return
          const controls = [
            ...(ref.current?.querySelectorAll<HTMLElement>(
              'button:not(:disabled),input:not(:disabled):not([type="hidden"]),textarea:not(:disabled),select:not(:disabled),a[href],summary,[tabindex="0"]'
            ) ?? [])
          ].filter((item) => item.offsetParent !== null)
          const first = controls[0],
            last = controls.at(-1)
          if (
            event.shiftKey &&
            (document.activeElement === first || document.activeElement === ref.current)
          ) {
            event.preventDefault()
            last?.focus()
          } else if (
            !event.shiftKey &&
            (document.activeElement === last || document.activeElement === ref.current)
          ) {
            event.preventDefault()
            first?.focus()
          }
        }}
      >
        <header className="mp-dialog-heading">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button" type="button" aria-label="关闭" onClick={close}>
            <X size={18} />
          </button>
        </header>
        {children}
      </section>
    </div>
  )
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mp-section-title">
      <h3>{children}</h3>
      {aside && <span>{aside}</span>}
    </div>
  )
}

export function GamePickerDialog({
  instances,
  selected,
  choose,
  close
}: {
  instances: Instance[]
  selected: string
  choose: (id: string) => void
  close: () => void
}) {
  const [value, setValue] = useState(selected)
  const available = instances.some((item) => item.id === value)
  return (
    <Overlay title="选择游戏" close={close}>
      <div className="mp-dialog-layout">
        <div className="mp-dialog-scroll">
          <InstancePicker items={instances} value={value} set={setValue} />
        </div>
        <footer className="mp-dialog-footer">
          <button type="button" className="button" onClick={close}>
            取消
          </button>
          <span className="mp-footer-spacer" />
          <button
            type="button"
            className="button primary"
            disabled={!available}
            onClick={() => {
              choose(value)
              close()
            }}
          >
            <Check size={15} />
            使用这个游戏
          </button>
        </footer>
      </div>
    </Overlay>
  )
}

export function ServerEditor({
  run,
  initial,
  instances,
  close
}: {
  run: Run
  initial: { saved?: SavedServer; url?: string }
  instances: Instance[]
  close: () => void
}) {
  const saved = initial.saved,
    card = saved?.card
  const [mode, setMode] = useState<'address' | 'link'>(initial.url || saved?.url ? 'link' : 'address')
  const [name, setName] = useState(card?.name ?? ''),
    [address, setAddress] = useState(card?.address ?? '')
  const [description, setDescription] = useState(card?.description ?? ''),
    [releaseUrl, setReleaseUrl] = useState(card?.releaseUrl ?? '')
  const [url, setUrl] = useState(initial.url ?? saved?.url ?? '')
  const [runtime, setRuntime] = useState<string>(
    card?.minecraft || card?.loader || card?.compatibleVersions?.length ? 'custom' : 'none'
  )
  const [minecraft, setMinecraft] = useState(card?.minecraft ?? '')
  const [loader, setLoader] = useState<Loader | ''>(card?.loader ?? '')
  const [loaderVersion, setLoaderVersion] = useState(card?.loaderVersion ?? '')
  const [compatible, setCompatible] = useState(card?.compatibleVersions?.join(', ') ?? '')
  const [busy, setBusy] = useState(false),
    [removing, setRemoving] = useState(false)
  const selected = instances.find((item) => item.id === runtime)
  const chosenRuntime =
    runtime === 'none'
      ? {}
      : selected
        ? {
            minecraft: selected.minecraft,
            loader: selected.loader,
            loaderVersion: selected.loader === 'vanilla' ? undefined : selected.loaderVersion
          }
        : {
            minecraft: minecraft.trim() || undefined,
            loader: loader || undefined,
            loaderVersion: loader && loader !== 'vanilla' ? loaderVersion.trim() || undefined : undefined
          }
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
  return (
    <Overlay
      title={saved ? '管理服务器' : '添加服务器'}
      subtitle="把常玩的服务器放在手边"
      close={() => {
        if (!busy) close()
      }}
    >
      <form
        className="mp-dialog-layout"
        onSubmit={(event) => {
          event.preventDefault()
          void act(async () => {
            await run(
              'server.save',
              {
                key: saved?.key,
                url: mode === 'link' ? url.trim() : undefined,
                card: {
                  ...card,
                  schemaVersion: 1,
                  id: card?.id ?? crypto.randomUUID(),
                  name,
                  address,
                  description,
                  releaseUrl,
                  minecraft: undefined,
                  loader: undefined,
                  loaderVersion: undefined,
                  compatibleVersions:
                    runtime === 'none' || !compatible.trim()
                      ? undefined
                      : compatible.split(/[,，\s]+/).filter(Boolean),
                  ...chosenRuntime
                }
              },
              '服务器已保存'
            )
            close()
          })
        }}
      >
        <div className="mp-dialog-scroll">
          <fieldset disabled={busy} className="mp-fieldset">
            <div className="mp-choice-grid" role="radiogroup" aria-label="添加方式">
              <Choice
                selected={mode === 'address'}
                title="服务器地址"
                detail="域名或 IP，直接加入"
                icon={<Server size={21} />}
                onClick={() => setMode('address')}
              />
              <Choice
                selected={mode === 'link'}
                title="分享链接"
                detail="跟随服主更新游戏与内容"
                icon={<Link2 size={21} />}
                onClick={() => setMode('link')}
              />
            </div>
            {mode === 'link' ? (
              <div className="mp-surface">
                <label className="mp-field">
                  服务器卡片链接
                  <input
                    type="url"
                    required
                    placeholder="https://…"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                  />
                </label>
              </div>
            ) : (
              <>
                <div className="mp-server-preview">
                  <span className="mp-server-preview-icon">
                    <Server size={27} strokeWidth={1.4} />
                  </span>
                  <div>
                    <strong>{name.trim() || '你的服务器'}</strong>
                    <span>
                      {address.trim() || '服务器地址'}
                      {runtimeLabel(chosenRuntime) ? ' · ' + runtimeLabel(chosenRuntime) : ''}
                    </span>
                  </div>
                </div>
                <div className="mp-field-grid">
                  <label className="mp-field">
                    名称
                    <input
                      required
                      maxLength={80}
                      placeholder="给它取个名字"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </label>
                  <label className="mp-field">
                    服务器地址
                    <input
                      required
                      placeholder="play.example.net:25565"
                      value={address}
                      onChange={(event) => setAddress(event.target.value)}
                    />
                  </label>
                </div>
                <details className="mp-disclosure">
                  <summary>
                    <span>游戏版本</span>
                    <small>{runtimeLabel(chosenRuntime) || '暂不指定'}</small>
                    <ChevronDown size={15} />
                  </summary>
                  <div className="mp-disclosure-body">
                    <div className="mp-choice-grid" role="radiogroup" aria-label="版本来源">
                      <Choice
                        selected={runtime === 'none'}
                        title="暂不指定"
                        detail="进服时自行选择游戏"
                        onClick={() => setRuntime('none')}
                      />
                      <Choice
                        selected={runtime !== 'none'}
                        title="指定版本"
                        detail="从本机游戏带入，也可自定"
                        onClick={() => setRuntime(instances[0]?.id ?? 'custom')}
                      />
                    </div>
                    {runtime !== 'none' && (
                      <>
                        {!!instances.length && (
                          <InstancePicker items={instances} value={runtime} set={setRuntime} />
                        )}
                        <button
                          className={'mp-text-button' + (runtime === 'custom' ? ' active' : '')}
                          type="button"
                          onClick={() => setRuntime('custom')}
                        >
                          自定版本
                        </button>
                        {runtime === 'custom' && (
                          <div className="mp-surface form-stack">
                            <label className="mp-field">
                              Minecraft 版本
                              <input
                                required={!loader}
                                placeholder="如 1.21.1"
                                value={minecraft}
                                onChange={(event) => setMinecraft(event.target.value)}
                              />
                            </label>
                            <div className="mp-segments" role="radiogroup" aria-label="模组加载器">
                              <button
                                type="button"
                                role="radio"
                                aria-checked={!loader}
                                onClick={() => {
                                  setLoader('')
                                  setLoaderVersion('')
                                }}
                              >
                                任意加载器
                              </button>
                              {Object.entries(loaderNames).map(([key, label]) => (
                                <button
                                  type="button"
                                  role="radio"
                                  aria-checked={loader === key}
                                  key={key}
                                  onClick={() => {
                                    setLoader(key as Loader)
                                    setLoaderVersion('')
                                  }}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                            {loader && loader !== 'vanilla' && (
                              <label className="mp-field">
                                加载器版本
                                <input
                                  placeholder="留空兼容同类加载器"
                                  value={loaderVersion}
                                  onChange={(event) => setLoaderVersion(event.target.value)}
                                />
                              </label>
                            )}
                          </div>
                        )}
                        <label className="mp-field">
                          其他兼容版本
                          <input
                            placeholder="可留空，多个版本用逗号分开"
                            value={compatible}
                            onChange={(event) => setCompatible(event.target.value)}
                          />
                        </label>
                      </>
                    )}
                  </div>
                </details>
                <details className="mp-disclosure">
                  <summary>
                    <span>简介与整合包</span>
                    <small>{releaseUrl ? '已关联清单' : '按需添加'}</small>
                    <ChevronDown size={15} />
                  </summary>
                  <div className="mp-disclosure-body">
                    <label className="mp-field">
                      简介
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                      />
                    </label>
                    <label className="mp-field">
                      整合包清单链接
                      <input
                        type="url"
                        placeholder="https://…"
                        value={releaseUrl}
                        onChange={(event) => setReleaseUrl(event.target.value)}
                      />
                    </label>
                  </div>
                </details>
              </>
            )}
            {saved && (
              <details className="mp-disclosure">
                <summary>
                  <span>分享与移除</span>
                  <ChevronDown size={15} />
                </summary>
                <div className="mp-disclosure-body actions">
                  <button
                    type="button"
                    className="button"
                    onClick={() =>
                      void act(async () => {
                        const path = await run('dialog.multiplayer')
                        if (path) await run('server.export', { key: saved.key, path }, '服务器卡片已导出')
                      })
                    }
                  >
                    <FileJson size={15} />
                    导出卡片
                  </button>
                  {saved.url && (
                    <button
                      type="button"
                      className="button"
                      onClick={() =>
                        void act(() =>
                          run(
                            'clipboard.copy',
                            { text: 'mokolauncher://server?' + new URLSearchParams({ url: saved.url! }) },
                            '已复制服务器邀请'
                          )
                        )
                      }
                    >
                      复制分享链接
                    </button>
                  )}
                  <button
                    type="button"
                    className="button danger"
                    onClick={() => {
                      if (!removing) return setRemoving(true)
                      void act(async () => {
                        await run('server.remove', { key: saved.key }, '已移除服务器')
                        close()
                      })
                    }}
                  >
                    {removing ? '确认移除' : '移除服务器'}
                  </button>
                </div>
              </details>
            )}
          </fieldset>
        </div>
        <footer className="mp-dialog-footer">
          {!saved && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const value = await run('dialog.serverCard')
                  if (!value) return
                  await run('server.save', { card: value }, '服务器卡片已导入')
                  close()
                })
              }
            >
              <FolderOpen size={15} />
              导入卡片文件
            </button>
          )}
          <span className="mp-footer-spacer" />
          <button className="button primary" disabled={busy}>
            {busy ? <Loader2 size={15} className="launch-spinner" /> : <Check size={15} />}
            {busy ? '正在保存…' : '保存服务器'}
          </button>
        </footer>
      </form>
    </Overlay>
  )
}

export function JoinDialog({
  destination,
  state,
  run,
  close,
  showTasks
}: {
  destination: Destination
  state: Snapshot
  run: Run
  close: () => void
  showTasks: () => void
}) {
  const { server, room, preview } = destination,
    release = preview?.release
  const options = activeInstances(state).filter(
    (item) =>
      !state.running[item.id] &&
      (release ? matchesRelease(item, release) : !server || matchesServerRuntime(item, server.card))
  )
  const [id, setId] = useState(
    release
      ? ''
      : (options.find((item) => item.id === (server?.instanceId ?? state.selectedInstance))?.id ??
          options[0]?.id ??
          '')
  )
  const [full, setFull] = useState(release?.clientPack?.mode === 'required'),
    [temporary, setTemporary] = useState(!!room)
  const [selected, setSelected] = useState<string[]>([]),
    [busy, setBusy] = useState(false)
  async function join() {
    setBusy(true)
    try {
      await run('multiplayer.play', {
        key: server?.key,
        room,
        id,
        base: release && id ? id : undefined,
        full,
        temporary,
        selected,
        releaseKey: preview?.key,
        releaseUrl: preview?.releaseUrl
      })
      close()
      if (release) showTasks()
    } catch {
      /* The app shows the service error. */
    } finally {
      setBusy(false)
    }
  }
  const optional = [...(release?.optionalMods ?? []), ...(release?.optionalFiles ?? [])]
  const required = [...(release?.requiredMods ?? []), ...(release?.requiredFiles ?? [])]
  return (
    <Overlay
      title={server?.card.name ?? '加入好友房间'}
      subtitle={[server?.card.address, runtimeLabel(release ?? server?.card ?? {})]
        .filter(Boolean)
        .join(' · ')}
      close={() => {
        if (!busy) close()
      }}
    >
      <div className="mp-dialog-layout">
        <div className="mp-dialog-scroll">
          <SectionTitle aside={release ? '已有游戏会复制为独立的联机实例' : undefined}>
            {release ? '这次用哪个游戏？' : '选择游戏'}
          </SectionTitle>
          <InstancePicker items={options} value={id} set={setId} optional={!!release} disabled={busy} />
          {release && (
            <>
              <SectionTitle>游玩后</SectionTitle>
              <div className="mp-choice-grid" role="radiogroup" aria-label="联机实例保留方式">
                <Choice
                  selected={temporary}
                  title="仅本次使用"
                  detail="退出游戏后清理联机实例"
                  onClick={() => setTemporary(true)}
                  disabled={busy}
                />
                <Choice
                  selected={!temporary}
                  title="保留游戏"
                  detail="下次进服继续使用"
                  onClick={() => setTemporary(false)}
                  disabled={busy}
                />
              </div>
              {release.clientPack && (
                <div className="mp-surface">
                  <SectionTitle aside={release.clientPack.mode === 'required' ? '服主要求' : '自由选择'}>
                    完整客户端
                  </SectionTitle>
                  {release.clientPack.mode === 'required' ? (
                    <p className="mp-muted">将按服主提供的完整整合包准备游戏。</p>
                  ) : (
                    <div className="mp-choice-grid" role="radiogroup" aria-label="完整客户端安装方式">
                      <Choice
                        selected={!full}
                        title="按清单准备"
                        detail="安装下方指定的内容"
                        onClick={() => setFull(false)}
                        disabled={busy}
                      />
                      <Choice
                        selected={full}
                        title="完整整合包"
                        detail="使用服主提供的游戏环境"
                        onClick={() => setFull(true)}
                        disabled={busy}
                      />
                    </div>
                  )}
                </div>
              )}
              {!!required.length && (
                <details className="mp-disclosure">
                  <summary>
                    <span>必需内容</span>
                    <small>{required.length} 项</small>
                    <ChevronDown size={15} />
                  </summary>
                  <div className="mp-file-list">
                    {required.map((file) => (
                      <div className="mp-file-tile" key={file.path}>
                        <Package size={18} />
                        <span>{file.path}</span>
                        <Check size={14} />
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {!!optional.length && (
                <>
                  <SectionTitle aside={`已选 ${selected.length} 项`}>可选内容</SectionTitle>
                  <div className="mp-content-grid">
                    {optional.map((file) => (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={selected.includes(file.path)}
                        disabled={busy}
                        className={'mp-file-tile' + (selected.includes(file.path) ? ' is-selected' : '')}
                        key={file.path}
                        onClick={() =>
                          setSelected((items) =>
                            items.includes(file.path)
                              ? items.filter((name) => name !== file.path)
                              : [...items, file.path]
                          )
                        }
                      >
                        <Package size={20} />
                        <span>
                          <strong>{file.path.split('/').at(-1)}</strong>
                          <small>{file.path.split('/')[0]}</small>
                        </span>
                        <span className="mp-selection-mark">
                          {selected.includes(file.path) && <Check size={13} />}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
        <footer className="mp-dialog-footer">
          <span className="mp-muted">
            {release
              ? `清单 ${release.releaseId}`
              : options.length
                ? '使用当前游戏账号进入'
                : '安装匹配的游戏后即可加入'}
          </span>
          <span className="mp-footer-spacer" />
          <button className="button primary" disabled={busy || (!release && !id)} onClick={() => void join()}>
            {busy ? <Loader2 size={15} className="launch-spinner" /> : <ArrowRight size={15} />}
            {busy ? '正在准备…' : release ? '准备并进服' : '启动并加入'}
          </button>
        </footer>
      </div>
    </Overlay>
  )
}

type FileRow = { required: boolean; url: string; remote?: MultiplayerFile }
export function ReleaseEditor({
  account,
  instances,
  selected,
  run,
  close,
  canPublish = false
}: {
  account?: ModMindAccount
  instances: Instance[]
  selected: string
  run: Run
  close: () => void
  canPublish?: boolean
}) {
  const [publishedUrl, setPublishedUrl] = useState('')
  const [id, setId] = useState(instances.find((item) => item.id === selected)?.id ?? instances[0]?.id ?? '')
  const [step, setStep] = useState(0),
    [version, setVersion] = useState('1.0.0')
  const [mods, setMods] = useState<ContentFile[]>([]),
    [rows, setRows] = useState<Record<string, FileRow>>({})
  const [query, setQuery] = useState(''),
    [file, setFile] = useState(''),
    [fileUrl, setFileUrl] = useState('')
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [loadError, setLoadError] = useState(false),
    [reload, setReload] = useState(0)
  const [packUrl, setPackUrl] = useState(''),
    [packHash, setPackHash] = useState(''),
    [packRequired, setPackRequired] = useState(false)
  const [communityPack, setCommunityPack] = useState<MultiplayerFile>()
  const [worksKind, setWorksKind] = useState<'MOD' | 'MODPACK'>()
  const instance = instances.find((item) => item.id === id)
  useEffect(() => {
    setRows({})
    setQuery('')
    setPackUrl('')
    setPackHash('')
    setCommunityPack(undefined)
  }, [id])
  useEffect(() => {
    let active = true
    setMods([])
    setLoadError(false)
    if (!id) return
    setLoading(true)
    void run('content.list', { id, kind: 'mods' })
      .then((items: ContentFile[]) => {
        if (active) setMods(items.filter((item) => item.enabled && item.name.endsWith('.jar')))
      })
      .catch(() => {
        if (active) setLoadError(true)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [id, reload])
  function change(path: string, mode: 'excluded' | 'required' | 'optional') {
    setRows((previous) => {
      const next = { ...previous }
      if (mode === 'excluded') delete next[path]
      else next[path] = { ...(next[path] ?? { url: '' }), required: mode === 'required' }
      return next
    })
  }
  const paths = [...new Set([...mods.map((mod) => 'mods/' + mod.name), ...Object.keys(rows)])]
  const visible = paths.filter((path) =>
    `${path} ${mods.find((mod) => 'mods/' + mod.name === path)?.title ?? ''}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  )
  const requiredCount = Object.values(rows).filter((row) => row.required).length,
    optionalCount = Object.keys(rows).length - requiredCount
  async function save(online = false) {
    setBusy(true)
    try {
      const path = online ? undefined : await run('dialog.multiplayer', { release: true })
      if (!online && !path) return
      const result = await run(
        online ? 'multiplayer.publish' : 'multiplayer.export',
        {
          id,
          path,
          releaseId: version,
          files: Object.entries(rows).map(([path, entry]) => ({ path, ...entry })),
          clientPack: communityPack
            ? { mode: packRequired ? 'required' : 'optional', file: communityPack }
            : packUrl
              ? {
                  mode: packRequired ? 'required' : 'optional',
                  file: {
                    path: new URL(packUrl).pathname.toLowerCase().endsWith('.zip')
                      ? 'client.zip'
                      : 'client.mrpack',
                    sha256: packHash,
                    source: { provider: 'https', url: packUrl }
                  }
                }
              : undefined
        },
        online ? '清单已上传' : '清单已导出'
      )
      if (online) {
        setPublishedUrl(result.url)
        await run('clipboard.copy', { text: result.url }, '清单链接已复制')
      } else close()
    } catch {
      /* The app shows the service error. */
    } finally {
      setBusy(false)
    }
  }
  return (
    <Overlay
      title="制作整合包清单"
      subtitle={instance ? `${instance.name} · ${runtimeLabel(instance)}` : '从你正在玩的游戏开始'}
      close={() => {
        if (!busy) close()
      }}
    >
      <nav className="mp-steps" aria-label="制作清单步骤">
        {['选择游戏', '挑选内容', '完成清单'].map((label, index) => (
          <button
            type="button"
            key={label}
            aria-current={step === index ? 'step' : undefined}
            disabled={busy || (index > 0 && !id)}
            onClick={() => setStep(index)}
          >
            <span>{step > index ? <Check size={12} /> : index + 1}</span>
            {label}
          </button>
        ))}
      </nav>
      <form
        className="mp-dialog-layout"
        onSubmit={(event) => {
          event.preventDefault()
          if (step < 2) setStep(step + 1)
          else void save()
        }}
      >
        <div className="mp-dialog-scroll">
          {step === 0 && (
            <>
              <SectionTitle>以哪个游戏为基础？</SectionTitle>
              <InstancePicker items={instances} value={id} set={setId} disabled={busy} />
            </>
          )}
          {step === 1 && (
            <>
              <div className="mp-section-title">
                <h3>本机模组</h3>
                <span>
                  {requiredCount} 项必需 · {optionalCount} 项可选
                </span>
              </div>
              <div className="mp-content-toolbar">
                <label className="mp-search">
                  <Search size={15} />
                  <input
                    aria-label="搜索清单内容"
                    placeholder="搜索模组或文件"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="button small"
                  disabled={loading}
                  onClick={() =>
                    setRows((previous) => {
                      const next = { ...previous }
                      for (const mod of mods) next['mods/' + mod.name] ??= { required: true, url: '' }
                      return next
                    })
                  }
                >
                  全部设为必需
                </button>
              </div>
              {loading && (
                <p className="mp-inline-empty mp-muted" role="status">
                  <Loader2 size={17} className="launch-spinner" /> 正在读取模组…
                </p>
              )}
              {loadError && (
                <div className="mp-inline-empty">
                  <p>模组列表读取失败</p>
                  <button
                    className="button small"
                    type="button"
                    onClick={() => setReload((value) => value + 1)}
                  >
                    重试
                  </button>
                </div>
              )}
              {!loading && !loadError && !visible.length && (
                <p className="mp-inline-empty mp-muted">
                  {query ? '没有匹配的内容' : '这个游戏还没有模组，可以从下方资源库添加。'}
                </p>
              )}
              <div className="mp-mod-cards">
                {visible.map((path) => {
                  const row = rows[path],
                    mod = mods.find((mod) => 'mods/' + mod.name === path)
                  return (
                    <article className={'mp-mod-card' + (row ? ' is-selected' : '')} key={path}>
                      <div className="mp-mod-identity">
                        <span className="mod-icon">
                          {mod?.icon ? (
                            <img src={mod.icon} alt="" loading="lazy" />
                          ) : (
                            <Package size={24} strokeWidth={1.4} />
                          )}
                        </span>
                        <div>
                          <strong>{mod?.title ?? path.split('/').at(-1)}</strong>
                          <small>{[mod?.version, mod?.authors].filter(Boolean).join(' · ') || path}</small>
                          {mod?.description && <p>{mod.description}</p>}
                        </div>
                      </div>
                      <div
                        className="mp-segments mp-requirement"
                        role="radiogroup"
                        aria-label={(mod?.title ?? path) + '的安装要求'}
                      >
                        {(['excluded', 'required', 'optional'] as const).map((mode) => (
                          <button
                            type="button"
                            role="radio"
                            aria-checked={
                              mode === 'excluded' ? !row : !!row && row.required === (mode === 'required')
                            }
                            key={mode}
                            onClick={() => change(path, mode)}
                          >
                            {mode === 'excluded' ? '不包含' : mode === 'required' ? '必需' : '可选'}
                          </button>
                        ))}
                      </div>
                      {row && !row.remote && (
                        <details className="mp-mod-source">
                          <summary>
                            {row.url
                              ? '自定下载来源'
                              : mod?.managed
                                ? '沿用原下载来源'
                                : path.startsWith('mods/')
                                  ? '自动匹配 Modrinth'
                                  : '设置下载来源'}
                            <ChevronDown size={13} />
                          </summary>
                          <input
                            type="url"
                            aria-label={path + ' 的下载地址'}
                            placeholder="自定 HTTPS 下载地址"
                            value={row.url}
                            onChange={(event) =>
                              setRows((previous) => ({
                                ...previous,
                                [path]: { ...previous[path], url: event.target.value }
                              }))
                            }
                          />
                        </details>
                      )}
                      {row?.remote && (
                        <span className="mp-source-caption">
                          {row.remote.source.provider === 'modrinth'
                            ? 'Modrinth'
                            : row.remote.source.provider === 'curseforge'
                              ? 'CurseForge'
                              : '在线来源'}
                        </span>
                      )}
                    </article>
                  )
                })}
              </div>
              <button
                type="button"
                className="mp-action-row"
                disabled={busy}
                onClick={() => setWorksKind('MOD')}
              >
                <span className="mp-action-icon">
                  <Package size={20} />
                </span>
                <span className="mp-action-copy">
                  <strong>从我的模组选择</strong>
                  <small>使用发布在 ModMind 的作品</small>
                </span>
                <ArrowRight size={16} />
              </button>
              {id && (
                <ResourcePicker
                  key={id}
                  id={id}
                  run={run}
                  add={(remote) =>
                    setRows((previous) => {
                      const next = { ...previous }
                      let required = true
                      for (const [path, row] of Object.entries(next)) {
                        const source = row.remote?.source
                        if (
                          source &&
                          'projectId' in source &&
                          'projectId' in remote.source &&
                          source.provider === remote.source.provider &&
                          source.projectId === remote.source.projectId
                        ) {
                          required = row.required
                          delete next[path]
                        }
                      }
                      next[remote.path] = { required, url: '', remote }
                      return next
                    })
                  }
                />
              )}
              <details className="mp-disclosure">
                <summary>
                  <FilePlus2 size={16} />
                  <span>配置与脚本</span>
                  <small>添加其他客户端文件</small>
                  <ChevronDown size={15} />
                </summary>
                <div className="mp-disclosure-body">
                  <div className="mp-field-grid">
                    <label className="mp-field">
                      实例内路径
                      <input
                        placeholder="config/example.toml"
                        value={file}
                        onChange={(event) => setFile(event.target.value)}
                      />
                    </label>
                    <label className="mp-field">
                      下载地址
                      <input
                        type="url"
                        placeholder="https://…"
                        value={fileUrl}
                        onChange={(event) => setFileUrl(event.target.value)}
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    className="button"
                    disabled={!file.trim() || !fileUrl.trim()}
                    onClick={() => {
                      setRows((previous) => ({
                        ...previous,
                        [file.trim()]: { required: true, url: fileUrl.trim() }
                      }))
                      setFile('')
                      setFileUrl('')
                    }}
                  >
                    添加文件
                  </button>
                </div>
              </details>
            </>
          )}
          {step === 2 && (
            <>
              {publishedUrl && (
                <div className="mp-invite-result">
                  <p>清单已发布</p>
                  <button
                    type="button"
                    className="button small"
                    onClick={() => void run('clipboard.copy', { text: publishedUrl }, '链接已复制')}
                  >
                    复制链接
                  </button>
                </div>
              )}
              <div className="mp-server-preview">
                <span className="mp-server-preview-icon">
                  <FileJson size={28} strokeWidth={1.4} />
                </span>
                <div>
                  <strong>{instance?.name}</strong>
                  <span>{instance && runtimeLabel(instance)}</span>
                </div>
              </div>
              <div className="mp-stats">
                <div>
                  <strong>{requiredCount}</strong>
                  <small>必需内容</small>
                </div>
                <div>
                  <strong>{optionalCount}</strong>
                  <small>可选内容</small>
                </div>
                <div>
                  <strong>{packUrl || communityPack ? '1' : '—'}</strong>
                  <small>完整客户端包</small>
                </div>
              </div>
              <label className="mp-field">
                清单版本
                <input
                  required
                  pattern={'[\\w.+\\-]+'}
                  maxLength={120}
                  value={version}
                  disabled={busy}
                  onChange={(event) => setVersion(event.target.value)}
                />
              </label>
              <details className="mp-disclosure" open={packUrl || communityPack ? true : undefined}>
                <summary>
                  <Package size={16} />
                  <span>完整客户端包</span>
                  <small>按需附加</small>
                  <ChevronDown size={15} />
                </summary>
                <div className="mp-disclosure-body">
                  <button
                    type="button"
                    className="mp-action-row"
                    disabled={busy}
                    onClick={() => setWorksKind('MODPACK')}
                  >
                    <span className="mp-action-icon">
                      <Package size={20} />
                    </span>
                    <span className="mp-action-copy">
                      <strong>{communityPack?.path || '从我的整合包选择'}</strong>
                      <small>使用发布在 ModMind 的作品</small>
                    </span>
                    <ArrowRight size={16} />
                  </button>
                  {communityPack && (
                    <button
                      type="button"
                      className="button small"
                      onClick={() => setCommunityPack(undefined)}
                    >
                      移除已选整合包
                    </button>
                  )}
                  {!communityPack && (
                    <>
                      <label className="mp-field">
                        下载地址
                        <input
                          type="url"
                          placeholder=".mrpack 或 .zip 的 HTTPS 地址"
                          value={packUrl}
                          onChange={(event) => setPackUrl(event.target.value)}
                        />
                      </label>
                    </>
                  )}
                  {(packUrl || communityPack) && (
                    <>
                      {!communityPack && (
                        <label className="mp-field">
                          SHA-256
                          <input
                            required
                            pattern="[a-fA-F0-9]{64}"
                            value={packHash}
                            onChange={(event) => setPackHash(event.target.value)}
                          />
                        </label>
                      )}
                      <div className="mp-choice-grid" role="radiogroup" aria-label="完整客户端要求">
                        <Choice
                          selected={!packRequired}
                          title="玩家可选"
                          detail="也可按模组清单准备"
                          onClick={() => setPackRequired(false)}
                        />
                        <Choice
                          selected={packRequired}
                          title="必须使用"
                          detail="所有玩家使用完整包"
                          onClick={() => setPackRequired(true)}
                        />
                      </div>
                    </>
                  )}
                </div>
              </details>
            </>
          )}
        </div>
        <footer className="mp-dialog-footer">
          {step > 0 && (
            <button type="button" className="button" disabled={busy} onClick={() => setStep(step - 1)}>
              <ArrowLeft size={15} />
              上一步
            </button>
          )}
          <span className="mp-footer-spacer" />
          {step === 2 && (
            <button
              type="button"
              className="button"
              disabled={busy || !canPublish}
              title={canPublish ? '发布并复制清单链接' : '登录 ModMind 后可在线发布'}
              onClick={() => void save(true)}
            >
              <Globe2 size={15} />
              上传并复制链接
            </button>
          )}
          <button className="button primary" disabled={busy || !id}>
            {busy ? (
              <Loader2 size={15} className="launch-spinner" />
            ) : step === 2 ? (
              <Download size={15} />
            ) : (
              <ArrowRight size={15} />
            )}
            {busy ? '正在导出…' : step === 2 ? '导出清单' : '下一步'}
          </button>
        </footer>
      </form>
      {worksKind && (
        <ModMindWorkPicker
          account={account}
          run={run}
          category={worksKind}
          close={() => setWorksKind(undefined)}
          select={(file) => {
            if (worksKind === 'MODPACK') {
              setCommunityPack(file)
              setPackUrl('')
              setPackHash('')
            } else
              setRows((previous) => ({ ...previous, [file.path]: { required: true, url: '', remote: file } }))
          }}
        />
      )}
    </Overlay>
  )
}

function ResourcePicker({ id, run, add }: { id: string; run: Run; add: (file: MultiplayerFile) => void }) {
  const [provider, setProvider] = useState('modrinth'),
    [query, setQuery] = useState('')
  const [projects, setProjects] = useState<
    { id: string; title: string; icon?: string; description?: string }[]
  >([])
  const [project, setProject] = useState(''),
    [versions, setVersions] = useState<{ name: string; file: MultiplayerFile; dependencies: string[] }[]>([])
  const [busy, setBusy] = useState(false),
    [searched, setSearched] = useState(false),
    [error, setError] = useState(false),
    [added, setAdded] = useState('')
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
    },
    []
  )
  async function search() {
    const current = ++request.current
    setBusy(true)
    setProject('')
    setVersions([])
    setError(false)
    setSearched(true)
    setProjects([])
    try {
      const values = await run('multiplayer.resources.search', { id, provider, query })
      if (current === request.current) setProjects(values)
    } catch {
      if (current === request.current) setError(true)
    } finally {
      if (current === request.current) setBusy(false)
    }
  }
  async function pick(value: string) {
    const current = ++request.current
    setProject(value)
    setVersions([])
    setBusy(true)
    setError(false)
    setAdded('')
    try {
      const values = await run('multiplayer.resources.versions', { id, provider, project: value })
      if (current === request.current) setVersions(values)
    } catch {
      if (current === request.current) setError(true)
    } finally {
      if (current === request.current) setBusy(false)
    }
  }
  return (
    <details className="mp-disclosure mp-source-picker">
      <summary>
        <Globe2 size={16} />
        <span>从资源库添加</span>
        <small>Modrinth · CurseForge</small>
        <ChevronDown size={15} />
      </summary>
      <div className="mp-disclosure-body">
        <div className="mp-segments" role="radiogroup" aria-label="模组来源">
          {['modrinth', 'curseforge'].map((source) => (
            <button
              type="button"
              role="radio"
              aria-checked={provider === source}
              key={source}
              onClick={() => {
                request.current++
                setProvider(source)
                setProjects([])
                setProject('')
                setVersions([])
                setSearched(false)
                setBusy(false)
                setError(false)
              }}
            >
              {source === 'modrinth' ? 'Modrinth' : 'CurseForge'}
            </button>
          ))}
        </div>
        <div className="mp-content-toolbar">
          <label className="mp-search">
            <Search size={15} />
            <input
              aria-label="搜索在线模组"
              placeholder="搜索模组名称"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  if (!busy) void search()
                }
              }}
            />
          </label>
          <button type="button" className="button" disabled={busy} onClick={() => void search()}>
            搜索
          </button>
        </div>
        {busy && (
          <p role="status" className="mp-inline-empty mp-muted">
            <Loader2 size={16} className="launch-spinner" /> 正在查询…
          </p>
        )}
        {error && (
          <div className="mp-inline-empty">
            <span>资源读取失败</span>
            <button
              type="button"
              className="button small"
              onClick={() => void (project ? pick(project) : search())}
            >
              重试
            </button>
          </div>
        )}
        {!project && (
          <div className="mp-resource-results" role="radiogroup" aria-label="在线模组项目">
            {projects.map((entry) => (
              <Choice
                key={entry.id}
                selected={false}
                title={entry.title}
                detail={entry.description}
                icon={entry.icon ? <img src={entry.icon} alt="" loading="lazy" /> : <Package size={22} />}
                onClick={() => void pick(entry.id)}
              />
            ))}
          </div>
        )}
        {project && (
          <>
            <button
              type="button"
              className="mp-text-button"
              onClick={() => {
                request.current++
                setProject('')
                setVersions([])
                setBusy(false)
                setError(false)
              }}
            >
              <ArrowLeft size={14} />
              {projects.find((item) => item.id === project)?.title ?? '搜索结果'}
            </button>
            <div className="mp-resource-results">
              {versions.map((entry) => (
                <div
                  className={'mp-file-tile' + (added === entry.file.path ? ' is-selected' : '')}
                  key={entry.file.path}
                >
                  <Package size={20} />
                  <span>
                    <strong>{entry.name}</strong>
                    <small>
                      {entry.dependencies.length
                        ? `${entry.dependencies.length} 项必需依赖会自动补齐`
                        : entry.file.path.split('/').at(-1)}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="button small"
                    disabled={added === entry.file.path}
                    onClick={() => {
                      add(entry.file)
                      setAdded(entry.file.path)
                    }}
                  >
                    {added === entry.file.path ? '已添加' : '添加'}
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        {!busy && !error && searched && !(project ? versions.length : projects.length) && (
          <p className="mp-inline-empty mp-muted">
            {project ? '这个游戏版本下暂无兼容文件' : '没有找到匹配的模组'}
          </p>
        )}
      </div>
    </details>
  )
}
