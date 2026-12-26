import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { judgeGesture, pullDistance, shouldRefresh, THRESHOLD } from '../lib/pullRefresh'
import { RefreshIcon } from './Icons'

const SETTLE_Y = 62          // where the spinner rests while loading (px from its hidden position)
const MIN_SPIN_MS = 650      // keep the spinner up at least this long so a fast fetch does not just flash
const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// Things that float over the events screen and own the touch: bottom sheets, the menu / search dropdowns, the media viewer.
const overlayOpen = () => !!document.body.dataset.sheetOpen
  || !!document.querySelector('[data-testid="menu-panel"], [data-testid="events-top-search"], [data-testid="media-viewer"], [role="dialog"]')

// Pull down from the top of the phone events screen to reload the list. Phones only (< 768px), touch only.
// The indicator is a small glass circle (same material as the floating search / menu buttons) with a refresh arrow, no text.
// It follows the finger with resistance, is "armed" past THRESHOLD, spins while loading and floats back up when done.
// All movement is written straight to the element's style (no React state), so a pull never re-renders the carousel.
const PullToRefresh = forwardRef(function PullToRefresh({ onRefresh }, ref) {
  const indRef = useRef(null)
  const iconRef = useRef(null)
  const busy = useRef(false)
  const api = useRef(null)

  useImperativeHandle(ref, () => ({
    // For tests / debugging only.
    state: () => api.current?.state(),
  }))

  useEffect(() => {
    const root = indRef.current?.parentElement
    const ind = indRef.current
    const icon = iconRef.current
    if (!root || !ind) return undefined
    const phone = () => window.innerWidth < 768
    let g = null            // { x, y, mode: 'pending'|'pull'|'none', pull }
    let pull = 0
    let phase = 'idle'      // idle | pulling | refreshing | done

    const paint = (y, { animate = false } = {}) => {
      const r = reduced()
      ind.style.transition = animate && !r ? 'transform 260ms cubic-bezier(.2,.8,.2,1), opacity 220ms ease' : 'none'
      ind.style.transform = `translate3d(-50%, ${y.toFixed(1)}px, 0)`
      ind.style.opacity = y <= -30 ? '0' : String(Math.min(1, (y + 30) / 40))
      if (icon && phase !== 'refreshing') icon.style.transform = `rotate(${(pull / THRESHOLD) * 180}deg)`
    }
    const hide = (animate = true) => { pull = 0; phase = 'idle'; ind.classList.remove('is-refreshing', 'is-armed'); paint(-44, { animate }) }

    // At the top only when every vertical scroller under the finger (and, if the touch began outside one, the screen's own
    // scroller) is at its top. The phone category landing scrolls inside [data-landing-scroll], not .card-scroll, and the
    // window never scrolls here, so checking only .card-scroll made the landing look permanently at the top: scrolling
    // back up from partway down was taken as a pull and refreshed.
    const scrollerAtTop = (target) => {
      const scrollers = []
      for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
        const oy = getComputedStyle(el).overflowY
        if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) scrollers.push(el)
        if (el === root) break
      }
      if (!scrollers.length) {
        const sc = root.querySelector('.card-scroll') || root.querySelector('[data-landing-scroll]')
        if (sc) scrollers.push(sc)
      }
      return scrollers.every(sc => sc.scrollTop <= 1)
    }

    const onStart = (e) => {
      g = null
      if (busy.current || !phone() || e.touches.length !== 1) return
      const t = e.touches[0]
      g = { x: t.clientX, y: t.clientY, mode: 'pending', atTop: scrollerAtTop(e.target), blocked: overlayOpen() }
    }
    const onMove = (e) => {
      if (!g || g.mode === 'none') return
      if (e.touches.length !== 1) { g.mode = 'none'; return }
      const t = e.touches[0]
      const dx = t.clientX - g.x, dy = t.clientY - g.y
      if (g.mode === 'pending') {
        g.mode = judgeGesture({ dx, dy, atTop: g.atTop, blocked: g.blocked })
        if (g.mode !== 'pull') return
        phase = 'pulling'
      }
      // ours: stop the browser's own scroll / overscroll for this gesture
      if (e.cancelable) e.preventDefault()
      pull = pullDistance(dy)
      ind.classList.toggle('is-armed', shouldRefresh(pull))
      paint(pull - 44)
    }
    const finish = async () => {
      const go = g && g.mode === 'pull' && shouldRefresh(pull)
      g = null
      if (!go) { if (phase === 'pulling') hide(); return }
      busy.current = true
      phase = 'refreshing'
      ind.classList.add('is-refreshing')
      ind.classList.remove('is-armed')
      paint(SETTLE_Y - 44, { animate: true })
      const started = Date.now()
      try { await onRefresh() } catch { /* the list keeps what it had */ }
      const wait = Math.max(0, MIN_SPIN_MS - (Date.now() - started))
      setTimeout(() => {
        phase = 'done'
        ind.classList.remove('is-refreshing')
        ind.classList.add('is-done')
        hide()
        setTimeout(() => { ind.classList.remove('is-done'); busy.current = false }, 300)
      }, wait)
    }
    const onEnd = () => { if (g) finish() }
    const onCancel = () => { const was = g && g.mode === 'pull'; g = null; if (was && phase === 'pulling') hide() }

    root.addEventListener('touchstart', onStart, { passive: true })
    root.addEventListener('touchmove', onMove, { passive: false })
    root.addEventListener('touchend', onEnd, { passive: true })
    root.addEventListener('touchcancel', onCancel, { passive: true })
    api.current = { state: () => ({ phase, pull }) }
    return () => {
      root.removeEventListener('touchstart', onStart)
      root.removeEventListener('touchmove', onMove)
      root.removeEventListener('touchend', onEnd)
      root.removeEventListener('touchcancel', onCancel)
    }
  }, [onRefresh])

  return (
    <>
      <div ref={indRef} className="ptr-ind glass-round" aria-hidden="true" data-testid="ptr-indicator" style={{ transform: 'translate3d(-50%, -44px, 0)', opacity: 0 }}>
        <span ref={iconRef} className="ptr-ico"><RefreshIcon width="18" height="18" /></span>
      </div>
    </>
  )
})
export default PullToRefresh
