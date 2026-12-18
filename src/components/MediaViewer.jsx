import { useCallback, useEffect, useRef, useState } from 'react'
import AiFlyerBadge from './AiFlyerBadge'
import { createPortal } from 'react-dom'
import { viewerWidth } from '../lib/flyer'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { eventMediaItems, flyerItem, loadEventMedia, mediaUrl } from '../lib/media'
import { cardDateLine, dateLines } from '../lib/eventTime'
import { calmTitle } from '../lib/text'
import { supabase } from '../lib/supabase'

// The ONE full-screen viewer: tap a flyer -> the main flyer first, then the event's APPROVED extra flyers and promo /
// live / recap media, swipeable. Approved design (v3/v4 mockups): the media on a blurred, darkened copy of the flyer,
// dots, then the title, gold date and venue under it. No action buttons and no hint text (Save lives in the card's
// Share sheet). A single tap closes on every item; on a zoomed image the tap resets the zoom first. Images keep
// pinch (1-4x) and double-tap (2.5x) zoom. Video plays inline, muted; sound only from the small icon in its corner.
// Only the current item and its neighbours are mounted; swipe left / right or arrow keys move, swipe down / Esc close.

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// Decoded once = instant when a slide is remounted (swiping back to the start of a long list).
const decoded = new Set()
function useDecoded(src) {
  const [ready, setReady] = useState(() => (decoded.has(src) ? src : ''))
  useEffect(() => {
    if (!src || decoded.has(src)) { if (src) setReady(src); return undefined }
    let live = true
    const img = new Image()
    img.decoding = 'async'
    img.src = src
    const done = () => { decoded.add(src); if (live) setReady(src) }
    ;(img.decode ? img.decode() : new Promise((r, j) => { img.onload = r; img.onerror = j })).then(done, () => { if (img.complete && img.naturalWidth) done() })
    return () => { live = false }
  }, [src])
  return ready === src && !!src
}

function ImageSlide({ item, placeholder, active, zoom, onReady }) {
  const hiSrc = mediaUrl(item, { w: viewerWidth() })
  const ready = useDecoded(hiSrc)
  const [animOk, setAnimOk] = useState(false)
  useEffect(() => { if (ready && active) onReady(item.key) }, [ready, active, item.key, onReady])
  const style = active && zoom ? { transform: `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.s})`, transition: zoom.live ? 'none' : 'transform 200ms ease-out' } : undefined
  return (
    <div className="relative flex h-full w-full items-center justify-center" style={style}>
      {placeholder && (
        <img src={placeholder} alt="" aria-hidden="true" draggable="false" className={`absolute inset-0 m-auto max-h-full max-w-full rounded-2xl object-contain transition-opacity duration-200 ${ready ? 'opacity-0' : 'opacity-100'}`} />
      )}
      {!placeholder && !ready && <Spinner />}
      <img
        src={ready ? hiSrc : undefined}
        data-hires=""
        data-ready={ready ? '1' : '0'}
        alt={item.title || 'Flyer'}
        draggable="false"
        className={`relative max-h-full max-w-full rounded-2xl object-contain shadow-[0_18px_50px_rgba(0,0,0,0.55)] transition-opacity duration-200 ${ready ? 'opacity-100' : 'opacity-0'}`}
        style={!ready ? { position: 'absolute' } : undefined}
      />
      {item.animated && active && !reducedMotion() && (
        <img src={item.animated} alt="" aria-hidden="true" draggable="false" onLoad={() => setAnimOk(true)}
          className={`absolute inset-0 m-auto max-h-full max-w-full object-contain transition-opacity duration-300 ${animOk ? 'opacity-100' : 'opacity-0'}`} />
      )}
    </div>
  )
}

