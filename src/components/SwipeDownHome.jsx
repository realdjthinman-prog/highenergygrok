import { useEffect, useRef } from 'react'
import { judgeSwipeDown, followShift, shouldGoHome, HOME_PX } from '../lib/swipeDownHome'

// Sheets, the menu / search dropdowns and the full-screen flyer viewer own the touch while they are open
// (the viewer already closes on its own swipe down).
// The dismissible install hint is also role="dialog", but it does not take over the screen,
// so a swipe down should still return Home while that hint is showing.
const overlayOpen = () => !!document.body.dataset.sheetOpen
  || !!document.querySelector('[data-testid="menu-panel"], [data-testid="events-top-search"], [data-testid="media-viewer"], [role="dialog"]:not([aria-label="Install High Energy"])')

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// Phone event screen (/?focus=<id>): an intentional downward swipe returns to the category Home landing.
// The screen follows the finger down a little; past the distance it slides away and Home opens, otherwise it springs back.
// Mounted only while that screen is showing, and it replaces pull-to-refresh there (same downward gesture).
export default function SwipeDownHome({ onHome }) {
  const hintRef = useRef(null)
  const onHomeRef = useRef(onHome)
  onHomeRef.current = onHome

  useEffect(() => {
    const hint = hintRef.current
    const root = hint?.parentElement
    if (!root) return undefined
    let g = null
    let surface = null
    let done = false

    const scrollerAtTop = (target) => {
      const sc = target?.closest?.('.card-scroll') || root.querySelector('.card-scroll')
      return !sc || sc.scrollTop <= 0
    }
    const paint = (shift, { animate = false } = {}) => {
      if (surface) {
        surface.style.transition = animate && !reduced() ? 'transform 220ms cubic-bezier(.2,.8,.2,1), opacity 220ms ease' : 'none'
        surface.style.transform = shift ? `translate3d(0, ${shift.toFixed(1)}px, 0)` : ''
        surface.style.opacity = shift ? String(Math.max(0.55, 1 - shift / 420)) : ''
      }
      if (hint) {
        const show = Math.min(1, shift / 50)
        hint.style.transition = animate && !reduced() ? 'opacity 200ms ease, transform 200ms ease' : 'none'
        hint.style.opacity = String(show)
        hint.style.transform = `translate3d(-50%, ${Math.min(shift, 70) - 60}px, 0)`
        hint.classList.toggle('is-armed', g ? shouldGoHome(g.dy) : false)
      }
    }
    const reset = (animate = true) => { paint(0, { animate }); if (surface) { const s = surface; setTimeout(() => { if (!done) { s.style.transition = ''; } }, 240) } }

    const onStart = (e) => {
      g = null
      if (done || e.touches.length !== 1) return
      const t = e.touches[0]
      surface = root.querySelector('[data-swipe-down-surface]')
      g = { x: t.clientX, y: t.clientY, dy: 0, mode: 'pending', atTop: scrollerAtTop(e.target), blocked: overlayOpen() }
    }
    const onMove = (e) => {
      if (!g || g.mode === 'none') return
      if (e.touches.length !== 1) { g.mode = 'none'; reset(); return }
      const t = e.touches[0]
      const dx = t.clientX - g.x, dy = t.clientY - g.y
      if (g.mode === 'pending') {
        g.mode = judgeSwipeDown({ dx, dy, atTop: g.atTop, blocked: g.blocked || overlayOpen() })
        if (g.mode !== 'down') return
      }
      if (overlayOpen()) { g.mode = 'none'; reset(); return }
      if (e.cancelable) e.preventDefault()
      g.dy = dy
      paint(followShift(dy))
    }
    const onEnd = () => {
      if (!g) return
      const go = g.mode === 'down' && shouldGoHome(g.dy)
      g = null
      if (!go) { reset(); return }
      done = true
      if (surface && !reduced()) {
        surface.style.transition = 'transform 200ms cubic-bezier(.2,.8,.2,1), opacity 200ms ease'
        surface.style.transform = 'translate3d(0, 100%, 0)'
        surface.style.opacity = '0'
        setTimeout(() => onHomeRef.current?.(), 170)
      } else {
        onHomeRef.current?.()
      }
    }
    const onCancel = () => { const was = g && g.mode === 'down'; g = null; if (was) reset() }

    root.addEventListener('touchstart', onStart, { passive: true })
    root.addEventListener('touchmove', onMove, { passive: false })
    root.addEventListener('touchend', onEnd, { passive: true })
    root.addEventListener('touchcancel', onCancel, { passive: true })
    return () => {
      root.removeEventListener('touchstart', onStart)
      root.removeEventListener('touchmove', onMove)
      root.removeEventListener('touchend', onEnd)
      root.removeEventListener('touchcancel', onCancel)
      if (surface) { surface.style.transition = ''; surface.style.transform = ''; surface.style.opacity = '' }
    }
  }, [])

  return (
    <div ref={hintRef} className="swipe-home-hint" aria-hidden="true" data-testid="swipe-home-hint" data-home-px={HOME_PX} style={{ opacity: 0, transform: 'translate3d(-50%, -60px, 0)' }}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14" /><path d="m6 13 6 6 6-6" /></svg>
      <span>Home</span>
    </div>
  )
}
