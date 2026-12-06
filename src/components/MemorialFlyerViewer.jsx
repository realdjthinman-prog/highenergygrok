import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { memorialImg } from '../lib/memorial'
import { viewerWidth, prefetchFlyer } from '../lib/flyer'
import { formatDateRange } from '../lib/eventTime'
import { CloseIcon } from './Icons'

// Full-screen viewer for a memorial group's unique section flyers. Swipe or arrow keys move in section order;
// close with the X, Esc, or a tap on the dark backdrop.
export default function MemorialFlyerViewer({ items, index: start = 0, onClose }) {
  const count = items?.length || 0
  const [index, setIndex] = useState(() => Math.max(0, Math.min(count - 1, start)))
  const [drag, setDrag] = useState({ x: 0, y: 0 })
  const g = useRef({ start: null, axis: '', moved: false })

  const go = useCallback((i) => {
    setIndex(n => Math.max(0, Math.min(count - 1, typeof i === 'function' ? i(n) : i)))
  }, [count])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(n => n + 1) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(n => n - 1) }
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose, go])

  // Warm the neighbouring full-size images so a swipe does not wait on the proxy.
  useEffect(() => {
    const w = viewerWidth()
    for (const i of [index - 1, index, index + 1]) {
      const url = items?.[i]?.flyer_url
      if (url) prefetchFlyer(memorialImg(url, w))
    }
  }, [index, items])

  function down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    g.current = { start: { x: e.clientX, y: e.clientY, t: performance.now() }, axis: '', moved: false }
  }
  function move(e) {
    const st = g.current.start
    if (!st) return
    const dx = e.clientX - st.x, dy = e.clientY - st.y
    if (!g.current.moved && Math.abs(dx) + Math.abs(dy) > 8) g.current.moved = true
    if (!g.current.axis && g.current.moved) g.current.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (g.current.axis === 'x') {
      const edge = (index === 0 && dx > 0) || (index === count - 1 && dx < 0)
      setDrag({ x: edge ? dx / 3 : dx, y: 0 })
    } else if (g.current.axis === 'y') setDrag({ x: 0, y: Math.max(0, dy) })
  }
  function up(e) {
    const st = g.current.start
    const { axis, moved } = g.current
    g.current.start = null
    if (axis === 'y' && drag.y > 110) { onClose(); return }
    if (axis === 'x' && st) {
      const dt = Math.max(1, performance.now() - (st.t || 0))
      const fast = Math.abs(drag.x) / dt > 0.5 && Math.abs(drag.x) > 24
      if (drag.x < -60 || (fast && drag.x < 0)) go(index + 1)
      else if (drag.x > 60 || (fast && drag.x > 0)) go(index - 1)
    }
    setDrag({ x: 0, y: 0 })
    // A tap on the dark backdrop closes; a tap on the flyer itself does not.
    if (!moved && !e.target?.closest?.('[data-noclose]')) onClose()
  }

  if (!count) return null
  const cur = items[index]
  const fade = drag.y ? Math.max(0.35, 1 - drag.y / 400) : 1
  const settling = !g.current.start
  const trackStyle = {
    transform: `translate3d(calc(${-index * 100}% + ${drag.x}px), ${drag.y}px, 0)`,
    transition: settling ? 'transform 260ms cubic-bezier(0.22, 0.61, 0.36, 1)' : 'none',
  }
  const backdrop = cur?.flyer_url ? memorialImg(cur.flyer_url, 320) : ''
  const arrow = 'absolute top-1/2 z-50 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-2xl text-white hover:bg-black/70 disabled:opacity-0 sm:flex'
  const hiW = viewerWidth()

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-black" style={{ opacity: fade }} role="dialog" aria-modal="true" aria-label="Memorial flyers" data-testid="memorial-flyer-viewer">
      {backdrop && <img src={backdrop} alt="" aria-hidden="true" className="pointer-events-none absolute -inset-[16%] h-[132%] w-[132%] max-w-none object-cover blur-[36px] saturate-[1.15]" />}
      <span className="pointer-events-none absolute inset-0 bg-black/60" aria-hidden="true" />
      <div className="relative z-50 flex min-h-[52px] items-start justify-between px-3.5 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {count > 1 ? (
          <p className="rounded-full bg-black/50 px-3 py-1 text-xs font-semibold tabular-nums text-white" aria-live="polite" data-testid="memorial-flyer-counter">
            {index + 1} / {count}
          </p>
        ) : <span />}
        <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70" aria-label="Close flyer" data-testid="memorial-flyer-close">
          <CloseIcon width="16" height="16" />
        </button>
      </div>
      {count > 1 && <>
        <button type="button" className={`${arrow} left-3`} onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous flyer" data-testid="memorial-flyer-prev">‹</button>
        <button type="button" className={`${arrow} right-3`} onClick={() => go(index + 1)} disabled={index === count - 1} aria-label="Next flyer" data-testid="memorial-flyer-next">›</button>
      </>}
      <div className="relative z-10 min-h-0 flex-1 touch-none select-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="absolute inset-0 flex" style={trackStyle}>
          {items.map((it, i) => {
            const near = Math.abs(i - index) <= 1
            const src = memorialImg(it.flyer_url, hiW)
            return (
              <div key={it.id || i} className="flex h-full w-full shrink-0 items-center justify-center px-[18px] pt-1" aria-hidden={i !== index} data-index={i}>
                {near && src && (
                  <img
                    src={src}
                    alt={it.title || 'Flyer'}
                    draggable="false"
                    data-noclose=""
                    className="max-h-full max-w-full rounded-2xl object-contain shadow-[0_18px_50px_rgba(0,0,0,0.55)]"
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>
      <div className="pointer-events-none relative z-20 flex flex-col items-center px-4 pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-3.5 text-center">
        {count > 1 && count <= 12 && (
          <div className="mb-3 flex gap-1.5" aria-hidden="true" data-testid="memorial-flyer-dots">
            {items.map((it, i) => <span key={it.id || i} className={`h-[7px] rounded-full shadow-[0_0_0_1px_rgba(0,0,0,0.25)] transition-all ${i === index ? 'w-[18px] bg-white' : 'w-[7px] bg-white/45'}`} />)}
          </div>
        )}
        {cur?.title && <h2 className="font-display text-xl font-extrabold uppercase leading-tight tracking-wide text-white [text-shadow:0_2px_10px_rgba(0,0,0,0.8)]" data-testid="memorial-flyer-title">{cur.title}</h2>}
        {cur?.event_date && <p className="mt-1.5 font-display text-sm font-bold uppercase tracking-[0.06em] text-primary [text-shadow:0_1px_8px_rgba(0,0,0,0.8)]">{formatDateRange(cur)}</p>}
      </div>
    </div>,
    document.body,
  )
}
