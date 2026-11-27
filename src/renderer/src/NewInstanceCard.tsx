import { Check, Plus } from 'lucide-react'
import { Terrain } from './InstanceArtwork'

export function NewInstanceCard({
  onClick,
  compact = false,
  selected = false,
  disabled = false,
  detail = '选择版本与环境'
}: {
  onClick: () => void
  compact?: boolean
  selected?: boolean
  disabled?: boolean
  detail?: string
}) {
  return (
    <button
      type="button"
      className={`${compact ? 'mp-game-card' : 'instance-card'} new-instance-card${selected ? ' is-selected' : ''}`}
      {...(compact ? { role: 'radio', 'aria-checked': selected } : {})}
      disabled={disabled}
      onClick={onClick}
      aria-label="新建游戏"
    >
      <span className="game-cover new-instance-cover">
        <Terrain seed="moko-new" />
        <span className="new-instance-plus">
          <Plus size={30} strokeWidth={1.4} />
        </span>
      </span>
      <span className={compact ? 'mp-game-copy' : 'instance-label'}>
        <span className="instance-label-text">
          <strong>新建</strong>
          <small>{detail}</small>
        </span>
      </span>
      {!compact && (
        <span className="new-instance-footer">
          创建属于你的游戏 <Plus size={15} />
        </span>
      )}
      {compact && <span className="mp-game-check">{selected && <Check size={14} />}</span>}
    </button>
  )
}
