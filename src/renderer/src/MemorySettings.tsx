import { Select } from './Select'
import { useEffect, useState } from 'react'
import type { Instance, InstanceMemoryMode, MemoryAllocation, Settings } from '../../shared/types'

export function MemorySettings({
  item,
  settings,
  mode,
  memory,
  onMode,
  onMemory
}: {
  item: Instance
  settings: Settings
  mode: InstanceMemoryMode
  memory: number
  onMode: (mode: InstanceMemoryMode) => void
  onMemory: (memory: number) => void
}) {
  const [allocation, setAllocation] = useState<MemoryAllocation>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true,
      pending = false
    setAllocation(undefined)
    setError('')
    const refresh = async () => {
      if (pending) return
      pending = true
      try {
        const result = await window.moko.invoke<MemoryAllocation>('game.memory', {
          id: item.id,
          memoryMode: mode,
          ...(mode === 'manual' ? { memory } : {})
        })
        if (active) {
          setAllocation(result)
          setError('')
        }
      } catch (error) {
        if (active) {
          setAllocation(undefined)
          setError(String(error).replace(/^Error: /, ''))
        }
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 5000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [
    item.id,
    item.memory,
    item.memoryMode,
    item.javaPath,
    mode,
    memory,
    settings.memoryMode,
    settings.memory
  ])
  return (
    <div className="memory-settings">
      <label>
        内存分配
        <Select
          aria-label="内存分配模式"
          value={mode}
          onValueChange={(value) => onMode(value as InstanceMemoryMode)}
        >
          <option value="inherit">
            跟随默认 · {settings.memoryMode === 'manual' ? `手动 ${settings.memory} MB` : '自动'}
          </option>
          <option value="auto">自动分配（推荐）</option>
          <option value="manual">手动分配</option>
        </Select>
      </label>
      {mode === 'manual' && (
        <div className="range-control">
          <input
            aria-label="游戏内存滑块"
            type="range"
            min="512"
            max={Math.max(16384, memory)}
            step="256"
            value={memory}
            onChange={(event) => onMemory(Number(event.target.value))}
          />
          <input
            aria-label="游戏内存 MB"
            type="number"
            min="512"
            max="65536"
            value={memory}
            onChange={(event) => onMemory(Number(event.target.value))}
          />
          <span>MB</span>
        </div>
      )}
      <div className="memory-preview" aria-live="polite">
        {error ? (
          <p className="memory-warning">{error}</p>
        ) : allocation ? (
          <>
            <p>
              <strong>
                {allocation.mode === 'auto' ? '当前预计分配' : '最大分配'}{' '}
                {(allocation.maxMemory / 1024).toFixed(2)} GB
              </strong>
              <span>
                可用 {(allocation.availableMemory / 1024).toFixed(1)} / 总计{' '}
                {(allocation.totalMemory / 1024).toFixed(1)} GB · {allocation.modCount} 个启用模组
              </span>
            </p>
            <p>这是 Java 最大堆；实际占用随游戏运行变化。自动模式会在每次启动前重新计算。</p>
            {allocation.limited && (
              <p className="memory-warning">
                {allocation.javaLimited
                  ? '已按 32 位 Java 上限调整，可改用 64 位 Java。'
                  : '当前内存较紧张，已降低分配量；关闭其他程序后可留出更多空间。'}
              </p>
            )}
            {allocation.maxMemory > allocation.availableMemory && (
              <p className="memory-warning">手动分配量超过当前可用内存，建议切换自动分配。</p>
            )}
          </>
        ) : (
          <p>正在读取可用内存…</p>
        )}
      </div>
    </div>
  )
}