function VideoSlide({ item, placeholder, active, near, muted, onToggleSound, onReady, videoRef }) {
  const ref = useRef(null)
  const [state, setState] = useState('loading') // loading | playing | paused | failed
  const [hasFrame, setHasFrame] = useState(false)
  const [posterOk, setPosterOk] = useState(true)
  const [progress, setProgress] = useState(0)
  const [ratio, setRatio] = useState(() => (item.width > 0 && item.height > 0 ? item.width / item.height : null))
  const poster = placeholder || mediaUrl(item, { w: 960 }) || undefined
  useEffect(() => { if (active) videoRef.current = ref.current }, [active, videoRef])
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (active) {
      onReady(item.key)
      if (reducedMotion()) { setState('paused'); return }
      const p = v.play()
      if (p?.catch) p.catch(() => setState(s => (s === 'failed' ? s : 'paused')))
    } else {
      v.pause() // swiped away
    }
  }, [active, item.key, onReady])
  useEffect(() => { if (ref.current) ref.current.muted = muted }, [muted])
  const boxStyle = { maxHeight: 'var(--stage-h, 70dvh)', ...(ratio ? { aspectRatio: String(ratio) } : {}) }
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <div className="relative inline-flex max-h-full max-w-full overflow-hidden rounded-2xl shadow-[0_18px_50px_rgba(0,0,0,0.55)]">
      {poster && posterOk && (
        <img
          src={poster}
          alt=""
          aria-hidden="true"
          draggable="false"
          onLoad={(e) => {
            const w = e.currentTarget.naturalWidth, h = e.currentTarget.naturalHeight
            if (w > 0 && h > 0) setRatio((r) => r || w / h)
          }}
          onError={() => setPosterOk(false)}
          className="block max-w-full object-contain"
          style={boxStyle}
        />
      )}
      <video
        ref={ref}
        src={mediaUrl(item, { file: true })}
        poster={poster ? undefined : poster}
        muted={muted}
        loop
        playsInline
        preload={active ? 'auto' : near ? 'metadata' : 'none'}
        disablePictureInPicture
        onLoadedMetadata={(e) => {
          const v = e.currentTarget
          if (v.videoWidth > 0 && v.videoHeight > 0) setRatio((r) => r || v.videoWidth / v.videoHeight)
        }}
        onPlaying={() => { setHasFrame(true); setState('playing') }}
        onPause={() => setState(s => (s === 'failed' ? s : 'paused'))}
        onError={() => setState('failed')}
        onTimeUpdate={(e) => { const v = e.currentTarget; if (v.duration) setProgress(v.currentTime / v.duration) }}
        className={poster && posterOk
          ? `absolute inset-0 h-full w-full object-contain transition-opacity duration-200 ${hasFrame ? 'opacity-100' : 'opacity-0'}`
          : 'block max-w-full object-contain'}
        style={poster && posterOk ? undefined : boxStyle}
        aria-label={item.title || 'Video'}
        data-testid="media-video"
        data-state={state}
      />
      {active && state === 'loading' && <Spinner />}
      {active && state === 'paused' && <span className="pointer-events-none absolute inset-0 m-auto flex h-16 w-16 items-center justify-center rounded-full bg-black/55 text-white" aria-hidden="true"><svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg></span>}
      {active && state === 'failed' && <span className="absolute inset-x-0 bottom-1/3 text-center text-sm text-white/80">This video can’t play here. Save it from Share to watch.</span>}
      {active && state !== 'failed' && (
        <span className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-white/70" style={{ width: `${progress * 100}%` }} aria-hidden="true" />
      )}
      {active && state !== 'failed' && (
        <button type="button" data-noclose="" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onToggleSound() }} data-testid="media-sound"
          className="absolute bottom-2.5 right-2 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/25 before:absolute before:-inset-2.5 before:content-['']"
          aria-label={muted ? 'Turn sound on' : 'Turn sound off'} aria-pressed={!muted}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4z" />{muted ? <path d="m23 9-6 6M17 9l6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />}</svg>
        </button>
      )}
      </div>
    </div>
  )
}

// Audio is a stub for now: a title card with the browser's player (loads nothing until played).
function AudioSlide({ item, active, onReady }) {
  const ref = useRef(null)
  useEffect(() => { if (active) onReady(item.key); else ref.current?.pause() }, [active, item.key, onReady])
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-4 px-6 text-center text-white" data-testid="media-audio">
      <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
      <p className="max-w-xs text-base font-semibold">{item.title || 'Audio'}</p>
      <audio ref={ref} src={mediaUrl(item, { file: true })} controls preload="none" className="w-full max-w-xs" onPointerDown={(e) => e.stopPropagation()} />
    </div>
  )
}

function Spinner() {
  return <span className="pointer-events-none absolute inset-0 m-auto h-8 w-8 animate-spin rounded-full border-2 border-white/25 border-t-white" aria-hidden="true" />
}

