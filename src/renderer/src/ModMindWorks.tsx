import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  Package,
  RefreshCw,
  Search
} from 'lucide-react'
import type {
  Catalog,
  GameVersion,
  Instance,
  ModMindAccount,
  MultiplayerFile,
  Snapshot
} from '../../shared/types'
import type {
  ModMindPreparedWork,
  ModMindTerms,
  ModMindWork,
  ModMindWorksPage
} from '../../shared/modmindCommunity'
import { Overlay, type Run } from './MultiplayerDialogs'
import { InstancePicker } from './MultiplayerCards'
import { Select } from './Select'
import { ModMindAvatar } from './ModMindAvatar'
import { ModMindWorkDetail, WorkCover, workBytes as bytes, workStatus as status } from './ModMindWorkDetail'
import { WorkCompatibilityTags } from './WorkCompatibilityTags'
import { matchesCommunityHints } from '../../shared/communityCompatibility'
import {
  NEW_INSTANCE,
  communityGames,
  communityRuntime,
  matchesModMinecraft
} from '../../shared/installationRuntime'
import { loaderNames } from './MultiplayerCards'

/** The same account gate, terms and artifact selection serve installation and server manifests. */
export function ModMindWorkBrowser({
  account,
  run,
  category,
  scope = 'mine',
  onPrepared
}: {
  account?: ModMindAccount
  run: Run
  category?: 'MOD' | 'MODPACK'
  scope?: 'mine' | 'verified'
  onPrepared: (work: ModMindPreparedWork) => void
}) {
  const [items, setItems] = useState<ModMindWork[]>([])
  const [query, setQuery] = useState(''),
    [search, setSearch] = useState('')
  const [kind, setKind] = useState(category ?? '')
  const [cursor, setCursor] = useState<string>(),
    [more, setMore] = useState('')
  const [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(false)
  const [error, setError] = useState(''),
    [terms, setTerms] = useState<ModMindTerms>()
  const [showTerms, setShowTerms] = useState(false),
    [accepting, setAccepting] = useState(false)
  const [preparing, setPreparing] = useState('')
  const [selected, setSelected] = useState<{ work: ModMindWork; owner?: string }>()
  const request = useRef(''),
    generation = useRef(0)
  const connected = account?.phase === 'connected' && account.nativeLogin
  useEffect(() => {
    setCursor(undefined)
    setMore('')
    setItems([])
    setTerms(undefined)
    setShowTerms(false)
    setPreparing('')
    setError('')
    setSelected(undefined)
    return () => {
      ++generation.current
      if (request.current)
        void window.moko.invoke('modmind.works.cancel', { requestId: request.current }).catch(() => {})
    }
  }, [account?.accountId, connected, scope])
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query.trim())
      setCursor(undefined)
    }, 300)
    return () => clearTimeout(timer)
  }, [query])
  useEffect(() => {
    const token = ++generation.current
    if (!connected) return
    setLoading(true)
    setError('')
    void (async () => {
      const state = await run('modmind.community.state')
      if (token !== generation.current) return
      if (!state.termsAccepted) {
        const value: ModMindTerms = await run('modmind.community.terms')
        if (token === generation.current) {
          setTerms(value)
          setItems([])
        }
        return
      }
      setTerms(undefined)
      const result: ModMindWorksPage = await run('modmind.works.list', {
        scope,
        query: search,
        category: category ?? (kind || undefined),
        cursor
      })
      if (token === generation.current) {
        setItems((previous) =>
          cursor
            ? [...previous, ...result.items.filter((item) => !previous.some((old) => old.id === item.id))]
            : result.items
        )
        setMore(result.nextCursor ?? '')
      }
    })()
      .catch((cause) => {
        if (token === generation.current) setError(cause.message)
      })
      .finally(() => {
        if (token === generation.current) setLoading(false)
      })
    return () => {
      if (token === generation.current) ++generation.current
    }
  }, [connected, account?.accountId, search, kind, cursor, revision, scope])
  async function prepare(work: ModMindWork) {
    const token = generation.current,
      requestId = crypto.randomUUID()
    request.current = requestId
    setPreparing(work.id)
    setError('')
    try {
      const result: ModMindPreparedWork = await run('modmind.works.prepare', {
        workId: work.id,
        versionId: work.latestVersion!.id,
        requestId
      })
      if (token === generation.current && request.current === requestId) onPrepared(result)
    } catch (cause) {
      if (token === generation.current && request.current === requestId) setError((cause as Error).message)
    } finally {
      if (request.current === requestId) {
        request.current = ''
        setPreparing('')
      }
    }
  }
  if (!connected)
    return (
      <div className="mm-connect-card">
        <span className="mm-connect-icon">
          <Package size={28} strokeWidth={1.4} />
        </span>
        <h3>{scope === 'mine' ? '让作品来到游戏里' : '发现茉可作者的作品'}</h3>
        <p>
          {scope === 'mine'
            ? '连接 ModMind，使用自己发布的模组和整合包。'
            : '登录 ModMind，下载社区认证的模组与整合包。'}
        </p>
        <button
          type="button"
          className="button primary"
          disabled={account?.phase === 'waiting'}
          onClick={() => void run('modmind.login').catch(() => {})}
        >
          <ExternalLink size={16} />
          {account?.phase === 'waiting' ? '在浏览器完成登录…' : '连接 ModMind'}
        </button>
        {account?.phase === 'waiting' && (
          <div className="actions">
            <button
              type="button"
              className="button small"
              onClick={() => void run('modmind.openLogin').catch(() => {})}
            >
              重新打开登录页
            </button>
            <button
              type="button"
              className="button small"
              onClick={() => void run('modmind.logout').catch(() => {})}
            >
              取消登录
            </button>
          </div>
        )}
        {account?.error && <p className="mp-inline-error">{account.error}</p>}
      </div>
    )
  return (
    <div className="mm-works-browser" aria-busy={loading || !!preparing}>
      {selected && selected.owner === account?.accountId && (
        <ModMindWorkDetail
          key={selected.owner + ':' + selected.work.id}
          work={selected.work}
          run={run}
          back={() => setSelected(undefined)}
          preparing={!!preparing}
          prepare={(work) => void prepare(work)}
        />
      )}
      <div className="mm-works-index" hidden={!!selected}>
        <div className="mm-works-toolbar">
          <div className="search">
            <Search size={16} />
            <input
              aria-label={scope === 'mine' ? '搜索我的作品' : '搜索社区作品'}
              placeholder={scope === 'mine' ? '搜索我的作品' : '搜索社区作品'}
              maxLength={100}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {!category && (
            <Select
              aria-label="作品类型"
              value={kind}
              onValueChange={(value) => {
                setKind(value as typeof kind)
                setCursor(undefined)
              }}
            >
              <option value="">全部作品</option>
              <option value="MOD">模组</option>
              <option value="MODPACK">整合包</option>
            </Select>
          )}
          <button
            type="button"
            className="icon-button"
            title={scope === 'mine' ? '刷新我的作品' : '刷新社区作品'}
            aria-label={scope === 'mine' ? '刷新我的作品' : '刷新社区作品'}
            disabled={loading || !!preparing}
            onClick={() => {
              setCursor(undefined)
              setRevision(revision + 1)
            }}
          >
            <RefreshCw size={17} className={loading ? 'spin' : undefined} />
          </button>
        </div>
        {error && (
          <div className="notice error" role="alert">
            {error}
            <button type="button" className="button small" onClick={() => setRevision(revision + 1)}>
              重试
            </button>
          </div>
        )}
        {terms ? (
          <div className="mm-connect-card">
            <h3>先读一下作品使用协议</h3>
            <p>首次连接作品库需要你确认社区协议。</p>
            <button type="button" className="button" onClick={() => setShowTerms(true)}>
              阅读协议
              <ArrowRight size={15} />
            </button>
          </div>
        ) : (
          <>
            <div
              className="mm-work-list"
              role="region"
              aria-label={scope === 'mine' ? '我的作品列表' : '社区作品列表'}
              tabIndex={0}
            >
              {items
                .filter((work) => work.category !== 'PLUGIN')
                .map((work) => (
                  <article className="mm-work-row" key={work.id}>
                    <button
                      type="button"
                      className="resource-row mm-work-open"
                      aria-label={'查看 ' + work.name}
                      onClick={() => {
                        setError('')
                        setSelected({ work, owner: account?.accountId })
                      }}
                    >
                      <WorkCover work={work} />
                      <div className="mm-work-copy">
                        <div className="mm-work-title">
                          <h2 title={work.name}>{work.name}</h2>
                          <WorkCompatibilityTags value={work.compatibility} />
                        </div>
                        <p>{work.summary || 'ModMind 创作作品'}</p>
                        <small>
                          {work.category === 'MOD' ? '模组' : '整合包'} ·{' '}
                          {work.authorName ? work.authorName + ' · ' : ''}
                          {work.latestVersion?.version || '尚无版本'}
                          {work.downloadCount !== undefined
                            ? ' · ' +
                              Intl.NumberFormat('zh-CN', { notation: 'compact' }).format(work.downloadCount) +
                              ' 次下载'
                            : ''}
                        </small>
                      </div>
                      <ChevronRight size={18} />
                    </button>
                    <div className="mm-work-actions">
                      {!work.canDownload && <span className="mm-work-status">{status(work)}</span>}
                      <button
                        type="button"
                        className="button small"
                        disabled={!!preparing || !work.canDownload || !work.latestVersion}
                        onClick={() => void prepare(work)}
                      >
                        {preparing === work.id ? (
                          <Loader2 size={15} className="spin" />
                        ) : (
                          <Download size={15} />
                        )}
                        选择成品
                      </button>
                    </div>
                  </article>
                ))}
            </div>
            {!loading && !error && !items.filter((work) => work.category !== 'PLUGIN').length && (
              <div className="mm-connect-card">
                <Package size={30} strokeWidth={1.3} />
                <h3>
                  {search
                    ? '没有找到匹配的作品'
                    : scope === 'mine'
                      ? '这里会显示你发布的作品'
                      : '暂时没有可下载的作品'}
                </h3>
                <p>
                  {scope === 'mine'
                    ? '在 ModMind 发布模组或整合包，通过认证后即可下载使用。'
                    : '社区认证的模组和整合包会出现在这里。'}
                </p>
              </div>
            )}
            {loading && (
              <p className="mm-work-progress">
                <Loader2 size={17} className="spin" />
                正在读取作品…
              </p>
            )}
            {more && (
              <button
                type="button"
                className="button"
                disabled={loading || !!preparing}
                onClick={() => setCursor(more)}
              >
                加载更多
              </button>
            )}
          </>
        )}
      </div>
      {selected && error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {preparing && (
        <div className="mm-work-progress" role="status">
          <Loader2 size={17} className="spin" />
          <span>正在下载并读取作品成品…</span>
          <button
            type="button"
            className="button small"
            onClick={() => {
              const id = request.current
              request.current = ''
              setPreparing('')
              void window.moko.invoke('modmind.works.cancel', { requestId: id }).catch(() => {})
            }}
          >
            取消
          </button>
        </div>
      )}
      {showTerms && terms && (
        <Overlay
          title="ModMind 作品使用协议"
          subtitle={'版本 ' + terms.version}
          size="medium"
          close={() => {
            if (!accepting) setShowTerms(false)
          }}
        >
          <div className="mp-dialog-layout">
            <div className="mp-dialog-scroll mm-terms">
              {terms.sections.map((part, index) => (
                <section key={index}>
                  <h3>{part.title}</h3>
                  <p>{part.text}</p>
                </section>
              ))}
            </div>
            <footer className="mp-dialog-footer">
              <button
                type="button"
                className="button"
                disabled={accepting}
                onClick={() => setShowTerms(false)}
              >
                稍后
              </button>
              <button
                type="button"
                className="button primary"
                disabled={accepting}
                onClick={() => {
                  setAccepting(true)
                  void run('modmind.community.acceptTerms', { version: terms.version })
                    .then(() => {
                      setShowTerms(false)
                      setTerms(undefined)
                      setRevision(revision + 1)
                    })
                    .catch((cause) => {
                      setError(cause.message)
                      setShowTerms(false)
                      setRevision(revision + 1)
                    })
                    .finally(() => setAccepting(false))
                }}
              >
                {accepting ? <Loader2 size={16} className="spin" /> : <Check size={16} />}同意并继续
              </button>
            </footer>
          </div>
        </Overlay>
      )}
    </div>
  )
}

