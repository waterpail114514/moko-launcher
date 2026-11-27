import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'

let navigation: ViewTransition | undefined
let navigationRevision = 0

// A second interaction can always reach the live interface immediately.
document.addEventListener('pointerdown', () => navigation?.skipTransition(), true)
document.addEventListener('keydown', () => navigation?.skipTransition(), true)

/** Capture only the main pane; state changes and business actions stay independent of the animation. */
export function moveTo(update: () => void, unchanged = false) {
  if (unchanged && !navigation) return
  const revision = ++navigationRevision
  navigation?.skipTransition()
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !document.startViewTransition) {
    update()
    return
  }
  const transition = document.startViewTransition(() => {
    // A newer destination wins even if an earlier snapshot is still being prepared.
    if (revision === navigationRevision) flushSync(update)
  })
  navigation = transition
  void transition.ready.catch(() => {})
  void transition.finished
    .catch(() => {})
    .finally(() => {
      if (navigation === transition) navigation = undefined
    })
}

/** Keep a departing overlay just long enough to fade out, with all its controls inert. */
export function MotionPresence({ children }: { children: ReactNode }) {
  const present = Boolean(children)
  const previous = useRef(children)
  const root = useRef<HTMLDivElement>(null)
  const [exited, setExited] = useState(!present)

  useLayoutEffect(() => {
    if (present) {
      previous.current = children
      setExited(false)
    }
  }, [children, present])

  useLayoutEffect(() => {
    const host = root.current
    if (present || !host) return
    host.inert = true
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    const animations: Animation[] = []
    let cancelled = false
    const finish = () => {
      if (!cancelled) {
        previous.current = null
        setExited(true)
      }
    }
    if (query.matches) {
      finish()
      return
    }
    const duration = parseFloat(getComputedStyle(host).getPropertyValue('--motion-dismiss'))
    const easing = getComputedStyle(host).getPropertyValue('--motion-ease').trim()
    const overlay = host.querySelector<HTMLElement>('.modal-overlay')
    const surface = host.querySelector<HTMLElement>(
      '.modal, .toast, .task-fab, .dropdown, .resource-detail-layer'
    )
    if (overlay)
      animations.push(
        overlay.animate([{ opacity: getComputedStyle(overlay).opacity }, { opacity: 0 }], {
          duration,
          easing,
          fill: 'forwards'
        })
      )
    if (surface) {
      const current = getComputedStyle(surface)
      animations.push(
        surface.animate(
          [
            { opacity: current.opacity, translate: current.translate, scale: current.scale },
            surface.classList.contains('resource-detail-layer')
              ? { opacity: 0, translate: '100px 0', scale: '1' }
              : { opacity: 0, translate: '0 8px', scale: '0.985' }
          ],
          { duration, easing, fill: 'forwards' }
        )
      )
    }
    void Promise.all(animations.map((animation) => animation.finished)).then(finish, () => {})
    query.addEventListener('change', finish)
    return () => {
      cancelled = true
      query.removeEventListener('change', finish)
      animations.forEach((animation) => animation.cancel())
      host.inert = false
    }
  }, [present, exited])

  const content = present ? children : exited ? null : previous.current
  return content ? (
    <div
      ref={root}
      className="motion-presence"
      data-exiting={!present || undefined}
      aria-hidden={!present || undefined}
    >
      {content}
    </div>
  ) : null
}
