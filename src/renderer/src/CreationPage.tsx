import { Select } from './Select'
import { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Download,
  FolderHeart,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  X
} from 'lucide-react'
import type { CreationArtifact, CreationCatalog, LocalCreation, Snapshot } from '../../shared/types'
import { ModMindWorksPage } from './ModMindWorks'

type Run = (command: string, input?: Record<string, unknown>, success?: string) => Promise<any>
const kinds: Record<string, string> = {
  mod: '模组',
  modpack: '整合包',
  'server-plugin': '服务端插件',
  resourcepack: '资源包',
  shader: '光影',
  other: '其他作品'
}
const size = (n: number) =>
  n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB'

// Keep the last successful result across page visits, including scans completed after leaving.
let cachedCatalog: CreationCatalog | undefined
let pendingCatalog: Promise<CreationCatalog> | undefined
function loadCatalog(refresh: boolean): Promise<CreationCatalog> {
  if (!pendingCatalog)
    pendingCatalog = window.moko
      .invoke<CreationCatalog>('creation.list', { refresh })
      .then((value) => (cachedCatalog = value))
      .finally(() => {
        pendingCatalog = undefined
      })
  return pendingCatalog
}

export function CreationPage(props: {
  state: Snapshot
  run: Run
  done: (id: string, task: boolean) => void
}) {
  const [tab, setTab] = useState('local')
  return (
    <>
      <nav className="mm-creation-tabs" aria-label="创作来源">
        <button type="button" className={tab === 'local' ? 'active' : ''} onClick={() => setTab('local')}>
          本机项目
        </button>
        <button type="button" className={tab === 'online' ? 'active' : ''} onClick={() => setTab('online')}>
          我的作品
        </button>
      </nav>
      {tab === 'local' ? (
        <LocalCreationPage {...props} />
      ) : (
        <>
          <header className="page-toolbar">
            <div>
              <h1>我的作品</h1>
              <p className="muted">将 ModMind 作品安装到游戏，也能选入服务器清单。</p>
            </div>
          </header>
          <ModMindWorksPage {...props} />
        </>
      )}
    </>
  )
}