function ArtifactCards({
  prepared,
  value,
  set
}: {
  prepared: ModMindPreparedWork
  value: string
  set: (value: string) => void
}) {
  return (
    <div className="mm-artifacts">
      {prepared.artifacts.map((artifact) => (
        <button
          type="button"
          className={'mp-file-tile' + (value === artifact.artifact ? ' is-selected' : '')}
          key={artifact.artifact}
          aria-pressed={value === artifact.artifact}
          onClick={() => set(artifact.artifact)}
        >
          <Package size={23} />
          <span>
            <strong>{artifact.name}</strong>
            <small>
              {[artifact.minecraft, artifact.loader, bytes(artifact.size)].filter(Boolean).join(' · ')}
            </small>
          </span>
          {value === artifact.artifact && <Check size={16} />}
        </button>
      ))}
    </div>
  )
}

export function ModMindWorksPage({
  state,
  run,
  done,
  scope = 'mine'
}: {
  state: Snapshot
  run: Run
  done: (id: string, task: boolean) => void
  scope?: 'mine' | 'verified'
}) {
  const [prepared, setPrepared] = useState<ModMindPreparedWork>(),
    [member, setMember] = useState(''),
    [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [showOther, setShowOther] = useState(false)
  const [newGame, setNewGame] = useState(''),
    [newLoader, setNewLoader] = useState('')
  const [games, setGames] = useState<GameVersion[]>([]),
    [gamesError, setGamesError] = useState(''),
    [gamesRevision, setGamesRevision] = useState(0)
  const [loadingGames, setLoadingGames] = useState(false)
  useEffect(() => {
    setPrepared(undefined)
    setError('')
    setShowOther(false)
  }, [state.modmindAccount?.accountId, state.modmindAccount?.phase])
  const artifact = prepared?.artifacts.find((value) => value.artifact === member)
  useEffect(() => {
    if (!prepared || artifact?.kind !== 'mod') return
    let active = true
    setLoadingGames(true)
    setGamesError('')
    void window.moko
      .invoke<Catalog<GameVersion[]>>('versions')
      .then((value) => {
        if (active) setGames(value.data)
      })
      .catch((cause) => {
        if (active) setGamesError(cause.message)
      })
      .finally(() => {
        if (active) setLoadingGames(false)
      })
    return () => {
      active = false
    }
  }, [prepared, member, gamesRevision])
  const creating = target === NEW_INSTANCE
  const newGames = artifact ? communityGames(artifact, prepared?.work.compatibility, games) : []
  let runtime: ReturnType<typeof communityRuntime> | undefined
  let runtimeError = ''
  if (artifact?.kind === 'mod' && creating) {
    try {
      runtime = communityRuntime(artifact, prepared?.work.compatibility, games, newGame, newLoader)
    } catch (cause) {
      runtimeError = (cause as Error).message
    }
  }
  const compatible = (item: Instance, loader?: string) =>
    !item.unavailable &&
    !item.multiplayer?.temporary &&
    item.loader !== 'vanilla' &&
    (!loader || item.loader === loader)
  const options = state.instances.filter((item) => compatible(item, artifact?.loader))
  const hintMatches = (item: Instance, work: ModMindPreparedWork, loader?: string) =>
    matchesCommunityHints(
      item,
      work.work.compatibility
        ? { ...work.work.compatibility, loaders: loader ? [] : work.work.compatibility.loaders }
        : undefined
    )
  const matched = prepared
    ? options.filter((item) =>
        artifact?.minecraftRequirements?.length
          ? matchesModMinecraft(item.minecraft, artifact.minecraftRequirements)
          : hintMatches(item, prepared, artifact?.loader)
      )
    : options
  const hasAlternatives = !!matched.length && matched.length < options.length
  const visibleOptions = hasAlternatives && !showOther ? matched : options
  return (
    <>
      {scope === 'mine' && (
        <div className="mm-account-strip">
          <ModMindAvatar account={state.modmindAccount} />
          <span>
            <strong>{state.modmindAccount?.name || 'ModMind'}</strong>
            <small>自己发布的模组与整合包</small>
          </span>
        </div>
      )}
      <ModMindWorkBrowser
        scope={scope}
        account={state.modmindAccount}
        run={run}
        onPrepared={(value) => {
          setPrepared(value)
          setShowOther(false)
          const first = value.artifacts[0]
          setMember(first.artifact)
          setNewGame('')
          setNewLoader('')
          const base = state.instances.filter((item) => compatible(item, first.loader))
          const candidates = base.filter((item) =>
            first.minecraftRequirements?.length
              ? matchesModMinecraft(item.minecraft, first.minecraftRequirements)
              : hintMatches(item, value, first.loader)
          )
          setTarget(
            candidates.find((item) => item.id === state.selectedInstance)?.id ??
              candidates[0]?.id ??
              NEW_INSTANCE
          )
          setError('')
        }}
      />
      {prepared && (
        <Overlay
          title={prepared.work.name}
          subtitle={'版本 ' + prepared.version.version}
          size="medium"
          close={() => {
            if (!busy) setPrepared(undefined)
          }}
        >
          <div className="mp-dialog-layout">
            <div className="mp-dialog-scroll">
              <ArtifactCards
                prepared={prepared}
                value={member}
                set={(value) => {
                  setMember(value)
                  setTarget(NEW_INSTANCE)
                  setNewGame('')
                  setNewLoader('')
                  setShowOther(false)
                }}
              />
              {artifact?.kind === 'mod' ? (
                <>
                  <div className="mm-install-heading">
                    <h3 className="mm-section-heading">添加到游戏</h3>
                    <WorkCompatibilityTags
                      value={
                        artifact.minecraftRequirements?.length
                          ? {
                              minecraft: artifact.minecraftRequirements,
                              loaders: artifact.loader
                                ? [artifact.loader as 'fabric' | 'forge' | 'neoforge' | 'quilt']
                                : (prepared.work.compatibility?.loaders ?? [])
                            }
                          : prepared.work.compatibility
                      }
                    />
                    {hasAlternatives && (
                      <button
                        type="button"
                        className="button small"
                        disabled={busy}
                        onClick={() => {
                          if (
                            showOther &&
                            target !== NEW_INSTANCE &&
                            !matched.some((item) => item.id === target)
                          )
                            setTarget(matched[0]?.id ?? '')
                          setShowOther(!showOther)
                        }}
                      >
                        {showOther ? '只看匹配版本' : '显示其他版本'}
                      </button>
                    )}
                  </div>
                  <InstancePicker
                    items={visibleOptions}
                    value={target}
                    set={setTarget}
                    disabled={busy}
                    create="自动匹配版本与环境"
                  />
                  {creating && (
                    <>
                      <div className="new-instance-settings">
                        <label>
                          Minecraft
                          <Select
                            aria-label="新建游戏版本"
                            value={newGame || runtime?.minecraft || ''}
                            disabled={busy || loadingGames}
                            onValueChange={setNewGame}
                          >
                            <option value="">选择游戏版本</option>
                            {newGames.map((game) => (
                              <option key={game} value={game}>
                                {game}
                              </option>
                            ))}
                          </Select>
                        </label>
                        <label>
                          加载器
                          <Select
                            aria-label="新建游戏加载器"
                            value={
                              newLoader ||
                              runtime?.loader ||
                              artifact.loader ||
                              prepared.work.compatibility?.loaders[0] ||
                              ''
                            }
                            disabled={busy}
                            onValueChange={setNewLoader}
                          >
                            <option value="">选择加载器</option>
                            {Object.entries(loaderNames)
                              .filter(
                                ([id]) => id !== 'vanilla' && (!artifact.loader || id === artifact.loader)
                              )
                              .map(([id, label]) => (
                                <option key={id} value={id}>
                                  {label}
                                </option>
                              ))}
                          </Select>
                        </label>
                      </div>
                      {loadingGames ? (
                        <p className="mp-muted">正在匹配游戏版本…</p>
                      ) : gamesError ? (
                        <p className="mp-muted">
                          {gamesError}{' '}
                          <button className="button small" onClick={() => setGamesRevision((v) => v + 1)}>
                            重试
                          </button>
                        </p>
                      ) : runtimeError ? (
                        <p className="mp-muted">{runtimeError}</p>
                      ) : (
                        <p className="mp-muted">
                          将创建 {runtime?.minecraft} · {runtime && loaderNames[runtime.loader]}
                          ，下载所需游戏与 Java 后添加模组。
                        </p>
                      )}
                    </>
                  )}
                  <p className="mp-muted">
                    {artifact.minecraftRequirements?.length
                      ? '按模组文件声明匹配游戏版本与加载器。'
                      : prepared.work.compatibility?.minecraft.length
                        ? '按作者标注优先匹配游戏，也可手动选择其他版本。'
                        : '请选用作品支持的 Minecraft 版本。'}{' '}
                    依赖请按作品介绍补齐。
                  </p>
                </>
              ) : (
                <p className="notice">将创建独立游戏，并下载整合包需要的游戏、加载器和资源。</p>
              )}
              {error && (
                <p className="notice error" role="alert">
                  {error}
                </p>
              )}
            </div>
            <footer className="mp-dialog-footer">
              <button type="button" className="button" disabled={busy} onClick={() => setPrepared(undefined)}>
                取消
              </button>
              <button
                type="button"
                className="button primary"
                disabled={
                  busy ||
                  !artifact ||
                  (artifact.kind === 'mod' &&
                    (creating ? !runtime || loadingGames : !options.some((item) => item.id === target)))
                }
                onClick={() => {
                  setBusy(true)
                  setError('')
                  void run(
                    'modmind.works.install',
                    {
                      workId: prepared.work.id,
                      versionId: prepared.version.id,
                      artifact: member,
                      ...(artifact?.kind === 'mod'
                        ? creating
                          ? { newInstance: true, game: runtime?.minecraft, loader: runtime?.loader }
                          : { id: target }
                        : {})
                    },
                    '作品安装已提交'
                  )
                    .then((result) => {
                      setPrepared(undefined)
                      done(result?.instance?.id ?? (creating ? '' : target), true)
                    })
                    .catch((cause) => setError(cause.message))
                    .finally(() => setBusy(false))
                }}
              >
                {busy ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
                {artifact?.kind === 'mod' ? (creating ? '新建并安装' : '添加到游戏') : '下载并安装'}
              </button>
            </footer>
          </div>
        </Overlay>
      )}
    </>
  )
}

export function ModMindWorkPicker({
  account,
  run,
  category,
  select,
  close
}: {
  account?: ModMindAccount
  run: Run
  category: 'MOD' | 'MODPACK'
  select: (file: MultiplayerFile) => void
  close: () => void
}) {
  const [prepared, setPrepared] = useState<ModMindPreparedWork>(),
    [member, setMember] = useState('')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    setPrepared(undefined)
  }, [account?.accountId, account?.phase])
  return (
    <Overlay
      title={category === 'MOD' ? '从我的模组选择' : '从我的整合包选择'}
      subtitle="ModMind 作品"
      size="medium"
      close={() => {
        if (!busy) close()
      }}
    >
      <div className="mp-dialog-layout">
        <div className="mp-dialog-scroll">
          {prepared ? (
            <>
              <h3>{prepared.work.name}</h3>
              <ArtifactCards prepared={prepared} value={member} set={setMember} />
              {error && <p className="notice error">{error}</p>}
            </>
          ) : (
            <ModMindWorkBrowser
              account={account}
              run={run}
              category={category}
              onPrepared={(value) => {
                setPrepared(value)
                setMember(value.artifacts[0].artifact)
              }}
            />
          )}
        </div>
        {prepared && (
          <footer className="mp-dialog-footer">
            <button type="button" className="button" disabled={busy} onClick={() => setPrepared(undefined)}>
              返回作品
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => {
                setBusy(true)
                setError('')
                void run('modmind.works.file', {
                  workId: prepared.work.id,
                  versionId: prepared.version.id,
                  artifact: member
                })
                  .then((file) => {
                    select(file)
                    close()
                  })
                  .catch((cause) => setError(cause.message))
                  .finally(() => setBusy(false))
              }}
            >
              {busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />}加入清单
            </button>
          </footer>
        )}
      </div>
    </Overlay>
  )
}
