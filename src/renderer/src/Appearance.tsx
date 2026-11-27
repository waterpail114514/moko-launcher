import { Select } from './Select'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ImagePlus, RotateCcw, Trash2 } from 'lucide-react'
import type { Settings } from '../../shared/types'
import {
  getThemePalette,
  normalizeBackground,
  themePresets,
  type ThemeMode
} from '../../shared/vendor/modmind/appTheme'

const presets = [
  { id: 'moko', label: '茉可', description: 'Moko Launcher 默认配色' },
  ...themePresets.map((preset) => ({ ...preset, label: preset.id === 'neutral' ? '中性' : preset.label }))
] as const

function presetColors(preset: (typeof presets)[number]['id'], mode: ThemeMode) {
  if (preset === 'moko')
    return mode === 'dark'
      ? { canvas: '#191e26', accent: '#3dc4b3' }
      : { canvas: '#f6f7f9', accent: '#008b82' }
  const { canvas, accent } = getThemePalette(preset, mode)
  return { canvas, accent }
}

export function useAppearance(settings?: Settings): ThemeMode {
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const mode = settings?.theme === 'system' ? (systemDark ? 'dark' : 'light') : (settings?.theme ?? 'light')
  const preset = settings?.themePreset ?? 'moko'
  const custom = settings?.customThemeColors?.[mode]
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = mode
    if (preset === 'moko' && !custom) return
    const p = getThemePalette(
      preset === 'moko' ? 'modmind' : preset,
      mode,
      custom ? { [mode]: custom } : undefined
    )
    const colors = {
      '--bg': p.canvas,
      '--panel': p.raised,
      '--side': p.panel,
      '--hover': p.inset,
      '--line': p.line,
      '--text': p.text,
      '--muted': p.muted,
      '--accent': p.accent,
      '--action': p.action,
      '--action-hover': p.actionHover,
      '--on-action': p.onAction,
      '--accent-soft': p.selected,
      '--danger': p.danger
    }
    for (const [name, value] of Object.entries(colors)) root.style.setProperty(name, value)
    return () => {
      for (const name of Object.keys(colors)) root.style.removeProperty(name)
    }
  }, [mode, preset, custom?.canvas, custom?.accent])
  return mode
}

export function LauncherBackground({
  settings,
  onStatus
}: {
  settings?: Settings
  onStatus: (status: { file: string; ready: boolean }) => void
}) {
  const { media, opacity, blur, fit, paused } = normalizeBackground(settings?.background)
  const video = useRef<HTMLVideoElement>(null)
  const [loadedFile, setLoadedFile] = useState('')
  const file = media?.file
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => {
      if (!video.current) return
      if (paused || !opacity || document.hidden || reduced.matches) video.current.pause()
      else if (file === loadedFile) void video.current.play().catch(() => {})
    }
    update()
    document.addEventListener('visibilitychange', update)
    reduced.addEventListener('change', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      reduced.removeEventListener('change', update)
    }
  }, [file, opacity, paused, loadedFile])
  if (!media) return null
  const src = `moko-media://background/${media.file}`
  const style = {
    opacity: loadedFile === media.file ? opacity : 0,
    filter: blur ? `blur(${blur}px)` : undefined,
    objectFit: fit
  }
  const loaded = () => {
    setLoadedFile(media.file)
    onStatus({ file: media.file, ready: true })
  }
  const failed = () => {
    setLoadedFile('')
    onStatus({ file: media.file, ready: false })
  }
  return (
    <div className="launcher-background" aria-hidden="true">
      {media.kind === 'video' ? (
        <video
          key={media.file}
          ref={video}
          src={src}
          style={style}
          muted
          loop
          playsInline
          preload="auto"
          onLoadedData={loaded}
          onError={failed}
        />
      ) : (
        <img key={media.file} src={src} style={style} alt="" onLoad={loaded} onError={failed} />
      )}
    </div>
  )
}

type Run = (command: string, input?: Record<string, unknown>, success?: string) => Promise<unknown>

