import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { flyerSrc, flyerDownloadUrl, viewerWidth } from '../lib/flyer'
import { dateKey } from '../lib/eventTime'
import { eventTitle } from '../lib/text'

// Full-screen flyer, as in the original (events-page.tsx 2327-2345): near-black backdrop, the flyer contained in the
// screen, a round close button top-right, tap the flyer to close.
// Optimizations: it opens instantly on the image the card already shows (`placeholder`, already decoded), then
// cross-fades to a screen-sized high-res copy once that has decoded. Additions: pinch / double-tap zoom, swipe down
// or Esc to close, and a Download button that appears once the full image is in.
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
export const flyerFileName = (ev) => [slug(eventTitle(ev)) || 'flyer', dateKey(ev?.event_date)].filter(Boolean).join('-')

export default function FlyerViewer({ ev, placeholder, onClose, onNotice }) {
  const hiSrc = flyerSrc(ev.flyer_url, { w: viewerWidth() })
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [t, setT] = useState({ s: 1, x: 0, y: 0 })
  const [drag, setDrag] = useState(0)
  const g = useRef({ pts: new Map(), start: null, moved: false, lastTap: 0 })
  const name = flyerFileName(ev)
  const dl = flyerDownloadUrl(ev.flyer_url, name)

  useEffect(() => {
    let live = true
    const img = new Image()
    img.decoding = 'async'
    img.src = hiSrc
    const done = () => { if (live) setReady(true) }
    ;(img.decode ? img.decode() : new Promise((r, j) => { img.onload = r; img.onerror = j })).then(done, () => { if (img.complete && img.naturalWidth) done() })
    return () => { live = false }
  }, [hiSrc])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  // Gestures: two fingers pinch (1x-4x), one finger pans when zoomed, swipes down to close when not, tap closes,
  // double-tap toggles 2.5x.
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  function down(e) {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    g.current.pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...g.current.pts.values()]
    g.current.moved = pts.length > 1 ? true : false
    g.current.start = { pts: pts.map(p => ({ ...p })), t: { ...t }, d: pts.length > 1 ? dist(pts[0], pts[1]) : 0 }
  }
  function move(e) {
    if (!g.current.pts.has(e.pointerId)) return
    g.current.pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...g.current.pts.values()], st = g.current.start
    if (!st) return
    if (pts.length > 1 && st.d) {
      const s = Math.min(4, Math.max(1, st.t.s * dist(pts[0], pts[1]) / st.d))
      setT({ s, x: s === 1 ? 0 : st.t.x, y: s === 1 ? 0 : st.t.y })
      g.current.moved = true
      return
    }
    const dx = e.clientX - st.pts[0].x, dy = e.clientY - st.pts[0].y
    if (Math.abs(dx) + Math.abs(dy) > 8) g.current.moved = true
    if (st.t.s > 1) setT({ s: st.t.s, x: st.t.x + dx, y: st.t.y + dy })
    else setDrag(Math.max(0, dy))
  }
  function up(e) {
    g.current.pts.delete(e.pointerId)
    if (g.current.pts.size) { const pts = [...g.current.pts.values()]; g.current.start = { pts, t: { ...t }, d: 0 }; return }
    const wasMoved = g.current.moved
    g.current.start = null
    if (drag > 110) { onClose(); return }
    setDrag(0)
    if (wasMoved) return
    const now = Date.now()
    if (now - g.current.lastTap < 280) { g.current.lastTap = 0; clearTimeout(g.current.tapTimer); setT(t.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }); return }
    g.current.lastTap = now
    // A single tap on the flyer closes it (original), unless zoomed.
    g.current.tapTimer = setTimeout(() => { if (t.s === 1) onClose() }, 280)
  }
  useEffect(() => () => clearTimeout(g.current.tapTimer), [])

  async function download(e) {
    e.stopPropagation()
    if (!dl || saving) return
    setSaving(true)
    try {
      const res = await fetch(dl)
      if (!res.ok) throw new Error(String(res.status))
      const blob = await res.blob()
      const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')
      const file = new File([blob], `${name}.${ext}`, { type: blob.type })
      // Phones: the share sheet with the image file, so iOS offers "Save Image" (to Photos).
      if (navigator.canShare?.({ files: [file] }) && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
        try { await navigator.share({ files: [file], title: eventTitle(ev) }); return } catch (err) { if (err?.name === 'AbortError') return }
      }
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = file.name
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 4000)
      onNotice?.('Flyer saved to your downloads')
    } catch {
      // Last resort: let the browser handle the attachment link itself.
      const a = document.createElement('a'); a.href = dl; a.download = name; document.body.appendChild(a); a.click(); a.remove()
    } finally { setSaving(false) }
  }

  const imgStyle = { transform: `translate3d(${t.x}px, ${t.y + drag}px, 0) scale(${t.s})`, transition: g.current.start ? 'none' : 'transform 200ms ease-out' }
  const fade = drag ? Math.max(0.35, 1 - drag / 400) : 1

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95" style={{ opacity: fade }} role="dialog" aria-modal="true" aria-label={`${eventTitle(ev)} flyer`} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <button type="button" onClick={onClose} className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] z-50 rounded-full bg-black/50 p-2 text-white hover:bg-black/70" aria-label="Close flyer" data-testid="flyer-close">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
      </button>
      <div
        className="relative flex h-[90vh] max-h-[90dvh] w-[95vw] touch-none select-none items-center justify-center"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        style={imgStyle}
      >
        {placeholder && (
          <img src={placeholder} alt="" aria-hidden="true" draggable="false" className={`absolute inset-0 m-auto max-h-full max-w-full object-contain transition-opacity duration-200 ${ready ? 'opacity-0' : 'opacity-100'}`} />
        )}
        <img
          src={ready ? hiSrc : undefined}
          data-hires=""
          data-ready={ready ? '1' : '0'}
          alt={eventTitle(ev)}
          draggable="false"
          className={`relative max-h-full max-w-full object-contain transition-opacity duration-200 ${ready ? 'opacity-100' : 'opacity-0'} ${placeholder ? '' : 'min-h-[40vh]'}`}
          style={!ready && placeholder ? { position: 'absolute' } : undefined}
        />
      </div>
      {ready && dl && (
        <button type="button" onClick={download} disabled={saving} data-testid="flyer-download"
          className="absolute bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-50 inline-flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/60 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/20 hover:bg-black/80 disabled:opacity-60">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m0 0-4-4m4 4 4-4M5 21h14" /></svg>
          {saving ? 'Preparing…' : 'Download'}
        </button>
      )}
    </div>,
    document.body,
  )
}
