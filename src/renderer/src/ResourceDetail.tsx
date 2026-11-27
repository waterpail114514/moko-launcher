import { Select } from './Select'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  Download,
  ExternalLink,
  GitBranch,
  Loader2,
  Package,
  Check,
  AlertCircle
} from 'lucide-react'
import type {
  Catalog,
  ResourceHit,
  ResourceVersion,
  ResourcePlan,
  NewResourcePlan,
  ResourcePlanNode,
  Snapshot
} from '../../shared/types'
import './resource-detail.css'
import { Markdown } from './Markdown'
import { NEW_INSTANCE, newestGames } from '../../shared/installationRuntime'

const api = <T,>(command: string, input?: Record<string, unknown>) => window.moko.invoke<T>(command, input)
const names: Record<string, string> = {
  vanilla: '原版',
  fabric: 'Fabric',
  forge: 'Forge',
  neoforge: 'NeoForge',
  quilt: 'Quilt'
}
const channels = { release: '正式版', beta: '测试版', alpha: '预览版' }
const statusNames = { installed: '已安装', download: '待安装', update: '将更新', disabled: '已禁用' }
const fileOf = (v: ResourceVersion) => v.files.find((f) => f.primary) ?? v.files[0]
const bytes = (n: number) =>
  n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`
const titleOf = (hit: ResourceHit) => hit.localizedTitle ?? hit.title
type Run = (command: string, input?: Record<string, unknown>, success?: string) => Promise<any>
type Frame = { hit: ResourceHit; game: string; loader: string; version?: string; tab?: 'about' | 'versions' }

function useResourceQuery<T>(key: string, load: () => Promise<T>, enabled = true) {
  const [result, setResult] = useState<{ key: string; data?: T; error?: string; loading: boolean }>({
    key: '',
    loading: true
  })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let active = true
    setResult({ key, loading: true })
    void load().then(
      (data) => active && setResult({ key, data, loading: false }),
      (error) => active && setResult({ key, error: error.message, loading: false })
    )
    return () => {
      active = false
    }
  }, [key, revision, enabled])
  return {
    ...(result.key === key ? result : { loading: true, data: undefined, error: undefined }),
    reload: () => setRevision((n) => n + 1)
  }
}
function Loading({ label = '正在读取版本…' }: { label?: string }) {
  return (
    <div className="resource-loading" role="status">
      <Loader2 size={20} className="spin" />
      {label}
    </div>
  )
}
function Failure({ error, retry }: { error: string; retry: () => void }) {
  return (
    <div className="notice error" role="alert">
      <AlertCircle size={17} />
      <span>{error}</span>
      <button className="button small" onClick={retry}>
        重试
      </button>
    </div>
  )
}
function ResourceIcon({ hit }: { hit: ResourceHit }) {
  return hit.icon_url ? (
    <img src={hit.icon_url} alt="" />
  ) : (
    <span className="resource-detail-icon">
      <Package size={28} />
    </span>
  )
}

export function ResourceDetail({
  hit,
  game,
  loader,
  target,
  state,
  run,
  done,
  close
}: {
  hit: ResourceHit
  game: string
  loader: string
  target: string
  state: Snapshot
  run: Run
  done: (id: string) => void
  close: () => void
}) {
  const [stack, setStack] = useState<Frame[]>([{ hit, game, loader }])
  const [detailTarget, setDetailTarget] = useState(target || NEW_INSTANCE)
  const root = useRef<HTMLDivElement>(null)
  const goBack = () => (stack.length > 1 ? setStack((items) => items.slice(0, -1)) : close())
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const host = root.current
    const siblings = host?.parentElement?.parentElement?.children
    const disabled: HTMLElement[] = []
    if (siblings)
      for (const sibling of siblings) {
        if (sibling !== host?.parentElement && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true
          disabled.push(sibling)
        }
      }
    return () => {
      disabled.forEach((node) => {
        node.inert = false
      })
      const source = document.querySelector<HTMLElement>(
        `.resource-row[data-resource-id="${CSS.escape(hit.project_id)}"]`
      )
      const destination = source ?? (previous?.isConnected ? previous : null)
      destination?.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        goBack()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [stack.length])
  return (
    <div className="resource-detail-layer" ref={root}>
      {stack.map((frame, index) => (
        <ResourcePage
          key={`${index}:${frame.hit.project_id}`}
          frame={frame}
          active={index === stack.length - 1}
          depth={index}
          previous={stack[index - 1]?.hit}
          back={goBack}
          close={close}
          target={detailTarget}
          setTarget={setDetailTarget}
          state={state}
          run={run}
          done={done}
          open={(next) => setStack((items) => [...items, next])}
        />
      ))}
    </div>
  )
}

function ResourcePage({
  frame,
  active,
  depth,
  previous,
  back,
  close,
  target,
  setTarget,
  state,
  run,
  done,
  open
}: {
  frame: Frame
  active: boolean
  depth: number
  previous?: ResourceHit
  back: () => void
  close: () => void
  target: string
  setTarget: (id: string) => void
  state: Snapshot
  run: Run
  done: (id: string) => void
  open: (frame: Frame) => void
}) {
  const { hit } = frame
  const [game, setGame] = useState(frame.game)
  const [loader, setLoader] = useState(frame.loader)
  const [selection, setSelection] = useState(frame.version ?? '')
  const [busy, setBusy] = useState(false)
  const [installError, setInstallError] = useState('')
  const [tab, setTab] = useState<'about' | 'versions'>(frame.tab ?? 'about')
  const id = useId()
  const projectUrl = `https://modrinth.com/project/${encodeURIComponent(hit.slug || hit.project_id)}`
  const backButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (active) backButton.current?.focus({ preventScroll: true })
  }, [active])
  const versions = useResourceQuery<Catalog<ResourceVersion[]>>(hit.project_id, () =>
    api('resources.versions', { project: hit.project_id })
  )
  const project = useResourceQuery<Catalog<ResourceHit>>(
    hit.project_id,
    () => api('resources.project', { project: hit.project_id }),
    active
  )
  const all = versions.data?.data ?? []
  const instance = state.instances.find((item) => item.id === target)
  const creating = target === NEW_INSTANCE
  const isPack = hit.project_type === 'modpack'
  const hasLoader = ['mod', 'modpack'].includes(hit.project_type)
  const gameVersions = [...new Set(all.flatMap((v) => v.game_versions))].sort((a, b) =>
    b.localeCompare(a, undefined, { numeric: true })
  )
  const availableLoaders = [
    ...new Set(all.filter((v) => !game || v.game_versions.includes(game)).flatMap((v) => v.loaders))
  ].filter((id) => names[id] && id !== 'vanilla')
  const filtered = all.filter(
    (v) => (!game || v.game_versions.includes(game)) && (!hasLoader || !loader || v.loaders.includes(loader))
  )
  const selected =
    filtered.find((v) => v.id === selection) ??
    filtered.find((v) => v.version_type === 'release') ??
    filtered[0]
  const runtimeGame = game || newestGames(selected?.game_versions ?? [])[0] || ''
  const runtimeLoader = hasLoader
    ? loader || selected?.loaders.find((id) => names[id]) || 'vanilla'
    : instance?.loader || 'vanilla'
  const planKey = JSON.stringify([
    selected?.id,
    target,
    game,
    loader,
    runtimeGame,
    runtimeLoader,
    instance?.installedFiles
  ])
  const plan = useResourceQuery<ResourcePlan | NewResourcePlan>(
    planKey,
    () =>
      api(creating ? 'resources.newPlan' : 'resources.plan', {
        project: hit.project_id,
        version: selected?.id,
        id: creating ? undefined : target || undefined,
        game: creating ? game || undefined : runtimeGame,
        loader: creating ? loader || undefined : runtimeLoader
      }),
    Boolean(selected && !isPack && active)
  )
  const rootNode = plan.data?.nodes.find((node) => node.project.project_id === hit.project_id)
  const compatible = Boolean(
    instance &&
      selected?.game_versions.includes(instance.minecraft) &&
      (hit.project_type !== 'mod' ||
        (instance.loader !== 'vanilla' && selected.loaders.includes(instance.loader)))
  )
  const running =
    state.jobs.some((job) => job.instanceId === target && ['running', 'queued'].includes(job.status)) ||
    Boolean(state.running[target])
  const canInstall = Boolean(
    selected &&
      !versions.loading &&
      !versions.error &&
      (isPack ||
        ((creating || compatible) &&
          !running &&
          !plan.loading &&
          !plan.error &&
          plan.data &&
          !plan.data.issues.length &&
          plan.data.downloadCount > 0))
  )
  const dependencyIds = new Set(
    plan.data?.nodes.flatMap((node) =>
      node.dependencies.flatMap((dep, index) =>
        dep.type === 'required'
          ? [dep.project?.project_id ?? dep.node ?? dep.versionId ?? `${node.project.project_id}:${index}`]
          : []
      )
    )
  )
  dependencyIds.delete(plan.data?.root ?? '')
  const dependencyCount = dependencyIds.size
  const changeGame = (value: string) => {
    setGame(value)
    setSelection('')
    setInstallError('')
  }
  const changeLoader = (value: string) => {
    setLoader(value)
    setSelection('')
    setInstallError('')
  }
  const openDependency = (project: ResourceHit, version?: string) =>
    open({
      hit: project,
      game: plan.data && 'runtime' in plan.data ? plan.data.runtime.minecraft : runtimeGame,
      loader: plan.data && 'runtime' in plan.data ? plan.data.runtime.loader : runtimeLoader,
      version,
      tab: 'versions'
    })
  const install = async () => {
    if (!selected || !canInstall || busy) return
    setBusy(true)
    setInstallError('')
    try {
      const result = await run(
        isPack ? 'pack.remote' : 'resources.install',
        isPack
          ? { project: hit.project_id, version: selected.id, name: hit.title }
          : {
              ...(creating
                ? { newInstance: true, game: game || undefined, loader: loader || undefined }
                : { id: target }),
              project: hit.project_id,
              version: selected.id,
              kind:
                hit.project_type === 'mod'
                  ? 'mods'
                  : hit.project_type === 'shader'
                    ? 'shaderpacks'
                    : 'resourcepacks'
            },
        '安装任务已创建'
      )
      close()
      if (result?.instance) done(result.instance.id)
    } catch (error) {
      setInstallError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="resource-detail-page" hidden={!active} aria-label={`${titleOf(hit)}详情`}>
      <header className="resource-detail-nav">
        <button ref={backButton} className="button small" onClick={back}>
          <ArrowLeft size={16} />
          {depth ? '返回上级资源' : '返回资源列表'}
        </button>
        <span className="resource-breadcrumb">
          {previous ? titleOf(previous) : '资源中心'}
          <ChevronRight size={13} />
          {titleOf(hit)}
        </span>
        <button
          className="button small"
          onClick={() =>
            void run('url.open', {
              url: `https://modrinth.com/project/${encodeURIComponent(hit.slug || hit.project_id)}`
            }).catch(() => {})
          }
        >
          <ExternalLink size={14} />
          作品主页
        </button>
      </header>
      <div className="resource-detail-hero">
        <ResourceIcon hit={hit} />
        <div>
          <span className="resource-detail-eyebrow">
            MODRINTH /{' '}
            {{ mod: '模组', modpack: '整合包', resourcepack: '资源包', shader: '光影' }[hit.project_type]}
          </span>
          <h1>
            {titleOf(hit)}
            {hit.localizedTitle && <small>{hit.title}</small>}
          </h1>
          <p>{hit.localizedDescription ?? hit.description}</p>
          {hit.localizedDescription && <p className="resource-original-description">{hit.description}</p>}
          <span className="muted">
            {[
              hit.author,
              `${Intl.NumberFormat('zh-CN', { notation: 'compact' }).format(hit.downloads)} 次下载`
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
      </div>
      <div className="resource-detail-tabs" role="tablist" aria-label="资源内容">
        {(['about', 'versions'] as const).map((value) => (
          <button
            type="button"
            key={value}
            id={`${id}-${value}-tab`}
            role="tab"
            aria-selected={tab === value}
            aria-controls={`${id}-${value}`}
            onClick={() => setTab(value)}
          >
            {value === 'about' ? '资源介绍' : '版本与前置'}
          </button>
        ))}
      </div>
      <section
        className="resource-about-panel"
        id={`${id}-about`}
        role="tabpanel"
        aria-labelledby={`${id}-about-tab`}
        hidden={tab !== 'about'}
        tabIndex={0}
      >
        {project.loading ? (
          <Loading label="正在读取资源介绍…" />
        ) : project.error ? (
          <Failure error={project.error} retry={project.reload} />
        ) : (
          <>
            {project.data?.stale && (
              <div className="notice">
                正在显示缓存介绍。<button onClick={project.reload}>重新加载</button>
              </div>
            )}
            <Markdown baseUrl={projectUrl}>
              {project.data?.data.body?.trim() ||
                project.data?.data.description ||
                hit.description ||
                '作者还没有填写资源介绍。'}
            </Markdown>
          </>
        )}
      </section>
      <div
        className="resource-versions-view"
        id={`${id}-versions`}
        role="tabpanel"
        aria-labelledby={`${id}-versions-tab`}
        hidden={tab !== 'versions'}
      >
        <div className="resource-detail-filters">
          <label>
            Minecraft
            <Select aria-label="详情游戏版本" value={game} onValueChange={(value) => changeGame(value)}>
              <option value="">全部版本</option>
              {game && !gameVersions.includes(game) && <option value={game}>{game}</option>}
              {gameVersions.map((id) => (
                <option value={id} key={id}>
                  {id}
                </option>
              ))}
            </Select>
          </label>
          {hasLoader && (
            <label>
              加载器
              <Select aria-label="详情加载器" value={loader} onValueChange={(value) => changeLoader(value)}>
                <option value="">全部加载器</option>
                {loader && !availableLoaders.includes(loader) && (
                  <option value={loader}>{names[loader] ?? loader}</option>
                )}
                {availableLoaders.map((id) => (
                  <option value={id} key={id}>
                    {names[id]}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <span>{filtered.length} 个发布版本</span>
          {instance && (
            <button
              className="resource-text-button"
              onClick={() => {
                changeGame(instance.minecraft)
                changeLoader(instance.loader === 'vanilla' ? '' : instance.loader)
              }}
            >
              匹配目标实例
            </button>
          )}
        </div>
        {versions.data?.stale && (
          <div className="notice">
            正在显示缓存版本。联网后可重试获取最新信息。<button onClick={versions.reload}>重新加载</button>
          </div>
        )}
        <div className="resource-detail-body">
          <section className="resource-release-panel" aria-label="发布版本">
            <div className="resource-section-heading">
              <h2>选择版本</h2>
              <span>正式版优先</span>
            </div>
            <div className="resource-release-list" tabIndex={0}>
              {versions.loading ? (
                <Loading />
              ) : versions.error ? (
                <Failure error={versions.error} retry={versions.reload} />
              ) : !filtered.length ? (
                <div className="resource-detail-empty">
                  <Package size={27} />
                  <strong>这个组合还没有发布版本</strong>
                  <span>换一个 Minecraft 版本或加载器试试。</span>
                  <button
                    className="button small"
                    onClick={() => {
                      changeGame('')
                      changeLoader('')
                    }}
                  >
                    查看全部版本
                  </button>
                </div>
              ) : (
                filtered.map((version, index) => (
                  <button
                    key={version.id}
                    className={`resource-release ${selected?.id === version.id ? 'selected' : ''}`}
                    aria-pressed={selected?.id === version.id}
                    onClick={() => {
                      setSelection(version.id)
                      setInstallError('')
                    }}
                  >
                    <div>
                      <strong>{version.version_number}</strong>
                      <span className={`resource-channel ${version.version_type ?? 'release'}`}>
                        {channels[version.version_type ?? 'release']}
                      </span>
                    </div>
                    <span>{version.name}</span>
                    <div className="resource-release-meta">
                      <span>
                        {version.game_versions.slice(0, 3).join(' / ')}
                        {version.game_versions.length > 3 ? ' 等' : ''}
                      </span>
                      <span>{version.loaders.map((id) => names[id] ?? id).join(' · ')}</span>
                    </div>
                    <div className="resource-release-meta">
                      <span>
                        {version.date_published
                          ? new Date(version.date_published).toLocaleDateString('zh-CN')
                          : ''}
                        {index === 0 ? ' · 最新发布' : ''}
                      </span>
                      <span>{fileOf(version) ? bytes(fileOf(version).size) : ''}</span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </section>
          <section className="resource-dependency-panel" aria-label="版本与前置详情">
            <div className="resource-section-heading">
              <h2>
                <GitBranch size={17} />
                版本与前置
              </h2>
              <span>随所选版本更新</span>
            </div>
            <div className="resource-dependency-scroll" tabIndex={0}>
              {versions.loading ? (
                <Loading />
              ) : !selected ? (
                <div className="resource-detail-empty">选择发布版本后查看它需要的前置。</div>
              ) : (
                <>
                  <div className="resource-selected-summary">
                    <div>
                      <strong>{selected.version_number}</strong>
                      <span>{selected.loaders.map((id) => names[id] ?? id).join(' · ')}</span>
                    </div>
                    <p>Minecraft {selected.game_versions.join(' / ')}</p>
                    <small>{fileOf(selected)?.filename}</small>
                  </div>
                  {selected.changelog?.trim() && (
                    <details className="resource-changelog" key={selected.id}>
                      <summary>版本更新说明</summary>
                      <Markdown baseUrl={projectUrl}>{selected.changelog}</Markdown>
                    </details>
                  )}
                  {isPack ? (
                    <div className="resource-pack-note">
                      <Package size={26} />
                      <strong>整合包会创建独立游戏</strong>
                      <p>模组与前置按作者的整合包清单安装，同时准备对应的 Minecraft 和加载器。</p>
                    </div>
                  ) : plan.loading ? (
                    <Loading label="正在整理前置依赖树…" />
                  ) : plan.error ? (
                    <Failure error={plan.error} retry={plan.reload} />
                  ) : (
                    plan.data && (
                      <>
                        {plan.data.stale && (
                          <div className="notice">前置信息来自缓存，安装时会重新检查。</div>
                        )}
                        {plan.data.issues.map((issue) => (
                          <div className="notice error" role="alert" key={issue}>
                            {issue}
                          </div>
                        ))}
                        <div className="resource-tree-heading">
                          <strong>
                            必需前置 <span>{dependencyCount}</span>
                          </strong>
                          <small>安装时自动配齐</small>
                        </div>
                        {rootNode && (
                          <DependencyTree
                            node={rootNode}
                            plan={plan.data}
                            path={[rootNode.project.project_id]}
                            open={openDependency}
                          />
                        )}
                        {!rootNode?.dependencies.some((dep) => dep.type === 'required') && (
                          <div className="resource-no-dependencies">
                            <Check size={17} />
                            该版本没有声明额外必需前置
                          </div>
                        )}
                        <p className="resource-dependency-help">
                          按此发布版本的作者声明整理，重复前置只安装一次。
                        </p>
                      </>
                    )
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      </div>
      <footer className="resource-install-bar">
        <div className="resource-install-target">
          {isPack ? (
            <strong>安装为独立游戏</strong>
          ) : (
            <label>
              安装到
              <Select
                aria-label="详情目标实例"
                value={target}
                onValueChange={(value) => {
                  setTarget(value)
                  setInstallError('')
                }}
              >
                {state.instances.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.minecraft} · {names[item.loader]}
                  </option>
                ))}
                <option value={NEW_INSTANCE}>新建 · 自动匹配版本与环境</option>
              </Select>
            </label>
          )}
          <span>
            {installError ||
              (!isPack && creating
                ? plan.error ||
                  (plan.loading
                    ? '正在匹配游戏版本、环境与必需前置…'
                    : plan.data && 'runtime' in plan.data
                      ? `新建 ${plan.data.runtime.minecraft} · ${names[plan.data.runtime.loader]}${hit.project_type === 'shader' ? ' + Iris' : ''} · ${plan.data.downloadCount} 个资源文件`
                      : '选择发布版本后自动匹配游戏环境。')
                : !isPack && !instance
                  ? '先选择游戏实例，即可安装整棵必需前置树。'
                  : !isPack && !compatible
                    ? '所选版本与目标实例不匹配，可点击「匹配目标实例」。'
                    : !isPack && running
                      ? '游戏正在运行或安装，结束后即可修改内容。'
                      : !isPack && plan.data?.downloadCount === 0
                        ? '这个版本和全部必需前置均已安装。'
                        : isPack
                          ? '下载整合包、游戏和所需资源'
                          : plan.data
                            ? `含 ${dependencyCount} 个必需前置 · 下载 ${plan.data.downloadCount} 个文件 · ${bytes(plan.data.totalSize)}`
                            : '正在检查前置与本地文件…')}
          </span>
        </div>
        <button className="button primary" disabled={!canInstall || busy} onClick={() => void install()}>
          {busy ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
          {isPack
            ? '下载并安装整合包'
            : creating
              ? '新建并安装'
              : dependencyCount
                ? '安装并配齐前置'
                : '下载并安装'}
        </button>
      </footer>
    </section>
  )
}

function DependencyTree({
  node,
  plan,
  path,
  open
}: {
  node: ResourcePlanNode
  plan: ResourcePlan
  path: string[]
  open: (project: ResourceHit, version?: string) => void
}) {
  const shown = new Set(path)
  const render = (current: ResourcePlanNode, trail: string[]): React.ReactNode => (
    <>
      <ul className="resource-dependency-tree">
        {current.dependencies
          .filter((dep) => dep.type === 'required')
          .map((dep, index) => {
            const child = plan.nodes.find((entry) => entry.project.project_id === dep.node)
            const repeated = Boolean(dep.node && shown.has(dep.node))
            if (dep.node) shown.add(dep.node)
            return (
              <li key={`${dep.node ?? index}:${index}`}>
                <button
                  className="resource-dependency-row"
                  disabled={!dep.project}
                  onClick={() => dep.project && open(dep.project, child?.version.id ?? dep.versionId)}
                >
                  {dep.project && <ResourceIcon hit={dep.project} />}
                  <span>
                    <strong>{dep.project ? titleOf(dep.project) : '未识别的前置'}</strong>
                    <small>{dep.issue || child?.version.version_number || '查看前置版本'}</small>
                  </span>
                  <span className={`resource-dependency-status ${child?.status ?? ''}`}>
                    {child ? statusNames[child.status] : '待处理'}
                  </span>
                  <ChevronRight size={14} />
                </button>
                {child &&
                  !repeated &&
                  trail.length < 5 &&
                  render(child, [...trail, child.project.project_id])}
                {child && !repeated && trail.length >= 5 && (
                  <small className="resource-shared-note">点开此资源可继续查看更深的前置。</small>
                )}
                {repeated && <small className="resource-shared-note">已在依赖树中，只安装一次</small>}
              </li>
            )
          })}
      </ul>
      {current.dependencies.some((dep) => dep.type !== 'required') && (
        <div className="resource-related-dependencies">
          {current.dependencies
            .filter((dep) => dep.type !== 'required')
            .map((dep, index) => (
              <button
                key={index}
                className="resource-related-row"
                disabled={!dep.project}
                onClick={() => dep.project && open(dep.project, dep.versionId)}
              >
                <span className={`resource-relation ${dep.type}`}>
                  {{ optional: '可选', incompatible: '不兼容', embedded: '已内含' }[dep.type] ?? dep.type}
                </span>
                <span>{dep.project ? titleOf(dep.project) : (dep.issue ?? '未识别的资源')}</span>
                <ChevronRight size={13} />
              </button>
            ))}
          {current.dependencies.some((dep) => dep.type === 'optional') && (
            <small>可选前置可点开单独安装。</small>
          )}
        </div>
      )}
    </>
  )
  return render(node, path)
}