export function AppearanceSettings({
  settings,
  mode,
  failed,
  run
}: {
  settings: Settings
  mode: ThemeMode
  failed: boolean
  run: Run
}) {
  const [busy, setBusy] = useState(false)
  const preset = settings.themePreset ?? 'moko'
  const custom = settings.customThemeColors?.[mode]
  const background = normalizeBackground(settings.background)
  const { media } = background
  const save = (patch: Record<string, unknown>) => void run('settings.save', patch).catch(() => {})
  const changeMedia = async (action: 'choose' | 'remove') => {
    setBusy(true)
    try {
      await run(`appearance.background.${action}`)
    } catch {
    } finally {
      setBusy(false)
    }
  }
  const initial = custom ?? presetColors(preset, mode)
  return (
    <div className="appearance-controls">
      <div className="setting-row appearance-presets">
        <span>配色预设</span>
        <div className="segmented">
          {presets.map((item) => {
            const { canvas, accent } = presetColors(item.id, mode)
            const selected = preset === item.id && !custom
            return (
              <button
                key={item.id}
                type="button"
                title={item.description}
                aria-pressed={selected}
                className={selected ? 'selected' : ''}
                onClick={() => save({ themePreset: item.id, customThemeColors: {} })}
              >
                <span
                  className="appearance-swatch"
                  aria-hidden="true"
                  style={{ background: `linear-gradient(135deg, ${canvas} 50%, ${accent} 50%)` }}
                />
                {item.label}
              </button>
            )
          })}
        </div>
      </div>
      <details className="appearance-colors">
        <summary>
          手动调色 <small className="muted">{mode === 'dark' ? '深色' : '浅色'}</small>
        </summary>
        <ColorEditor
          key={`${mode}:${preset}:${initial.canvas}:${initial.accent}`}
          initial={initial}
          custom={Boolean(custom)}
          onApply={(colors) => save({ customThemeColors: { ...settings.customThemeColors, [mode]: colors } })}
          onReset={() => {
            const colors = { ...settings.customThemeColors }
            delete colors[mode]
            save({ customThemeColors: colors })
          }}
        />
      </details>
      <div className="appearance-media">
        <div className="section-heading">
          <h3>自定义背景</h3>
          <div className="actions">
            <button
              className="button small"
              type="button"
              disabled={busy}
              onClick={() => void changeMedia('choose')}
            >
              <ImagePlus size={15} />
              {media ? '更换背景' : '选择背景'}
            </button>
            {media && (
              <button
                className="button small"
                type="button"
                disabled={busy}
                onClick={() => void changeMedia('remove')}
              >
                <Trash2 size={15} />
                移除背景
              </button>
            )}
          </div>
        </div>
        {media ? (
          <>
            <p className="muted wrap appearance-media-name">
              {media.name}
              {failed && ' · 无法播放或读取，请更换背景文件'}
            </p>
            <div className="appearance-media-options">
              <BackgroundSlider
                label="背景可见度"
                value={Math.round(background.opacity * 100)}
                max={100}
                unit="%"
                onSave={(value) => save({ background: { opacity: value / 100 } })}
              />
              <BackgroundSlider
                label="模糊程度"
                value={background.blur}
                max={24}
                unit="px"
                onSave={(value) => save({ background: { blur: value } })}
              />
              <label>
                显示方式
                <Select
                  aria-label="显示方式"
                  value={background.fit}
                  onValueChange={(value) => save({ background: { fit: value } })}
                >
                  <option value="cover">填满窗口</option>
                  <option value="contain">完整显示</option>
                </Select>
              </label>
              {media.kind === 'video' && (
                <label className="appearance-pause">
                  <input
                    type="checkbox"
                    checked={background.paused}
                    onChange={(event) => save({ background: { paused: event.target.checked } })}
                  />
                  暂停视频
                </label>
              )}
            </div>
          </>
        ) : (
          <p className="muted appearance-media-name">PNG、JPG、WebP、GIF、MP4、WebM，最大 250 MB</p>
        )}
      </div>
    </div>
  )
}

function ColorEditor({
  initial,
  custom,
  onApply,
  onReset
}: {
  initial: { canvas: string; accent: string }
  custom: boolean
  onApply: (colors: { canvas: string; accent: string }) => void
  onReset: () => void
}) {
  const [canvas, setCanvas] = useState(initial.canvas)
  const [accent, setAccent] = useState(initial.accent)
  return (
    <div className="appearance-color-editor">
      <label>
        底色 <input type="color" value={canvas} onChange={(event) => setCanvas(event.target.value)} />
      </label>
      <label>
        强调色 <input type="color" value={accent} onChange={(event) => setAccent(event.target.value)} />
      </label>
      <button
        className="button small"
        type="button"
        disabled={canvas === initial.canvas && accent === initial.accent}
        onClick={() => onApply({ canvas, accent })}
      >
        <Check size={15} />
        应用颜色
      </button>
      {custom && (
        <button className="button small" type="button" onClick={onReset}>
          <RotateCcw size={15} />
          恢复当前模式
        </button>
      )}
    </div>
  )
}

function BackgroundSlider({
  label,
  value,
  max,
  unit,
  onSave
}: {
  label: string
  value: number
  max: number
  unit: string
  onSave: (value: number) => void
}) {
  const [draft, setDraft] = useState(value)
  const last = useRef(value)
  useEffect(() => {
    setDraft(value)
    last.current = value
  }, [value])
  const commit = () => {
    if (draft === last.current) return
    last.current = draft
    onSave(draft)
  }
  return (
    <label>
      <span>
        {label}{' '}
        <output>
          {draft}
          {unit}
        </output>
      </span>
      <input
        type="range"
        aria-label={label}
        min={0}
        max={max}
        value={draft}
        onChange={(event) => setDraft(event.target.valueAsNumber)}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
    </label>
  )
}
