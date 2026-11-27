import { useMemo, useState } from 'react'
import {
  Search,
  Plus,
  Compass,
  FolderOpen,
  RefreshCw,
  Package,
  Trash2,
  X,
  AlertCircle,
  Loader2,
  ExternalLink
} from 'lucide-react'
import type { ContentFile, ContentKind, MokoBridge } from '../../shared/types'

type Run = (command: string, input?: Record<string, unknown>, success?: string) => Promise<any>
type Props = {
  id: string
  kind: ContentKind
  files?: ContentFile[]
  error: string
  loading: boolean
  disabled: boolean
  run: Run
  refresh: () => void
  download: () => void
  checkUpdates: () => void
  confirm: (title: string, body: string, action: () => Promise<any>) => void
}
const label: Record<ContentKind, string> = { mods: '模组', resourcepacks: '资源包', shaderpacks: '光影' }
const size = (n: number) =>
  n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB'

export function ContentPanel({
  id,
  kind,
  files = [],
  error,
  loading,
  disabled,
  run,
  refresh,
  download,
  checkUpdates,
  confirm
}: Props) {
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState('all'),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [detail, setDetail] = useState<ContentFile>(),
    [working, setWorking] = useState(false)
  const visible = useMemo(
    () =>
      files.filter(
        (file) =>
          (filter === 'all' || (filter === 'enabled' ? file.enabled : !file.enabled)) &&
          [
            file.name,
            file.title,
            file.originalTitle,
            file.version,
            file.description,
            file.authors,
            ...(file.modIds ?? [])
          ]
            .join(' ')
            .toLocaleLowerCase()
            .includes(query.toLocaleLowerCase())
      ),
    [files, query, filter]
  )
  const selectedNames = files.filter((file) => selected.has(file.name)).map((file) => file.name)
  const allSelected = visible.length > 0 && visible.every((file) => selected.has(file.name)),
    locked = disabled || working
  const duplicateIds = new Set<string>(),
    seenIds = new Set<string>()
  for (const file of files.filter((file) => file.enabled))
    for (const mod of file.modIds ?? []) {
      if (seenIds.has(mod)) duplicateIds.add(mod)
      seenIds.add(mod)
    }
  const mutate: Run = async (command, input, message) => {
    setWorking(true)
    try {
      const result = await run(command, input, message)
      setSelected(new Set())
      refresh()
      return result
    } finally {
      setWorking(false)
    }
  }
  const importFiles = async () => {
    const files = await (window.moko as MokoBridge).invoke<string[]>('dialog.content', { kind })
    if (files.length) await mutate('content.import', { id, kind, files }, '文件已导入')
  }
  const batch = (action: 'enable' | 'disable' | 'remove') => {
    const apply = () =>
      mutate(
        'content.batch',
        { id, kind, names: selectedNames, action },
        `已处理 ${selectedNames.length} 个文件`
      )
    if (action === 'remove')
      confirm('移除选中文件', `${selectedNames.length} 个文件会移到本地回收目录。`, apply)
    else void apply().catch(() => {})
  }
  return (
    <div className="panel-content content-manager">
      <div className="sub-toolbar content-actions">
        <div className="content-summary">
          <strong>
            {files.length} 个{label[kind]}
          </strong>
          <span className="muted">
            已启用 {files.filter((f) => f.enabled).length} · 已禁用 {files.filter((f) => !f.enabled).length}
          </span>
        </div>
        <div className="actions">
          <button
            className="button small"
            onClick={() => void run('folder.open', { id, kind }).catch(() => {})}
          >
            <FolderOpen size={15} />
            打开目录
          </button>
          <button className="button small" disabled={locked} onClick={checkUpdates}>
            <RefreshCw size={15} />
            检查更新
          </button>
          <button
            className="button small"
            disabled={locked}
            onClick={() => void importFiles().catch(() => {})}
          >
            <Plus size={15} />
            导入文件
          </button>
          <button className="button small primary" onClick={download}>
            <Compass size={15} />
            下载{label[kind]}
          </button>
        </div>
      </div>
      <div className="filters content-filters">
        <div className="segmented">
          {[
            ['all', '全部'],
            ['enabled', '已启用'],
            ['disabled', '已禁用']
          ].map(([key, title]) => (
            <button key={key} className={filter === key ? 'selected' : ''} onClick={() => setFilter(key)}>
              {title}
            </button>
          ))}
        </div>
        <label className="search">
          <Search size={16} />
          <input
            aria-label="搜索已安装内容"
            placeholder="搜索名称、文件、描述或版本"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button
          className="button small"
          disabled={!visible.length || locked}
          onClick={() =>
            setSelected((current) => {
              const next = new Set(current)
              visible.forEach((file) => (allSelected ? next.delete(file.name) : next.add(file.name)))
              return next
            })
          }
        >
          {allSelected ? '取消全选' : '全选结果'}
        </button>
      </div>
      {error ? (
        <div className="notice error" role="alert">
          <AlertCircle size={17} />
          {error}
          <button className="button small" onClick={refresh}>
            重试
          </button>
        </div>
      ) : loading ? (
        <div className="loading">
          <Loader2 size={23} className="spin" />
          正在读取本地内容
        </div>
      ) : files.length === 0 ? (
        <div className="empty">
          <Package size={38} strokeWidth={1} />
          <h2>还没有{label[kind]}</h2>
          <p>下载适合当前实例的内容，或导入已有文件。</p>
          <div className="actions">
            <button className="button primary" onClick={download}>
              <Compass size={16} />
              下载{label[kind]}
            </button>
            <button className="button" disabled={locked} onClick={() => void importFiles().catch(() => {})}>
              <Plus size={16} />
              从文件安装
            </button>
          </div>
        </div>
      ) : !visible.length ? (
        <div className="empty">
          <Search size={32} />
          <h2>没有匹配的内容</h2>
          <p>试试名称、Mod ID 或版本号。</p>
        </div>
      ) : (
        <div
          className="file-list mod-list"
          role="region"
          aria-label={'已安装' + label[kind] + '列表'}
          tabIndex={0}
          key={filter + ':' + query}
        >
          {visible.map((file) => (
            <div
              key={file.name}
              className={[
                'mod-row',
                selected.has(file.name) ? 'is-selected' : '',
                file.enabled ? '' : 'disabled-file'
              ].join(' ')}
            >
              <input
                type="checkbox"
                aria-label={'选择 ' + file.name}
                disabled={locked}
                checked={selected.has(file.name)}
                onChange={() =>
                  setSelected((current) => {
                    const next = new Set(current)
                    next.has(file.name) ? next.delete(file.name) : next.add(file.name)
                    return next
                  })
                }
              />
              <button className="mod-description" onClick={() => setDetail(file)}>
                <span className="mod-icon">
                  {file.icon ? (
                    <img src={file.icon} alt="" loading="lazy" />
                  ) : (
                    <Package size={27} strokeWidth={1.3} />
                  )}
                </span>
                <span className="mod-copy">
                  <span className="mod-title">
                    <strong>{file.title ?? file.name.replace(/\.disabled$/, '')}</strong>
                    {file.originalTitle && <span className="muted">{file.originalTitle}</span>}
                    {file.version && <span className="badge">{file.version}</span>}
                    {!file.enabled && <span className="badge">已禁用</span>}
                    {file.modIds?.some((mod) => duplicateIds.has(mod)) && file.enabled && (
                      <span className="badge mod-warning">重复 ID</span>
                    )}
                    {file.metadataError && <AlertCircle size={14} className="muted" />}
                  </span>
                  {file.description && <span className="mod-excerpt">{file.description}</span>}
                  <span className="mod-filename">
                    {file.title ? file.name.replace(/\.disabled$/, '') + ' · ' : ''}
                    {file.authors ? file.authors + ' · ' : ''}
                    {size(file.size)}
                    {file.managed ? ' · Modrinth' : ''}
                  </span>
                </span>
              </button>
              <button
                className={'toggle ' + (file.enabled ? 'on' : '')}
                role="switch"
                aria-checked={file.enabled}
                aria-label={(file.enabled ? '禁用 ' : '启用 ') + file.name}
                disabled={locked}
                onClick={() => void mutate('content.toggle', { id, kind, name: file.name }).catch(() => {})}
              >
                <span />
              </button>
              <button
                className="icon-button"
                title={'移除 ' + file.name}
                aria-label={'移除 ' + file.name}
                disabled={locked}
                onClick={() =>
                  confirm('移除文件', `${file.name} 会移到本地回收目录。`, () =>
                    mutate('content.remove', { id, kind, name: file.name }, '文件已移除')
                  )
                }
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      {selectedNames.length > 0 && (
        <div className="selection-toolbar">
          <strong>已选择 {selectedNames.length} 个文件</strong>
          <div className="actions">
            <button className="button small" disabled={locked} onClick={() => batch('enable')}>
              启用
            </button>
            <button className="button small" disabled={locked} onClick={() => batch('disable')}>
              禁用
            </button>
            <button className="button small danger" disabled={locked} onClick={() => batch('remove')}>
              移除
            </button>
            <button className="button small" onClick={() => setSelected(new Set())}>
              取消选择
            </button>
          </div>
        </div>
      )}
      {detail && (
        <div
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDetail(undefined)
          }}
        >
          <section className="modal" role="dialog" aria-modal="true" aria-label="内容详情">
            <header>
              <h2>{detail.title ?? detail.name}</h2>
              <button className="icon-button" aria-label="关闭内容详情" onClick={() => setDetail(undefined)}>
                <X size={18} />
              </button>
            </header>
            {detail.description && <p className="wrap">{detail.description}</p>}
            <div className="mod-details">
              <span>文件</span>
              <code>{detail.name}</code>
              {detail.version && (
                <>
                  <span>版本</span>
                  <span>{detail.version}</span>
                </>
              )}
              {detail.authors && (
                <>
                  <span>作者</span>
                  <span>{detail.authors}</span>
                </>
              )}
              {Boolean(detail.modIds?.length) && (
                <>
                  <span>Mod ID</span>
                  <code>{detail.modIds!.join(', ')}</code>
                </>
              )}
              {Boolean(detail.dependencies?.length) && (
                <>
                  <span>声明的依赖</span>
                  <span>{detail.dependencies!.join(', ')}</span>
                </>
              )}
              <span>状态</span>
              <span>{detail.enabled ? '已启用' : '已禁用'}</span>
            </div>
            {detail.metadataError && <div className="notice">{detail.metadataError}</div>}
            <div className="modal-actions">
              {detail.managed && (
                <button
                  className="button"
                  onClick={() =>
                    void run('url.open', {
                      url: `https://modrinth.com/project/${encodeURIComponent(detail.managed!.projectId)}`
                    }).catch(() => {})
                  }
                >
                  <ExternalLink size={15} />
                  查看项目
                </button>
              )}
              <button
                className="button"
                onClick={() => void run('folder.open', { id, kind }).catch(() => {})}
              >
                打开目录
              </button>
              <button className="button primary" onClick={() => setDetail(undefined)}>
                完成
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
