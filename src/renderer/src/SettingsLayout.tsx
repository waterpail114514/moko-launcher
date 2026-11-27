import { Children, isValidElement, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Play,
  Palette,
  Coffee,
  Download,
  Terminal,
  Info,
  Search,
  X,
  ChevronRight,
  type LucideIcon
} from 'lucide-react'
import type { Snapshot } from '../../shared/types'

type CategoryId = 'game' | 'appearance' | 'java' | 'downloads' | 'advanced' | 'about'
const categories: {
  id: CategoryId
  title: string
  description: string
  icon: LucideIcon
  keywords: string
}[] = [
  {
    id: 'game',
    title: '游戏启动',
    description: '默认内存、游戏显卡与启动后的窗口行为',
    icon: Play,
    keywords: '内存 自动 手动 分配 MB GB 启动 最小化 窗口 默认 游戏 显卡 GPU 独显 核显'
  },
  {
    id: 'appearance',
    title: '外观',
    description: '显示模式、配色与自定义背景',
    icon: Palette,
    keywords:
      '外观 浅色 深色 主题 跟随系统 配色 预设 底色 强调色 背景 图片 视频 暂停 模糊 可见度 透明度 手动 调色 显示方式'
  },
  {
    id: 'java',
    title: 'Java 运行环境',
    description: '检测、添加和按需安装游戏运行环境',
    icon: Coffee,
    keywords: 'java 运行 环境 版本 路径 检测 扫描 添加 安装 下载 jdk jre'
  },
  {
    id: 'downloads',
    title: '下载与存储',
    description: '下载源偏好与本机数据位置',
    icon: Download,
    keywords: '下载 存储 官方 镜像 自动 来源 优先级 数据 目录 文件夹 路径'
  },
  {
    id: 'advanced',
    title: '高级',
    description: '工作台连接与本机 MCP 服务',
    icon: Terminal,
    keywords: '高级 工作台 mcp 服务 端口 本机 自动化 连接 配置 令牌 token'
  },
  {
    id: 'about',
    title: '关于茉可',
    description: '启动器版本、更新与开源许可',
    icon: Info,
    keywords: '关于 茉可 moko 启动器 版本 更新 下载 升级 开源 许可 第三方 通知 pcl 署名'
  }
]

export function SettingsCategory({ children }: { id: CategoryId; children: ReactNode }) {
  return <>{children}</>
}