export default function MediaViewer({ ev, placeholder, onClose }) {
  const [items, setItems] = useState(() => [flyerItem(ev)].filter(Boolean))
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 })
  const [drag, setDrag] = useState({ x: 0, y: 0 })
  const [muted, setMuted] = useState(true)
  const [readyKey, setReadyKey] = useState('')
  const [stageH, setStageH] = useState(0)
  const g = useRef({ pts: new Map(), start: null, axis: '', moved: false, lastTap: 0, tapTimer: 0 })
  const videoRef = useRef(null)
  const stageRef = useRef(null)
  const cur = items[index]
  const count = items.length

  // Approved extra flyers / media (the RPC returns approved rows only; anon cannot read the table).
  useEffect(() => {
    let live = true
    loadEventMedia(ev, supabase).then(rows => { if (live && rows.length) setItems(eventMediaItems(ev, rows)) })
    return () => { live = false }
  }, [ev])

  const go = useCallback((i) => {
    setIndex(n => { const j = Math.max(0, Math.min(count - 1, typeof i === 'function' ? i(n) : i)); if (j !== n) setZoom({ s: 1, x: 0, y: 0 }); return j })
  }, [count])
  const onReady = useCallback((k) => setReadyKey(k), [])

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
  useEffect(() => () => clearTimeout(g.current.tapTimer), [])
  // Videos size to the stage height (a percentage cannot reach through their shrink-wrapped frame).
  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([e]) => setStageH(Math.round(e.contentRect.height * 0.94)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Gestures: one finger swipes left / right between items or down to close; on a zoomed image it pans. Two fingers
  // pinch an image (1x-4x). Tap: image closes (original), video toggles sound. Double-tap an image: 2.5x / back.
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  function down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    g.current.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() })
    const pts = [...g.current.pts.values()]
    g.current.moved = pts.length > 1
    g.current.axis = pts.length > 1 ? 'pinch' : ''
    g.current.start = { pts: pts.map(p => ({ ...p })), z: { ...zoom }, d: pts.length > 1 ? dist(pts[0], pts[1]) : 0 }
  }
  function move(e) {
    if (!g.current.pts.has(e.pointerId)) return
    g.current.pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...g.current.pts.values()], st = g.current.start
    if (!st) return
    if (pts.length > 1 && st.d) {
      if (cur?.type !== 'image') return
      const s = Math.min(4, Math.max(1, st.z.s * dist(pts[0], pts[1]) / st.d))
      setZoom({ s, x: s === 1 ? 0 : st.z.x, y: s === 1 ? 0 : st.z.y, live: true })
      g.current.moved = true
      return
    }
    const dx = e.clientX - st.pts[0].x, dy = e.clientY - st.pts[0].y
    if (!g.current.moved && Math.abs(dx) + Math.abs(dy) > 8) g.current.moved = true
    if (st.z.s > 1) { setZoom({ s: st.z.s, x: st.z.x + dx, y: st.z.y + dy, live: true }); return }
    if (!g.current.axis && g.current.moved) g.current.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (g.current.axis === 'x') {
      const edge = (index === 0 && dx > 0) || (index === count - 1 && dx < 0)
      setDrag({ x: edge ? dx / 3 : dx, y: 0 })
    } else if (g.current.axis === 'y') setDrag({ x: 0, y: Math.max(0, dy) })
  }
  function up(e) {
    if (!g.current.pts.has(e.pointerId)) return
    const st = g.current.start
    g.current.pts.delete(e.pointerId)
    if (g.current.pts.size) { const pts = [...g.current.pts.values()]; g.current.start = { pts, z: { ...zoom }, d: 0 }; return }
    g.current.start = null
    setZoom(z => (z.live ? { s: z.s, x: z.x, y: z.y } : z))
    const { axis, moved } = g.current
    if (axis === 'y' && drag.y > 110) { onClose(); return }
    if (axis === 'x' && st) {
      const dt = Math.max(1, performance.now() - (st.pts[0].t || 0))
      const fast = Math.abs(drag.x) / dt > 0.5 && Math.abs(drag.x) > 24
      if (drag.x < -60 || (fast && drag.x < 0)) go(index + 1)
      else if (drag.x > 60 || (fast && drag.x > 0)) go(index - 1)
    }
    setDrag({ x: 0, y: 0 })
    if (moved || e.type === 'pointercancel') return
    if (e.target !== e.currentTarget && e.target.closest?.('[data-noclose]')) return
    const now = Date.now()
    if (cur?.type === 'image' && now - g.current.lastTap < 280) {
      g.current.lastTap = 0; clearTimeout(g.current.tapTimer)
      setZoom(zoom.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }); return
    }
    g.current.lastTap = now
    // One tap closes (video and audio at once; images wait out the double-tap window). Zoomed: the tap resets first.
    if (cur?.type !== 'image') { onClose(); return }
    const zoomed = zoom.s > 1
    g.current.tapTimer = setTimeout(() => { if (zoomed) setZoom({ s: 1, x: 0, y: 0 }); else onClose() }, 280)
  }
  // The corner sound icon: also starts a video the browser refused to autoplay.
  const toggleSound = useCallback(() => {
    const v = videoRef.current
    if (v && v.paused) { v.muted = false; setMuted(false); const p = v.play(); p?.catch?.(() => {}); return }
    setMuted(m => !m)
  }, [])

  const fade = drag.y ? Math.max(0.35, 1 - drag.y / 400) : 1
  const settling = !g.current.start
  const trackStyle = {
    transform: `translate3d(calc(${-index * 100}% + ${drag.x}px), ${drag.y}px, 0)`,
    transition: settling ? 'transform 260ms cubic-bezier(0.22, 0.61, 0.36, 1)' : 'none',
  }
  const title = eventTitle(ev)
  const dateLine = cardDateLine(ev, new Date())
  const partLines = dateLines(ev, new Date())
  const venue = ev.venue ? calmTitle(ev.venue) : ''
  const backdrop = ev.blur_data_url || (ev.flyer_url ? flyerSrc(ev.flyer_url, { w: 320 }) : '')
  const arrow = 'absolute top-1/2 z-50 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-2xl text-white hover:bg-black/70 disabled:opacity-0 sm:flex'

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-black" style={{ opacity: fade, '--stage-h': stageH ? `${stageH}px` : undefined }} role="dialog" aria-modal="true" aria-roledescription="media viewer" aria-label={`${title} flyer`} data-testid="media-viewer" data-ready={readyKey ? '1' : '0'}>
      {/* One blurred copy of the flyer behind everything (a single element, so the CSS blur is cheap here). */}
      {backdrop && <img src={backdrop} alt="" aria-hidden="true" className="pointer-events-none absolute -inset-[16%] h-[132%] w-[132%] max-w-none object-cover blur-[36px] saturate-[1.15]" />}
      <span className="pointer-events-none absolute inset-0 bg-black/60" aria-hidden="true" />
      <div className="relative z-50 flex min-h-[52px] items-start justify-between px-3.5 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {count > 1 ? (
          <p className="rounded-full bg-black/50 px-3 py-1 text-xs font-semibold tabular-nums text-white" aria-live="polite" data-testid="media-counter">
            {index + 1} / {count}{cur && cur.key !== 'flyer' ? ` · ${cur.label}` : ''}
          </p>
        ) : <span />}
        {(!cur || cur.key === 'flyer') && <AiFlyerBadge ev={ev} className="mr-auto ml-2 mt-1.5" />}
        <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70" aria-label="Close flyer" data-testid="flyer-close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </div>
      {count > 1 && <>
        <button type="button" className={`${arrow} left-3`} onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous">‹</button>
        <button type="button" className={`${arrow} right-3`} onClick={() => go(index + 1)} disabled={index === count - 1} aria-label="Next">›</button>
      </>}
      <div ref={stageRef} className="relative z-10 min-h-0 flex-1 touch-none select-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="absolute inset-0 flex" style={trackStyle}>
          {items.map((it, i) => {
            const near = Math.abs(i - index) <= 1
            const active = i === index
            return (
              <div key={it.key} className="flex h-full w-full shrink-0 items-end justify-center px-[18px] pt-1" aria-hidden={!active} data-index={i}>
                {near && (
                  <div className="relative flex h-full w-full items-center justify-center">
                    {it.type === 'image' && <ImageSlide item={it} placeholder={i === 0 ? placeholder : ''} active={active} zoom={active ? zoom : null} onReady={onReady} />}
                    {it.type === 'video' && <VideoSlide item={it} placeholder={i === 0 ? placeholder : ''} active={active} near={near} muted={muted} onToggleSound={toggleSound} onReady={onReady} videoRef={videoRef} />}
                    {it.type === 'audio' && <AudioSlide item={it} active={active} onReady={onReady} />}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <div className="pointer-events-none relative z-20 flex flex-col items-center px-4 pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-3.5 text-center" data-testid="media-details">
        {count > 1 && count <= 12 && (
          <div className="mb-3 flex gap-1.5" aria-hidden="true" data-testid="media-dots">
            {items.map((it, i) => <span key={it.key} className={`h-[7px] rounded-full shadow-[0_0_0_1px_rgba(0,0,0,0.25)] transition-all ${i === index ? 'w-[18px] bg-white' : 'w-[7px] bg-white/45'}`} />)}
          </div>
        )}
        <h2 className="font-display text-xl font-extrabold uppercase leading-tight tracking-wide text-white [text-shadow:0_2px_10px_rgba(0,0,0,0.8)]" data-testid="media-title">{title}</h2>
        {dateLine && <p className="mt-1.5 font-display text-sm font-bold uppercase tracking-[0.06em] text-primary [text-shadow:0_1px_8px_rgba(0,0,0,0.8)]" data-testid="media-date">{dateLine}</p>}
        {partLines.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-xs font-medium text-white/85 [text-shadow:0_1px_8px_rgba(0,0,0,0.85)]" data-testid="media-date-list">
            {partLines.map((l, i) => <li key={`${l.date}-${i}`}>{[l.day, l.label, l.time].filter(Boolean).join(' · ')}</li>)}
          </ul>
        )}
        {venue && <p className="mt-0.5 text-sm font-medium text-white/90 [text-shadow:0_1px_8px_rgba(0,0,0,0.85)]" data-testid="media-venue">{venue}</p>}
      </div>
    </div>,
    document.body,
  )
}
