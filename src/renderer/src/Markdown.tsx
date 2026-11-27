import { useMemo, useState, type MouseEvent } from 'react'
import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import './markdown.css'

const parser = new Marked({ gfm: true, breaks: true, async: false })

function httpsUrl(value: string, baseUrl: string): string | undefined {
  try {
    const url = new URL(value, baseUrl)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {}
}

/** Keep author HTML inside the same presentation and URL rules as Markdown. */
function renderMarkdown(content: string, baseUrl: string): string {
  const fragment = DOMPurify.sanitize(parser.parse(content) as string, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      'p',
      'br',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'hr',
      'strong',
      'b',
      'em',
      'i',
      'del',
      's',
      'blockquote',
      'ul',
      'ol',
      'li',
      'pre',
      'code',
      'kbd',
      'a',
      'img',
      'table',
      'thead',
      'tbody',
      'tfoot',
      'tr',
      'th',
      'td',
      'details',
      'summary',
      'div',
      'span',
      'sup',
      'sub',
      'input'
    ],
    ALLOWED_ATTR: [
      'href',
      'src',
      'alt',
      'title',
      'align',
      'start',
      'reversed',
      'colspan',
      'rowspan',
      'type',
      'checked',
      'disabled',
      'open',
      'id'
    ],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false
  })
  const anchors = new Map<string, number>()
  for (const heading of fragment.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    if (heading.id) continue
    const slug = (heading.textContent ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
      .replace(/\s/g, '-')
    const count = anchors.get(slug) ?? 0
    anchors.set(slug, count + 1)
    heading.setAttribute('data-markdown-anchor', slug + (count ? `-${count}` : ''))
  }
  for (const element of fragment.querySelectorAll('[id]')) {
    element.setAttribute('data-markdown-anchor', element.id)
    element.removeAttribute('id')
  }
  for (const link of fragment.querySelectorAll('a')) {
    const href = link.getAttribute('href') ?? ''
    const url = href.startsWith('#') ? href : href ? httpsUrl(href, baseUrl) : undefined
    if (!url) {
      link.replaceWith(...link.childNodes)
      continue
    }
    link.setAttribute('href', url)
    link.setAttribute('rel', 'noopener noreferrer')
  }
  for (const image of fragment.querySelectorAll('img')) {
    const src = image.getAttribute('src')
    const url = src ? httpsUrl(src, baseUrl) : undefined
    if (!url) {
      image.replaceWith(document.createTextNode(image.alt || '图片暂时无法加载'))
      continue
    }
    image.src = url
    image.loading = 'lazy'
    image.decoding = 'async'
    image.referrerPolicy = 'no-referrer'
  }
  for (const input of fragment.querySelectorAll('input')) {
    if (input.type !== 'checkbox') input.remove()
    else input.disabled = true
  }
  for (const table of fragment.querySelectorAll('table')) {
    const scroll = document.createElement('div')
    scroll.className = 'markdown-table-scroll'
    scroll.tabIndex = 0
    scroll.setAttribute('role', 'region')
    scroll.setAttribute('aria-label', '表格')
    table.replaceWith(scroll)
    scroll.append(table)
  }
  for (const code of fragment.querySelectorAll('pre')) code.tabIndex = 0
  const container = document.createElement('div')
  container.append(fragment)
  return container.innerHTML
}

export function Markdown({
  children,
  baseUrl,
  className = ''
}: {
  children: string
  baseUrl: string
  className?: string
}) {
  const html = useMemo(() => renderMarkdown(children, baseUrl), [children, baseUrl])
  const [linkError, setLinkError] = useState('')
  const openLink = (event: MouseEvent<HTMLDivElement>) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null
    if (!link || !event.currentTarget.contains(link)) return
    event.preventDefault()
    if (event.type === 'auxclick' && event.button !== 1) return
    const href = link.getAttribute('href') ?? ''
    if (href.startsWith('#')) {
      let anchor = href.slice(1)
      try {
        anchor = decodeURIComponent(anchor)
      } catch {}
      const destination = [
        ...event.currentTarget.querySelectorAll<HTMLElement>('[data-markdown-anchor]')
      ].find((element) => element.dataset.markdownAnchor === anchor)
      destination?.scrollIntoView({ block: 'start' })
      if (destination) {
        destination.tabIndex = -1
        destination.focus({ preventScroll: true })
      }
    } else {
      const url = httpsUrl(href, baseUrl)
      if (!url) return
      setLinkError('')
      void window.moko.invoke('url.open', { url }).catch((error: Error) => setLinkError(error.message))
    }
  }
  return (
    <div className={`markdown-content ${className}`}>
      <div
        onClick={openLink}
        onAuxClick={openLink}
        onErrorCapture={(event) => {
          if (event.target instanceof HTMLImageElement)
            event.target.replaceWith(document.createTextNode(event.target.alt || '图片暂时无法加载'))
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {linkError && (
        <p className="notice error" role="alert">
          {linkError}
        </p>
      )}
    </div>
  )
}
