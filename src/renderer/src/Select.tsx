import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search, X } from 'lucide-react'

type Option = { value: string; label: string; disabled: boolean }
type SelectProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'onChange' | 'children'> & {
  value: string | number
  onValueChange: (value: string) => void
  children: ReactNode
  searchable?: boolean
  placeholder?: string
}

function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((child): string =>
      isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : String(child)
    )
    .join('')
}

function readOptions(children: ReactNode): Option[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<{ children?: ReactNode; value?: string | number; disabled?: boolean }>(child))
      return []
    if (child.type === Fragment) return readOptions(child.props.children)
    if (child.type !== 'option') return []
    const label = textOf(child.props.children).replace(/\s+/g, ' ').trim()
    return [{ value: String(child.props.value ?? label), label, disabled: Boolean(child.props.disabled) }]
  })
}

/** Shared themed select. Option declarations stay next to their existing business callbacks. */
export function Select({
  value,
  onValueChange,
  children,
  searchable,
  placeholder = '请选择',
  disabled,
  className = '',
  ...props
}: SelectProps) {
  const options = useMemo(() => readOptions(children), [children])
  const selected = options.find((option) => option.value === String(value))
  const canSearch = searchable ?? options.length > 8
  const unavailable = disabled || !options.some((option) => !option.disabled)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<string>()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const typeahead = useRef({ text: '', time: 0 })
  const id = useId()
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const visible = options.filter((option) => option.label.toLocaleLowerCase().includes(normalizedQuery))
  const enabled = visible.filter((option) => !option.disabled)
  const activeOption = enabled.find((option) => option.value === active) ?? enabled[0]
  const activeIndex = visible.findIndex((option) => option === activeOption)
  const optionId = (index: number) => `${id}-option-${index}`

  function dismiss(restoreFocus = false) {
    setOpen(false)
    if (restoreFocus) trigger.current?.focus({ preventScroll: true })
  }

  function show(last = false) {
    if (unavailable) return
    setQuery('')
    typeahead.current = { text: '', time: 0 }
    setActive(
      (selected && !selected.disabled
        ? selected
        : options.filter((option) => !option.disabled).at(last ? -1 : 0)
      )?.value
    )
    setOpen(true)
  }

  function choose(option: Option) {
    if (option.disabled) return
    dismiss(true)
    if (option.value !== String(value)) onValueChange(option.value)
  }

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || composing.current) return
    const editing = event.target === search.current
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      if (editing && (event.key === 'Home' || event.key === 'End')) return
      event.preventDefault()
      if (!open) {
        show(event.key === 'ArrowUp' || event.key === 'End')
        return
      }
      const index = enabled.findIndex((option) => option === activeOption)
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? enabled.length - 1
            : Math.max(0, Math.min(enabled.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
      setActive(enabled[next]?.value)
    } else if (event.key === 'Enter' || (event.key === ' ' && !editing)) {
      event.preventDefault()
      if (!open) show()
      else if (activeOption) choose(activeOption)
    } else if (!editing && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      if (!open) {
        show()
        if (canSearch) setQuery(event.key)
      }
      const now = Date.now()
      const text =
        (now - typeahead.current.time < 700 ? typeahead.current.text : '') + event.key.toLocaleLowerCase()
      typeahead.current = { text, time: now }
      const match = options.find(
        (option) => !option.disabled && option.label.toLocaleLowerCase().startsWith(text)
      )
      if (match) setActive(match.value)
    }
  }

  useEffect(() => {
    if (unavailable) setOpen(false)
  }, [unavailable])

  useLayoutEffect(() => {
    const surface = panel.current
    const button = trigger.current
    if (!open || !surface || !button) return
    surface.setAttribute('popover', 'manual')
    surface.showPopover()
    const position = () => {
      const rect = button.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > window.innerHeight || !button.checkVisibility()) {
        setOpen(false)
        return
      }
      const margin = 12,
        gap = 6
      const below = window.innerHeight - rect.bottom - margin - gap
      const above = rect.top - margin - gap
      const up = below < Math.min(354, surface.scrollHeight) && above > below
      const width = Math.min(window.innerWidth - margin * 2, Math.max(rect.width, canSearch ? 240 : 200))
      surface.style.width = `${width}px`
      surface.style.maxHeight = `${Math.max(0, Math.min(354, up ? above : below))}px`
      surface.style.left = `${Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin))}px`
      surface.dataset.side = up ? 'top' : 'bottom'
      surface.style.top = `${up ? rect.top - gap - surface.getBoundingClientRect().height : rect.bottom + gap}px`
    }
    position()
    if (canSearch) search.current?.focus({ preventScroll: true })
    else button.focus({ preventScroll: true })
    const outside = (event: Event) => {
      if (!surface.contains(event.target as Node) && !button.contains(event.target as Node)) dismiss()
    }
    const keyboard = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        dismiss(true)
      } else if (event.key === 'Tab') {
        // Resume tab order at the trigger even though the search field is in the top layer.
        button.focus({ preventScroll: true })
        dismiss()
      }
    }
    const scroll = (event: Event) => {
      if (!surface.contains(event.target as Node)) position()
    }
    const blur = () => dismiss()
    const observer = new ResizeObserver(position)
    observer.observe(button)
    observer.observe(surface)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    window.addEventListener('keydown', keyboard, true)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('blur', blur)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('keydown', keyboard, true)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('blur', blur)
      if (surface.matches(':popover-open')) surface.hidePopover()
    }
  }, [open, canSearch])

  useLayoutEffect(() => {
    if (open) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, activeOption?.value, normalizedQuery])

  return (
    <>
      <button
        {...props}
        ref={trigger}
        type="button"
        role="combobox"
        className={`select-trigger ${className}`}
        value={value}
        title={props.title ?? selected?.label}
        disabled={unavailable}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? id : undefined}
        aria-activedescendant={open && !canSearch && activeIndex >= 0 ? optionId(activeIndex) : undefined}
        data-placeholder={!selected || undefined}
        onClick={() => (open ? dismiss() : show())}
        onKeyDown={keyDown}
      >
        <span>{selected?.label ?? (options.length ? placeholder : '暂无可选项')}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div ref={panel} className="select-popover" onKeyDown={keyDown}>
            {canSearch && (
              <div className="select-search">
                <Search size={15} aria-hidden="true" />
                <input
                  ref={search}
                  type="text"
                  role="searchbox"
                  aria-label="搜索选项"
                  aria-controls={id}
                  aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
                  placeholder="搜索选项…"
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onCompositionStart={() => {
                    composing.current = true
                  }}
                  onCompositionEnd={() => {
                    composing.current = false
                  }}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    setActive(undefined)
                  }}
                />
                {query && (
                  <button
                    type="button"
                    aria-label="清空选项搜索"
                    onClick={() => {
                      setQuery('')
                      setActive(selected?.value)
                      search.current?.focus()
                    }}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}
            <div
              ref={list}
              id={id}
              role="listbox"
              aria-label={`${props['aria-label'] ?? '可选'}选项`}
              className="select-options"
            >
              {visible.map((option, index) => (
                <div
                  id={optionId(index)}
                  key={option.value}
                  role="option"
                  aria-selected={option.value === String(value)}
                  aria-disabled={option.disabled || undefined}
                  data-value={option.value}
                  data-active={option === activeOption}
                  className="select-option"
                  title={option.label}
                  onPointerMove={(event) => {
                    if (event.pointerType !== 'touch' && !option.disabled) setActive(option.value)
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(option)}
                >
                  <span>{option.label}</span>
                  {option.value === String(value) && <Check size={14} aria-hidden="true" />}
                </div>
              ))}
              {!visible.length && (
                <div className="select-empty" role="status">
                  没有匹配的选项
                </div>
              )}
            </div>
            {canSearch && (
              <div className="select-footer" role="status">
                {visible.length} 个选项
              </div>
            )}
          </div>,
          trigger.current?.closest('[role="dialog"]') ?? document.body
        )}
    </>
  )
}
