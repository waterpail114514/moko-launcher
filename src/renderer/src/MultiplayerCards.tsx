import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, PackagePlus, Search } from 'lucide-react'
import type { Instance, Loader, ServerCard } from '../../shared/types'
import { InstanceCover, InstanceIcon } from './InstanceArtwork'
import { NewInstanceCard } from './NewInstanceCard'
import { NEW_INSTANCE } from '../../shared/installationRuntime'

export const loaderNames: Record<Loader, string> = {
  vanilla: '原版',
  fabric: 'Fabric',
  forge: 'Forge',
  neoforge: 'NeoForge',
  quilt: 'Quilt'
}

export function runtimeLabel(item: Pick<ServerCard, 'minecraft' | 'loader' | 'loaderVersion'>) {
  return [item.minecraft, item.loader && loaderNames[item.loader], item.loaderVersion]
    .filter(Boolean)
    .join(' · ')
}

export function Choice({
  selected,
  title,
  detail,
  icon,
  onClick,
  disabled = false
}: {
  selected: boolean
  title: string
  detail?: string
  icon?: ReactNode
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      className={'mp-choice' + (selected ? ' is-selected' : '')}
      onClick={onClick}
    >
      {icon && <span className="mp-choice-icon">{icon}</span>}
      <span className="mp-choice-copy">
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
      <span className="mp-selection-mark">{selected && <Check size={13} strokeWidth={2.5} />}</span>
    </button>
  )
}

export function InstancePicker({
  items,
  value,
  set,
  optional = false,
  create,
  disabled = false
}: {
  items: Instance[]
  value: string
  set: (id: string) => void
  optional?: boolean
  create?: string
  disabled?: boolean
}) {
  const [query, setQuery] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const selected = grid.current?.querySelector<HTMLElement>('[aria-checked="true"]')
    if (selected && grid.current) {
      const top = selected.offsetTop - grid.current.offsetTop
      if (
        top < grid.current.scrollTop ||
        top + selected.offsetHeight > grid.current.scrollTop + grid.current.clientHeight
      )
        grid.current.scrollTop = Math.max(0, top - 12)
    }
  }, [value])
  const visible = items.filter((item) =>
    `${item.name} ${item.minecraft} ${item.loader}`.toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <div className="mp-instance-picker">
      {items.length > 6 && (
        <label className="mp-search">
          <Search size={15} />
          <input
            aria-label="搜索游戏"
            placeholder="搜索游戏"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      )}
      <div
        ref={grid}
        className="mp-game-grid"
        role="radiogroup"
        aria-label={optional ? '选择独立安装或融合游戏' : '选择游戏'}
      >
        {optional && (
          <button
            type="button"
            role="radio"
            aria-checked={!value}
            disabled={disabled}
            className={'mp-game-card mp-new-game' + (!value ? ' is-selected' : '')}
            onClick={() => set('')}
          >
            <span className="mp-new-game-art">
              <PackagePlus size={30} strokeWidth={1.3} />
            </span>
            <span className="mp-game-copy">
              <strong>独立安装</strong>
              <small>为这次联机准备一个游戏</small>
            </span>
            <span className="mp-game-check">{!value && <Check size={14} />}</span>
          </button>
        )}
        {visible.map((item) => (
          <button
            type="button"
            role="radio"
            aria-checked={value === item.id}
            disabled={disabled}
            className={'mp-game-card' + (value === item.id ? ' is-selected' : '')}
            key={item.id}
            onClick={() => set(item.id)}
          >
            <InstanceCover item={item} showBadges={false} />
            <span className="mp-game-copy">
              <InstanceIcon item={item} />
              <span>
                <strong>{item.name}</strong>
                <small>{runtimeLabel(item)}</small>
              </span>
            </span>
            <span className="mp-game-check">{value === item.id && <Check size={14} />}</span>
          </button>
        ))}
        {create && (
          <NewInstanceCard
            compact
            selected={value === NEW_INSTANCE}
            disabled={disabled}
            detail={create}
            onClick={() => set(NEW_INSTANCE)}
          />
        )}
      </div>
      {!visible.length && !create && (
        <p className="mp-muted mp-inline-empty">
          {items.length
            ? '没有匹配的游戏'
            : optional
              ? '本机暂无可融合的游戏，可以独立安装。'
              : '本机暂无匹配的游戏，请先安装。'}
        </p>
      )}
    </div>
  )
}

export function SelectedGame({
  item,
  change,
  disabled = false
}: {
  item?: Instance
  change: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className="mp-selected-game"
      disabled={disabled || !item}
      aria-label={item ? `更换游戏，当前选择 ${item.name}` : '暂无可用的游戏'}
      onClick={change}
    >
      {item && <InstanceIcon item={item} />}
      <span className="mp-selected-game-copy">
        <strong>{item?.name ?? '暂无可用的游戏'}</strong>
        <small>{item ? runtimeLabel(item) : '安装游戏后即可创建房间'}</small>
      </span>
      {item && (
        <span className="mp-selected-game-action">
          更换
          <ChevronDown size={14} />
        </span>
      )}
    </button>
  )
}
