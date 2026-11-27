import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { ArrowLeft, ArrowRight, Download, Loader2, RefreshCw } from 'lucide-react'
import type { ModMindWork, ModMindWorkDetail as WorkDetail } from '../../shared/modmindCommunity'
import type { Run } from './MultiplayerDialogs'
import { WorkCompatibilityTags } from './WorkCompatibilityTags'
import { Markdown } from './Markdown'

export const workBytes = (n: number) =>
  n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB'
export function workStatus(work: ModMindWork) {
  if (Date.parse(work.frozenUntil ?? '') > Date.now()) return '发布冻结中'
  if (work.canDownload) return '可安装'
  if (/off|unlisted|hidden|removed/i.test(work.marketStatus)) return '已下架'
  return '等待认证'
}
const workDate = (value?: string) => {
  const timestamp = Date.parse(value ?? '')
  return Number.isFinite(timestamp)
    ? new Date(timestamp).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
    : ''
}

/** Covers are independent public image requests, without site credentials or a referrer. */
export function WorkCover({ work }: { work: ModMindWork }) {
  const [failed, setFailed] = useState('')
  const hue = ([...work.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 120) + 135
  return (
    <span className="mm-work-cover" style={{ '--work-hue': hue } as CSSProperties}>
      {work.imageUrl && failed !== work.imageUrl ? (
        <img
          src={work.imageUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(work.imageUrl!)}
        />
      ) : (
        <span className="mm-work-placeholder" aria-hidden="true">
          <span className="mm-work-monogram">{Array.from(work.name.trim() || 'M')[0]}</span>
        </span>
      )}
    </span>
  )
}

export function ModMindWorkDetail({
  work,
  run,
  back,
  preparing,
  prepare
}: {
  work: ModMindWork
  run: Run
  back: () => void
  preparing: boolean
  prepare: (work: ModMindWork) => void
}) {
  const [detail, setDetail] = useState<WorkDetail>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [tab, setTab] = useState<'about' | 'versions'>('about')
  const root = useRef<HTMLElement>(null)
  const id = useId()
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const scroll = root.current?.closest('main, .mp-dialog-scroll')
    const top = scroll?.scrollTop ?? 0
    scroll?.scrollTo({ top: 0 })
    root.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    return () => {
      scroll?.scrollTo({ top })
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    let active = true
    setDetail(undefined)
    setError('')
    void run('modmind.works.detail', { workId: work.id }).then(
      (value: WorkDetail) => {
        if (active) setDetail(value)
      },
      (cause: Error) => {
        if (active) setError(cause.message)
      }
    )
    return () => {
      active = false
    }
  }, [work.id, revision])
  const current = detail ?? work
  return (
    <section
      className="mm-work-detail"
      ref={root}
      aria-label={work.name + '详情'}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          back()
        }
      }}
    >
      <nav className="mm-detail-nav">
        <button type="button" className="button small" onClick={back}>
          <ArrowLeft size={16} />
          返回作品
        </button>
        <span>
          ModMind 社区 <ArrowRight size={12} />
          作品详情
        </span>
      </nav>
      <header className="mm-detail-hero">
        <WorkCover work={current} />
        <div className="mm-detail-heading">
          <span className="mm-detail-eyebrow">
            MODMIND · {current.category === 'MOD' ? '模组' : '整合包'}
          </span>
          <h2>{current.name}</h2>
          <WorkCompatibilityTags value={current.compatibility} />
          <p>{current.summary || '来自 ModMind 社区的创作作品'}</p>
          <div className="mm-detail-meta">
            {current.authorName && <span className="mm-detail-author">{current.authorName}</span>}
            {current.downloadCount !== undefined && (
              <span>
                <Download size={13} />
                {current.downloadCount.toLocaleString('zh-CN')} 次下载
              </span>
            )}
            {current.updatedAt && <span>更新于 {workDate(current.updatedAt)}</span>}
          </div>
        </div>
      </header>
      <div className="mm-detail-layout">
        <div className="mm-detail-main">
          <div className="mm-detail-tabs" role="tablist" aria-label="作品内容">
            {(['about', 'versions'] as const).map((value) => (
              <button
                type="button"
                key={value}
                id={id + '-' + value}
                role="tab"
                aria-selected={tab === value}
                aria-controls={id + '-panel'}
                onClick={() => setTab(value)}
                className={tab === value ? 'active' : ''}
              >
                {value === 'about' ? '作品介绍' : '版本记录'}
                {value === 'versions' && detail && <span>{detail.versions.length}</span>}
              </button>
            ))}
          </div>
          <div
            className="mm-detail-content"
            id={id + '-panel'}
            role="tabpanel"
            aria-labelledby={id + '-' + tab}
          >
            {error ? (
              <div className="notice error" role="alert">
                <span>{error}</span>
                <button type="button" className="button small" onClick={() => setRevision((n) => n + 1)}>
                  <RefreshCw size={14} />
                  重试详情
                </button>
              </div>
            ) : !detail ? (
              <div className="mm-detail-loading" role="status">
                <Loader2 size={20} className="spin" />
                正在读取作品详情…
              </div>
            ) : tab === 'about' ? (
              <Markdown className="mm-work-description" baseUrl="https://ether-studio.top/">
                {detail.description || detail.summary || '作者还没有填写作品介绍。'}
              </Markdown>
            ) : (
              <div className="mm-version-list">
                {detail.versions.length ? (
                  detail.versions.map((version) => (
                    <article className="mm-version-card" key={version.id}>
                      <header>
                        <strong>{version.version || '未命名版本'}</strong>
                        {version.id === detail.latestVersion?.id && (
                          <span className="mm-version-current">当前版本</span>
                        )}
                        <time dateTime={version.createdAt}>{workDate(version.createdAt)}</time>
                      </header>
                      <small>
                        {version.fileName} · {workBytes(Number(version.sizeBytes))}
                      </small>
                      <Markdown className="mm-version-notes" baseUrl="https://ether-studio.top/">
                        {version.releaseNotes || '作者没有填写这个版本的更新说明。'}
                      </Markdown>
                    </article>
                  ))
                ) : (
                  <p className="muted">作者还没有发布版本。</p>
                )}
              </div>
            )}
          </div>
        </div>
        <aside className="mm-detail-install">
          <div className="mm-detail-install-icon">
            <Download size={22} strokeWidth={1.5} />
          </div>
          <h3>{current.latestVersion ? '获取作品' : '等待作品发布'}</h3>
          {current.latestVersion && (
            <>
              <strong className="mm-detail-current-version">{current.latestVersion.version}</strong>
              <small>{workBytes(Number(current.latestVersion.sizeBytes))}</small>
            </>
          )}
          <button
            type="button"
            className="button primary"
            disabled={preparing || !detail?.canDownload || !detail.latestVersion}
            onClick={() => detail && prepare(detail)}
          >
            {preparing ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
            {preparing ? '正在读取成品…' : '选择成品'}
          </button>
          <span className={'mm-work-status' + (current.canDownload ? ' ready' : '')}>
            {workStatus(current)}
          </span>
          <p>
            {current.category === 'MOD'
              ? '选择成品和目标游戏，添加到你的客户端。'
              : '创建独立游戏，保留你现有的客户端。'}
          </p>
        </aside>
      </div>
    </section>
  )
}