export function SettingsLayout({
  state,
  children,
  onOpenJava
}: {
  state: Snapshot
  children: ReactNode
  onOpenJava: () => void
}) {
  const [active, setActive] = useState<CategoryId>('game')
  const [query, setQuery] = useState('')
  const [hasNavigated, setHasNavigated] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const selection = useRef<HTMLSpanElement>(null)
  const selectedButton = useRef<HTMLButtonElement>(null)
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const searching = terms.length > 0
  const view = searching ? 'search' : active

  useLayoutEffect(() => {
    scroller.current?.scrollTo({ top: 0 })
  }, [view])

  useLayoutEffect(() => {
    const marker = selection.current
    const button = selectedButton.current
    const nav = button?.parentElement
    if (!marker || !button || !nav) return

    const positionSelection = () => {
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = button
      marker.style.width = `${offsetWidth}px`
      marker.style.height = `${offsetHeight}px`
      marker.style.translate = `${offsetLeft}px ${offsetTop}px`
    }
    positionSelection()
    const observer = new ResizeObserver(positionSelection)
    nav.querySelectorAll('button').forEach((item) => observer.observe(item))
    return () => observer.disconnect()
  }, [active])

  const results = categories.filter((category) =>
    terms.every((term) =>
      `${category.title} ${category.description} ${category.keywords}`.toLocaleLowerCase().includes(term)
    )
  )
  const panels = Children.toArray(children).filter(isValidElement<{ id: CategoryId }>)
  const summaries: Record<CategoryId, string> = {
    game:
      state.settings.memoryMode === 'manual'
        ? `默认 ${(state.settings.memory / 1024).toFixed(1)} GB`
        : '自动分配内存',
    appearance: { light: '浅色', dark: '深色', system: '跟随系统' }[state.settings.theme],
    java:
      state.javaStatus === 'idle'
        ? '打开后自动检测'
        : state.javaStatus === 'scanning'
          ? '正在检测'
          : `${state.java.length} 套可用环境`,
    downloads: state.settings.downloadSource === 'official' ? '官方源优先' : '国内镜像优先',
    advanced: state.settings.enableMcp ? 'MCP 已开启' : '工作台与自动化',
    about: `版本 ${state.version}`
  }
  const select = (id: CategoryId) => {
    if (id === 'java') onOpenJava()
    if (active === id && !searching) return
    setHasNavigated(true)
    setActive(id)
    setQuery('')
  }
  return (
    <div className="settings-page">
      <header className="page-toolbar settings-toolbar">
        <div className="settings-title">
          <h1>设置</h1>
          <p>游戏、外观与本机偏好</p>
        </div>
        <label className="search settings-search">
          <Search size={16} aria-hidden="true" />
          <input
            aria-label="搜索设置"
            placeholder="搜索设置"
            value={query}
            onChange={(event) => {
              const value = event.target.value
              if (value.trim()) {
                setHasNavigated(true)
                if (searching) scroller.current?.scrollTo({ top: 0 })
              }
              setQuery(value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('')
              if (event.key === 'Enter' && searching && results.length) select(results[0].id)
            }}
          />
          {query && (
            <button type="button" aria-label="清除设置搜索" onClick={() => setQuery('')}>
              <X size={14} />
            </button>
          )}
        </label>
      </header>
      <div className="settings-workspace">
        <nav className="settings-navigation" aria-label="设置分类" data-searching={searching || undefined}>
          <span ref={selection} className="settings-selection" aria-hidden="true" />
          {categories.map(({ id, title, icon: Icon }) => (
            <button
              key={id}
              ref={active === id ? selectedButton : undefined}
              type="button"
              aria-label={title}
              aria-current={!searching && active === id ? 'page' : undefined}
              onClick={() => select(id)}
            >
              <Icon size={18} aria-hidden="true" />
              <span>
                <strong>{title}</strong>
                <small>{summaries[id]}</small>
              </span>
            </button>
          ))}
        </nav>
        <div className="settings-scroll" ref={scroller} data-navigated={hasNavigated || undefined}>
          {searching && (
            <section className="settings-search-results" aria-label="设置搜索结果">
              <header className="settings-panel-heading">
                <h2>搜索设置</h2>
                <p aria-live="polite">
                  {results.length ? `找到 ${results.length} 个相关分类` : '没有找到相关设置'}
                </p>
              </header>
              {results.length ? (
                results.map(({ id, title, description, icon: Icon }) => (
                  <button
                    type="button"
                    className="settings-search-result"
                    key={id}
                    onClick={() => select(id)}
                  >
                    <Icon size={20} aria-hidden="true" />
                    <span>
                      <strong>{title}</strong>
                      <small>{description}</small>
                    </span>
                    <ChevronRight size={17} aria-hidden="true" />
                  </button>
                ))
              ) : (
                <div className="settings-search-empty">
                  <Search size={28} />
                  <p>试试「内存」「背景」「Java」或「端口」</p>
                  <button type="button" className="button small" onClick={() => setQuery('')}>
                    返回当前分类
                  </button>
                </div>
              )}
            </section>
          )}
          {panels.map((panel) => {
            const category = categories.find((category) => category.id === panel.props.id)!
            return (
              <section
                className="settings-panel"
                key={category.id}
                hidden={searching || active !== category.id}
                aria-labelledby={`settings-${category.id}`}
              >
                <header className="settings-panel-heading">
                  <h2 id={`settings-${category.id}`}>{category.title}</h2>
                  <p>{category.description}</p>
                </header>
                <div className="settings-form global-settings">{panel}</div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