function LocalCreationPage({
  state,
  run,
  done
}: {
  state: Snapshot
  run: Run
  done: (id: string, task: boolean) => void
}) {
  const [catalog, setCatalog] = useState<CreationCatalog | undefined>(() => cachedCatalog),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0),
    [query, setQuery] = useState(''),
    [filter, setFilter] = useState('all'),
    [chosen, setChosen] = useState<LocalCreation>(),
    [artifactId, setArtifactId] = useState(''),
    [target, setTarget] = useState(''),
    [working, setWorking] = useState(false),
    [installError, setInstallError] = useState('')
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    // Ordinary visits share the service's cache; explicit refresh always rescans.
    loadCatalog(revision > 0)
      .then((value) => {
        if (active) setCatalog(value)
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
  }, [revision])
  useEffect(() => {
    if (!chosen || working) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setChosen(undefined)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [chosen, working])
  const compatible = (project: LocalCreation, artifact?: CreationArtifact) =>
    state.instances.filter(
      (instance) =>
        artifact?.kind !== 'mods' ||
        ((!project.minecraft || project.minecraft === instance.minecraft) &&
          (!project.loader || project.loader === instance.loader))
    )
  const select = (project: LocalCreation) => {
    const artifact = project.artifacts.find((a) => a.kind !== 'other') ?? project.artifacts[0]
    setChosen(project)
    setArtifactId(artifact?.id ?? '')
    setInstallError('')
    const targets = compatible(project, artifact)
    setTarget(targets.find((i) => i.id === state.selectedInstance)?.id ?? targets[0]?.id ?? '')
  }
  const artifact = chosen?.artifacts.find((a) => a.id === artifactId)
  const targets = chosen ? compatible(chosen, artifact) : []
  const projects =
    catalog?.projects.filter(
      (project) =>
        (filter === 'all' || project.status === filter) &&
        [project.name, project.studio, project.path, kinds[project.kind]]
          .join(' ')
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase())
    ) ?? []
  return (
    <>
      <header className="page-toolbar">
        <div>
          <h1>创作库</h1>
          <p className="muted">从本机 ModMind 发现作品，将成品带进游戏。</p>
        </div>
        <button
          className="button"
          disabled={loading}
          aria-busy={loading}
          onClick={() => setRevision((n) => n + 1)}
        >
          <RefreshCw size={16} className={loading ? 'spin' : ''} />
          刷新作品
        </button>
      </header>
      <div className="filters">
        <div className="segmented">
          {[
            ['all', '全部'],
            ['ready', '已有成品'],
            ['draft', '待完成']
          ].map(([id, title]) => (
            <button key={id} className={filter === id ? 'selected' : ''} onClick={() => setFilter(id)}>
              {title}
            </button>
          ))}
        </div>
        <div className="search">
          <Search size={16} />
          <input
            aria-label="搜索本机作品"
            placeholder="搜索作品或工作室"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      {error && (
        <div className="notice error" role="alert">
          <AlertCircle size={18} />
          <span>{error}</span>
          <button className="button small" onClick={() => setRevision((n) => n + 1)}>
            重试
          </button>
        </div>
      )}
      {loading && !catalog && (
        <div className="loading">
          <Loader2 size={22} className="spin" />
          正在识别本机作品
        </div>
      )}
      {catalog && (
        <>
          {!projects.length ? (
            <div className="empty">
              <FolderHeart size={42} strokeWidth={1} />
              <h2>{query || filter !== 'all' ? '没有匹配的作品' : '还没有发现本机作品'}</h2>
              <p>读取 ModMind 的最近项目和项目目录，构建或导出后点“刷新作品”。</p>
            </div>
          ) : (
            <div className="creation-list">
              {projects.map((project) => (
                <article className="creation-card" key={project.id}>
                  <div className={'creation-symbol ' + project.status}>
                    <FolderHeart size={27} strokeWidth={1.6} />
                  </div>
                  <div className="creation-info">
                    <div className="creation-title">
                      <h2>{project.name}</h2>
                      <span className={'creation-status ' + project.status}>
                        {project.status === 'ready' ? <CheckCircle2 size={13} /> : <Clock3 size={13} />}
                        {project.status === 'ready'
                          ? '已有成品'
                          : project.kind === 'modpack'
                            ? '待导出'
                            : '待构建'}
                      </span>
                    </div>
                    <p>
                      {kinds[project.kind] ?? project.kind}
                      {project.studio ? ` · ${project.studio}` : ''}
                      {project.minecraft ? ` · ${project.minecraft}` : ''}
                      {project.loader ? ` · ${project.loader}` : ''}
                    </p>
                    <span className="creation-path" title={project.path}>
                      {project.path}
                    </span>
                    {project.artifacts.length > 0 && (
                      <small>
                        {project.artifacts[0].name} · {size(project.artifacts[0].size)}
                        {project.artifacts.length > 1 ? ` · 共 ${project.artifacts.length} 个成品` : ''}
                      </small>
                    )}
                    {project.note && <small className="mod-warning">{project.note}</small>}
                  </div>
                  <div className="creation-actions">
                    <button
                      className="icon-button"
                      title={'打开作品目录 ' + project.name}
                      aria-label={'打开作品目录 ' + project.name}
                      onClick={() => void run('creation.reveal', { id: project.id }).catch(() => {})}
                    >
                      <FolderOpen size={18} />
                    </button>
                    {project.artifacts.some((a) => a.kind !== 'other') && (
                      <button className="button small" onClick={() => select(project)}>
                        <Download size={15} />
                        {project.kind === 'modpack' ? '安装整合包' : '添加到游戏'}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          {catalog && (
            <p className="creation-footnote">
              绿色表示检测到可读取的成品，黄色表示等待构建或导出。安装时会复制到独立游戏实例。
            </p>
          )}
        </>
      )}
      {chosen && (
        <div
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !working) setChosen(undefined)
          }}
        >
          <section className="modal" role="dialog" aria-modal="true" aria-label={'安装作品 ' + chosen.name}>
            <header>
              <h2>{chosen.name}</h2>
              <button
                className="icon-button"
                aria-label="关闭对话框"
                disabled={working}
                onClick={() => setChosen(undefined)}
              >
                <X size={18} />
              </button>
            </header>
            <div className="form-stack">
              <label>
                选择成品
                <Select
                  aria-label="选择成品"
                  value={artifactId}
                  onValueChange={(value) => {
                    setArtifactId(value)
                    const next = compatible(
                      chosen,
                      chosen.artifacts.find((a) => a.id === value)
                    )
                    if (!next.some((i) => i.id === target)) setTarget(next[0]?.id ?? '')
                  }}
                >
                  {chosen.artifacts
                    .filter((a) => a.kind !== 'other')
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {size(a.size)}
                      </option>
                    ))}
                </Select>
              </label>
              {artifact?.kind === 'modpack' ? (
                <div className="notice">将创建独立实例，并下载游戏、加载器和整合包内容。</div>
              ) : (
                <label>
                  添加到实例
                  <Select aria-label="添加到实例" value={target} onValueChange={(value) => setTarget(value)}>
                    <option value="" disabled>
                      请选择兼容的游戏实例
                    </option>
                    {targets.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} · {i.minecraft} · {i.loader}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              {artifact?.kind !== 'modpack' && !targets.length && (
                <div className="notice">
                  请先在“下载游戏”安装 {chosen.minecraft ?? '对应版本'} {chosen.loader ?? ''} 实例。
                </div>
              )}
              {installError && (
                <div className="notice error" role="alert">
                  {installError}
                </div>
              )}
            </div>
            <div className="modal-actions">
              <button className="button" disabled={working} onClick={() => setChosen(undefined)}>
                取消
              </button>
              <button
                className="button primary"
                disabled={
                  working ||
                  !artifact ||
                  artifact.kind === 'other' ||
                  (artifact.kind !== 'modpack' && !target)
                }
                onClick={() => {
                  setWorking(true)
                  setInstallError('')
                  void run(
                    'creation.install',
                    {
                      id: chosen.id,
                      artifact: artifactId,
                      target: artifact?.kind === 'modpack' ? undefined : target
                    },
                    '作品安装已提交'
                  )
                    .then((result) => {
                      setChosen(undefined)
                      done(result.instance.id, Boolean(result.task))
                    })
                    .catch((e) => setInstallError(e.message))
                    .finally(() => setWorking(false))
                }}
              >
                {working ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
                {artifact?.kind === 'modpack' ? '下载并安装' : '添加到游戏'}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}
