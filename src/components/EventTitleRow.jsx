import { useLayoutEffect, useRef, useState } from 'react'
import { computeInlinePresenterLayout } from '../lib/titleRowLayout'

// Renders an event title alongside its presenter byline with title-first priority:
// - 1-line title with enough room: presenter sits inline right-aligned on row 1 (truncating if tight).
// - Multi-line title with enough room on the last line: presenter tucks inline right-aligned on that last line.
// - Otherwise (last line packed or clamped): presenter drops cleanly underneath the title box, left-aligned.
export default function EventTitleRow({
  as: Tag = 'h2',
  title,
  titleTestId,
  bylineTestId,
  hasByline = false,
  byline = null,
  boxClassName = '',
  titleClassName = '',
  inlineBylineClassName = '',
  stackedBylineClassName = '',
  gap = 8,
  minInlineWidth = 84,
}) {
  const boxRef = useRef(null)
  const titleRef = useRef(null)
  const [layout, setLayout] = useState({ mode: 'stacked' })

  useLayoutEffect(() => {
    if (!hasByline) {
      setLayout(prev => (prev.mode === 'stacked' ? prev : { mode: 'stacked' }))
      return
    }
    const box = boxRef.current
    const titleEl = titleRef.current
    if (!box || !titleEl) return

    let cancelled = false
    const measure = () => {
      if (cancelled || !boxRef.current || !titleRef.current) return
      const b = boxRef.current
      const t = titleRef.current
      const boxRect = b.getBoundingClientRect()
      const titleRect = t.getBoundingClientRect()
      if (boxRect.width <= 0 || titleRect.width <= 0) return

      const range = document.createRange()
      range.selectNodeContents(t)
      const lineRects = Array.from(range.getClientRects())
      const padRight = parseFloat(getComputedStyle(b).paddingRight) || 0

      const next = computeInlinePresenterLayout({
        boxRect,
        padRight,
        titleRect,
        lineRects,
        gap,
        minInlineWidth,
      })

      setLayout(prev => {
        if (
          prev.mode === next.mode &&
          prev.top === next.top &&
          prev.height === next.height &&
          prev.maxWidth === next.maxWidth &&
          prev.right === next.right
        ) {
          return prev
        }
        return next
      })
    }

    measure()

    let ro
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure)
      ro.observe(box)
    }
    if (document.fonts?.ready) {
      document.fonts.ready.then(measure).catch(() => {})
    }
    return () => {
      cancelled = true
      ro?.disconnect()
    }
  }, [title, hasByline, gap, minInlineWidth])

  const inline = hasByline && layout.mode === 'inline'

  return (
    <>
      <div ref={boxRef} className={`relative ${boxClassName}`.trim()}>
        <Tag ref={titleRef} className={titleClassName} data-testid={titleTestId}>
          {title}
        </Tag>
        {inline && (
          <p
            data-testid={bylineTestId}
            data-layout="inline"
            style={{
              top: `${layout.top}px`,
              right: `${layout.right}px`,
              height: `${layout.height}px`,
              maxWidth: `${layout.maxWidth}px`,
            }}
            className={`absolute flex min-w-0 items-center justify-end text-right ${inlineBylineClassName}`.trim()}
          >
            {byline}
          </p>
        )}
      </div>
      {hasByline && !inline && (
        <p data-testid={bylineTestId} data-layout="stacked" className={stackedBylineClassName}>
          {byline}
        </p>
      )}
    </>
  )
}
