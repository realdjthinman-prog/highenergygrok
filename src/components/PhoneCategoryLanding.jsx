import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { availableCities, buildCategoryLandingRows, canonicalPickerCity, landingRowLabel } from '../lib/categoryLanding'
import { cardDateLine } from '../lib/eventTime'
import { detroitToday } from '../lib/featured'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { CloseIcon } from './Icons'

const CITY_STORAGE_KEY = 'he_landing_city_v1'
const GAP = 12
const PAST_W = 146
const SIDE_W = 176
const FOCUS_W = 232
const TUCK_OVERLAP = 34
// Upcoming neighbors are clearly smaller and a bit dimmer than the focused flyer, so only one reads as in focus.
const SIDE_OPACITY = 0.8
const SIDE_THUMB_OPACITY = 0.82
// Focused flyer of a row that is not the top row on screen: smaller, so it does not compete with the top row's focused flyer.
const LOWER_FOCUS_W = 196
const LOWER_FOCUS_H = 245

// Landing position memory: kept while the phone landing is unmounted (an event opened from it), so swipe down to Home
// brings back the same vertical scroll and each row's horizontal position. Module scope survives the unmount.
const landingMemory = { scrollTop: 0, rows: {}, restore: false }
// End-of-row cue that sits after the last flyer and peeks in from the right once the last flyer is focused.
const END_W = 124

function readStoredCity() {
  try { return sessionStorage.getItem(CITY_STORAGE_KEY) || 'Detroit' } catch { return 'Detroit' }
}

function saveStoredCity(city) {
  try { sessionStorage.setItem(CITY_STORAGE_KEY, city) } catch {}
}

// Compute the exact left offset (in px) of the focused card inside the track so it centers in the viewport.
function computeTrackShift(items, focusIdx, viewportW) {
  if (!items.length || viewportW <= 0) return 0
  let left = 0
  for (let i = 0; i < focusIdx; i++) {
    const it = items[i]
    const w = it.past ? PAST_W : SIDE_W
    const isTucked = i === focusIdx - 1 && it.past
    left += w + GAP - (isTucked ? TUCK_OVERLAP : 0)
  }
  const focusW = items[focusIdx]?.past ? PAST_W : FOCUS_W
  const desired = (viewportW - focusW) / 2
  return desired - left
}

const FOCUS_H = 290
const SIDE_H = 220
const PAST_H = 182

// Resting layout for every focus index. A drag interpolates between two of these so card
// sizes follow the finger instead of swapping only after release.
function buildFocusLayouts(items, viewportW, focusW = FOCUS_W, focusH = FOCUS_H) {
  return items.map((_, focusIdx) => {
    const n = items.length
    const widths = new Array(n)
    const heights = new Array(n)
    const margins = new Array(n)
    const opacities = new Array(n)
    const thumbOpacities = new Array(n)
    for (let i = 0; i < n; i++) {
      const past = items[i].past
      const isFocus = i === focusIdx
      widths[i] = isFocus ? focusW : (past ? PAST_W : SIDE_W)
      heights[i] = isFocus ? focusH : (past ? PAST_H : SIDE_H)
      margins[i] = (i === focusIdx - 1 && past) ? -TUCK_OVERLAP : 0
      opacities[i] = isFocus ? 1 : (past ? 0.78 : SIDE_OPACITY)
      thumbOpacities[i] = isFocus ? 1 : (past ? 0.72 : SIDE_THUMB_OPACITY)
    }
    const lefts = new Array(n)
    let left = 0
    for (let i = 0; i < n; i++) {
      lefts[i] = left
      left += widths[i] + GAP + margins[i]
    }
    const shift = (viewportW - widths[focusIdx]) / 2 - lefts[focusIdx]
    return { widths, heights, margins, opacities, thumbOpacities, lefts, shift }
  })
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function layoutAt(layouts, pos) {
  const last = layouts.length - 1
  if (last < 0) return { shift: 0, cards: [] }
  const p = Math.max(0, Math.min(last, pos))
  const k = Math.min(last, Math.floor(p + 1e-6))
  const t = p - k
  const a = layouts[k]
  const b = layouts[Math.min(last, k + 1)]
  const cards = a.widths.map((_, i) => {
    const focusAmt = Math.max(0, 1 - Math.abs(p - i))
    return {
      width: lerp(a.widths[i], b.widths[i], t),
      height: lerp(a.heights[i], b.heights[i], t),
      margin: lerp(a.margins[i], b.margins[i], t),
      opacity: lerp(a.opacities[i], b.opacities[i], t),
      thumbOpacity: lerp(a.thumbOpacities[i], b.thumbOpacities[i], t),
      focusAmt,
    }
  })
  return { shift: lerp(a.shift, b.shift, t), cards }
}

// Map a finger delta (px) onto a continuous focus position, using the distance between snap points.
function posAfterDrag(layouts, startPos, dx) {
  const last = layouts.length - 1
  if (last <= 0) return 0
  let pos = startPos
  let move = -dx
  const span = (from, to) => Math.abs(layouts[from].shift - layouts[to].shift) || 180
  if (move >= 0) {
    while (move > 0.01 && pos < last - 1e-4) {
      const k = Math.min(last - 1, Math.floor(pos + 1e-4))
      const next = k + 1
      const dist = span(k, next)
      const remain = (next - pos) * dist
      if (move <= remain) {
        pos += move / dist
        move = 0
      } else {
        move -= remain
        pos = next
      }
    }
  } else {
    move = -move
    while (move > 0.01 && pos > 1e-4) {
      const k = Math.max(1, Math.ceil(pos - 1e-4))
      const prev = k - 1
      const dist = span(prev, k)
      const remain = (pos - prev) * dist
      if (move <= remain) {
        pos -= move / dist
        move = 0
      } else {
        move -= remain
        pos = prev
      }
    }
  }
  return Math.max(0, Math.min(last, pos))
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3)
}

// Venue line for a category card: the event's own venue name, else its stored address line. Never invented.
function cardVenueLine(ev) {
  const name = String(ev?.venue || '').replace(/\s+/g, ' ').trim()
  if (name) return name
  return String(ev?.venue_address || '').replace(/\s+/g, ' ').trim()
}

const LandingCard = memo(function LandingCard({ ev, isPast, isFocus, isTucked, now, onTap, motion }) {
  // One image width for every card. Swapping 320/420 when focus changed reloaded the flyer and flashed.
  const src = flyerSrc(ev.flyer_url, { w: 420 })
  const title = eventTitle(ev)
  const date = cardDateLine(ev, now)
  const venue = cardVenueLine(ev)
  const cls = [
    'he-cat-card',
    isPast ? 'past' : '',
    isFocus ? 'focus' : '',
    isTucked ? 'tuck' : '',
  ].filter(Boolean).join(' ')

  return (
    <button
      type="button"
      className={cls}
      style={motion ? motion.card : undefined}
      onClick={() => onTap(ev.id)}
      data-testid="cat-row-card"
      data-event-id={ev.id}
      data-past={isPast ? '1' : '0'}
      data-focus={isFocus ? '1' : '0'}
    >
      <div className="he-cat-thumb" style={motion ? motion.thumb : undefined}>
        {src
          ? <img src={src} alt="" loading="lazy" decoding="async" draggable="false" />
          : <div className="flex h-full items-center justify-center text-[11px] text-zinc-500">No flyer</div>}
      </div>
      <p className="he-cat-title">{title}</p>
      <p className="he-cat-venue">{venue}</p>
      {date && <p className="he-cat-date">{date}</p>}
    </button>
  )
})

function CenterFocusRow({ row, now, today, onPickEvent, onSeeAll, prominence = 1, reserveH = 0, onReserveH }) {
  const savedRow = landingMemory.restore ? landingMemory.rows[row.id] : null
  const [selectedVenueKey, setSelectedVenueKey] = useState(() => (
    savedRow?.venueKey && row.venues?.some(v => v.key === savedRow.venueKey) ? savedRow.venueKey : (row.venues?.[0]?.key || '')
  ))
  useEffect(() => {
    if (row.venues?.length && !row.venues.some(v => v.key === selectedVenueKey)) {
      setSelectedVenueKey(row.venues[0].key)
    }
  }, [row.venues, selectedVenueKey])

  const activeVenue = row.venues?.length
    ? (row.venues.find(v => v.key === selectedVenueKey) || row.venues[0])
    : null
  const past = activeVenue ? activeVenue.past : row.past
  const upcoming = activeVenue ? activeVenue.upcoming : row.upcoming

  const items = useMemo(() => [
    ...past.map(ev => ({ ev, past: true })),
    ...upcoming.map(ev => ({ ev, past: false })),
  ], [past, upcoming])

  const defaultFocus = !activeVenue && Number.isInteger(row.focusIndex)
    ? Math.max(0, Math.min(items.length - 1, row.focusIndex))
    : Math.min(past.length, Math.max(0, items.length - 1))
  const savedPos = savedRow && Number.isFinite(savedRow.pos) ? Math.max(0, Math.min(items.length - 1, Math.round(savedRow.pos))) : null
  // While set, data refreshes keep the restored position instead of resetting to the default focus.
  const restorePosRef = useRef(savedPos)
  const initialFocus = savedPos ?? defaultFocus
  const [focusIdx, setFocusIdx] = useState(initialFocus)
  const [pos, setPos] = useState(initialFocus)
  const [minH, setMinH] = useState(0)
  const [viewportW, setViewportW] = useState(() => (typeof window !== 'undefined' ? Math.min(window.innerWidth, 430) : 390))
  const viewportRef = useRef(null)
  const gestureRef = useRef(null)
  const suppressTapRef = useRef(false)
  const posRef = useRef(initialFocus)
  const animRef = useRef(0)
  const layoutsRef = useRef([])

  const focusW = LOWER_FOCUS_W + (FOCUS_W - LOWER_FOCUS_W) * prominence
  const focusH = LOWER_FOCUS_H + (FOCUS_H - LOWER_FOCUS_H) * prominence
  const layouts = useMemo(() => buildFocusLayouts(items, viewportW, focusW, focusH), [items, viewportW, focusW, focusH])
  layoutsRef.current = layouts

  const applyPos = useCallback((next) => {
    posRef.current = next
    setPos(next)
  }, [])

  const stopAnim = useCallback(() => {
    if (animRef.current) {
      cancelAnimationFrame(animRef.current)
      animRef.current = 0
    }
  }, [])

  const animatePosTo = useCallback((target) => {
    stopAnim()
    const from = posRef.current
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    if (reduce || Math.abs(target - from) < 0.001) {
      applyPos(target)
      setFocusIdx(Math.round(target))
      return
    }
    const start = performance.now()
    const dur = 280
    const tick = (now) => {
      const t = Math.min(1, (now - start) / dur)
      applyPos(from + (target - from) * easeOutCubic(t))
      if (t < 1) {
        animRef.current = requestAnimationFrame(tick)
      } else {
        animRef.current = 0
        applyPos(target)
        setFocusIdx(Math.round(target))
      }
    }
    animRef.current = requestAnimationFrame(tick)
  }, [applyPos, stopAnim])

  // Reset focus to the first upcoming event when the row data or selected venue changes.
  const resetMountedRef = useRef(false)
  const venueKeyRef = useRef(selectedVenueKey)
  useEffect(() => {
    const venueChanged = venueKeyRef.current !== selectedVenueKey
    venueKeyRef.current = selectedVenueKey
    if (!resetMountedRef.current) {
      resetMountedRef.current = true
      if (restorePosRef.current != null) return
    } else if (venueChanged) {
      restorePosRef.current = null
    } else if (restorePosRef.current != null) {
      const keep = Math.max(0, Math.min(items.length - 1, restorePosRef.current))
      stopAnim()
      setFocusIdx(keep)
      applyPos(keep)
      return
    }
    const next = Math.min(past.length, Math.max(0, items.length - 1))
    stopAnim()
    setFocusIdx(next)
    applyPos(next)
    setMinH(0)
  }, [past.length, items.length, selectedVenueKey, defaultFocus, applyPos, stopAnim])

  useEffect(() => () => stopAnim(), [stopAnim])

  useEffect(() => {
    landingMemory.rows[row.id] = { pos: Math.round(pos), venueKey: selectedVenueKey }
  }, [pos, selectedVenueKey, row.id])

  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return undefined
    const measure = () => {
      const w = el.getBoundingClientRect().width
      if (w > 0) setViewportW(w)
    }
    measure()
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure)
      ro.observe(el)
      return () => ro.disconnect()
    }
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  // Keep the row from dipping in height while the outgoing and incoming cards are both mid-size.
  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    if (Math.abs(pos - Math.round(pos)) > 0.02) return
    const h = el.offsetHeight
    if (h > 0) setMinH(prev => (h > prev ? h : prev))
    // A fully prominent row reports its resting height so lower rows can reserve the same height (no jump when prominence changes).
    if (h > 0 && prominence > 0.999) onReserveH?.(h)
  }, [pos, items, viewportW, prominence, focusH, onReserveH])

  const onTouchStart = useCallback((e) => {
    if (e.touches.length !== 1) return
    restorePosRef.current = null
    stopAnim()
    const t = e.touches[0]
    gestureRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      startT: performance.now(),
      startPos: posRef.current,
      startIdx: Math.round(posRef.current),
      lock: null, // 'h' | 'v' | 'cal'
      calActive: false,
      moved: false,
      scrollTop0: viewportRef.current?.closest('[data-landing-scroll]')?.scrollTop ?? null,
    }
  }, [stopAnim])

  const onTouchMove = useCallback((e) => {
    const g = gestureRef.current
    if (!g || e.touches.length !== 1) return
    const t = e.touches[0]
    const dx = t.clientX - g.startX
    const dy = t.clientY - g.startY
    g.lastX = t.clientX

    if (!g.lock) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        g.lock = 'v'
        return
      }
      g.lock = 'h'
      g.moved = true
    }
    if (g.lock === 'v') return

    // No rubber-band past either end: the row stops on its first / last flyer (posAfterDrag clamps), so scrolling
    // through the flyers never bounces.
    applyPos(posAfterDrag(layoutsRef.current, g.startPos, dx))
  }, [applyPos])

  const finishGesture = useCallback(() => {
    const g = gestureRef.current
    gestureRef.current = null
    if (!g) return

    if (g.moved) {
      suppressTapRef.current = true
      setTimeout(() => { suppressTapRef.current = false }, 220)
    }

    const dx = g.lastX - g.startX
    const dt = Math.max(1, performance.now() - g.startT)
    const velocity = dx / dt // px/ms

    let nextIdx = g.startIdx
    if (g.lock === 'h') {
      if (dx < -34 || velocity < -0.32) {
        const steps = dx < -220 ? 2 : 1
        nextIdx = Math.min(items.length - 1, g.startIdx + steps)
      } else if (dx > 34 || velocity > 0.32) {
        const steps = dx > 220 ? 2 : 1
        nextIdx = Math.max(0, g.startIdx - steps)
      }
    }
    setFocusIdx(nextIdx)
    animatePosTo(nextIdx)
  }, [items.length, applyPos, animatePosTo])

  const handleTap = useCallback((id) => {
    if (suppressTapRef.current) return
    onPickEvent(id)
  }, [onPickEvent])

  // Vertical lock: once a gesture on this row is judged horizontal, stop the page from scrolling vertically with it.
  // React's touch listeners are passive, so this needs a native non-passive listener.
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return undefined
    const scroller = () => el.closest('[data-landing-scroll]')
    const onMove = (e) => {
      const g = gestureRef.current
      if (!g || e.touches.length !== 1) return
      const t = e.touches[0]
      const dx = t.clientX - g.startX
      const dy = t.clientY - g.startY
      if (!g.lock && (Math.abs(dx) >= 8 || Math.abs(dy) >= 8)) {
        g.lock = Math.abs(dy) > Math.abs(dx) * 1.15 ? 'v' : 'h'
      }
      if (g.lock !== 'h') return
      if (e.cancelable) e.preventDefault()
      const sc = scroller()
      if (sc && g.scrollTop0 != null && sc.scrollTop !== g.scrollTop0) sc.scrollTop = g.scrollTop0
    }
    el.addEventListener('touchmove', onMove, { passive: false })
    return () => {
      el.removeEventListener('touchmove', onMove)
    }
  }, [])

  const layout = layoutAt(layouts, pos)
  // Near the end of the row, ease the track left so the whole end-of-row cue is readable beside the last flyer.
  const endReveal = items.length > 0 ? Math.max(0, Math.min(1, pos - (items.length - 2))) : 0
  const endShift = endReveal * Math.max(0, END_W + GAP - (viewportW - focusW) / 2 + 10)
  const seeAllLabel = activeVenue ? activeVenue.label : row.label
  // The heading follows the focused flyer: e.g. New Year's Eve shows 2025 when scrolled back to last year's events,
  // and This weekend shows Last weekend / Next weekend.
  const labelIdx = Math.max(0, Math.min(items.length - 1, Math.round(pos)))
  const headLabel = landingRowLabel(row, items[labelIdx]?.ev, today, now)
  const seeAllEvents = upcoming

  return (
    <section className="he-cat-row" data-row={row.label} data-row-id={row.id} data-testid={'cat-row-' + row.id} aria-label={row.label}>
      <div className="he-cat-rowhead">
        <h3 data-testid="cat-row-label">{headLabel}</h3>
        {row.seeAll && (
          <button
            type="button"
            className="he-cat-see"
            onClick={() => onSeeAll({ label: seeAllLabel, events: seeAllEvents })}
            data-testid="cat-row-see-all"
          >
            See all
          </button>
        )}
      </div>

      {row.venues?.length > 0 && (
        <div className="he-cat-subchips" role="tablist" aria-label="Venues">
          {row.venues.map(v => {
            const on = v.key === activeVenue?.key
            return (
              <button
                key={v.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setSelectedVenueKey(v.key)}
                className={'he-cat-subchip' + (on ? ' on' : '')}
                data-testid="venue-subchip"
              >
                <span>{v.label}</span>
                <span className="n">{v.count}</span>
              </button>
            )
          })}
        </div>
      )}

      <div
        ref={viewportRef}
        className="he-cat-cards"
        style={(Math.max(minH, reserveH) > 0) ? { minHeight: Math.max(minH, reserveH) } : undefined}
        data-cat-row-track=""
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={finishGesture}
        onTouchCancel={finishGesture}
      >
        <div
          className="he-cat-track"
          style={{ transform: `translate3d(${layout.shift - endShift}px, 0, 0)`, transition: 'none' }}
          data-focus={focusIdx}
          data-pos={pos.toFixed(3)}
        >
          {items.map((it, idx) => {
            const m = layout.cards[idx]
            const motion = m ? {
              card: {
                width: m.width,
                flexBasis: m.width,
                marginRight: m.margin,
                opacity: m.opacity,
                zIndex: 1 + Math.round(m.focusAmt * 2),
                transition: 'none',
              },
              thumb: {
                width: m.width,
                height: m.height,
                opacity: m.thumbOpacity,
                transition: 'none',
                boxShadow: m.focusAmt > 0.02
                  ? `0 0 0 1.5px rgba(236, 174, 19, ${0.55 * m.focusAmt}), 0 10px 24px rgb(0 0 0 / ${0.45 * m.focusAmt})`
                  : 'none',
              },
            } : null
            return (
              <LandingCard
                key={it.ev.id}
                ev={it.ev}
                isPast={it.past}
                isFocus={idx === focusIdx}
                isTucked={idx === focusIdx - 1 && it.past}
                now={now}
                onTap={handleTap}
                motion={motion}
              />
            )
          })}
          {items.length > 0 && (
            <div
              className="he-cat-end"
              style={{ opacity: Math.max(0, Math.min(1, pos - (items.length - 2))) }}
              data-testid="cat-row-end"
              aria-label="End of this category."
            >
              <span className="he-cat-end-card">
                <span className="he-cat-end-title">End of<br />{row.label}</span>
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

function SeeAllSheet({ sheet, now, onPick, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#080808]" role="dialog" aria-modal="true" aria-label={sheet.label} data-testid="cat-see-all-sheet">
      <div className="flex items-center justify-between border-b border-white/10 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+12px)]">
        <h2 className="font-display text-lg font-bold text-white">{sheet.label}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white">
          <CloseIcon width="18" height="18" />
        </button>
      </div>
      <div className="grid flex-1 grid-cols-2 gap-3.5 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+24px)] pt-4">
        {sheet.events.map(ev => {
          const src = flyerSrc(ev.flyer_url, { w: 360 })
          const date = cardDateLine(ev, now)
          return (
            <button key={ev.id} type="button" onClick={() => { onClose(); onPick(ev.id) }} className="flex flex-col text-left">
              <div className="aspect-[4/5] w-full overflow-hidden rounded-xl bg-zinc-900">
                {src
                  ? <img src={src} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover object-top" />
                  : <div className="flex h-full items-center justify-center text-xs text-zinc-500">No flyer</div>}
              </div>
              <p className="mt-1.5 line-clamp-2 text-[13px] font-semibold leading-snug text-white">{eventTitle(ev)}</p>
              {date && <p className="mt-0.5 text-[12px] font-medium text-brand">{date}</p>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export default function PhoneCategoryLanding({ events, catMeta, onPickEvent }) {
  const navigate = useNavigate()
  const [city, setCity] = useState(readStoredCity)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [locStatus, setLocStatus] = useState('')
  const [seeAll, setSeeAll] = useState(null)
  const [rpcData, setRpcData] = useState({ occasions: [], trending: [] })

  const scrollRef = useRef(null)
  const [prominence, setProminence] = useState({})
  const [reserveH, setReserveH] = useState(0)
  const onReserveH = useCallback((h) => { setReserveH(prev => (h > prev ? h : prev)) }, [])

  const now = useMemo(() => new Date(), [events]) // eslint-disable-line react-hooks/exhaustive-deps
  const today = detroitToday()

  useEffect(() => {
    if (!catMeta?.on) return undefined
    let live = true
    const safe = (p) => Promise.resolve(p).then(r => (r && !r.error && Array.isArray(r.data) ? r.data : []), () => [])
    Promise.all([
      safe(supabase.rpc('upcoming_occasions', { p_day: today })),
      safe(supabase.rpc('trending_events', { p_days: 14, p_limit: 24 })),
    ]).then(([occasions, trending]) => {
      if (live) setRpcData({ occasions, trending })
    })
    return () => { live = false }
  }, [catMeta?.on, today])

  const cities = useMemo(() => availableCities(events, now), [events, now])

  // If stored city is no longer in availableCities (and not 'all'), move to the city it is now grouped under
  // (e.g. a stored "Upper Darby" -> Philadelphia); otherwise fall back to Detroit.
  useEffect(() => {
    if (city !== 'all' && !cities.some(c => c.city.toLowerCase() === city.toLowerCase())) {
      const grouped = canonicalPickerCity(city)
      const target = grouped && cities.find(c => c.city.toLowerCase() === grouped.toLowerCase())
      const next = target ? target.city : 'Detroit'
      setCity(next)
      saveStoredCity(next)
    }
  }, [cities, city])

  const selectCity = useCallback((next) => {
    setCity(next)
    saveStoredCity(next)
    setPickerOpen(false)
    setLocStatus('')
  }, [])

  const useMyLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocStatus('Location not available')
      return
    }
    setLocStatus('Locating…')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords
        // Simple nearest-city check for Detroit vs Chicago (the primary markets); defaults to Detroit.
        const distDetroit = Math.hypot(latitude - 42.3314, longitude - (-83.0458))
        const distChicago = Math.hypot(latitude - 41.8781, longitude - (-87.6298))
        if (distChicago < distDetroit && cities.some(c => c.city === 'Chicago')) {
          selectCity('Chicago')
        } else {
          selectCity('Detroit')
        }
      },
      () => setLocStatus('Could not read location'),
      { timeout: 6000 }
    )
  }, [cities, selectCity])

  const rows = useMemo(() => buildCategoryLandingRows({
    events,
    now,
    today,
    city,
    occasions: rpcData.occasions,
    trending: rpcData.trending,
  }), [events, now, today, city, rpcData])

  // Remember vertical scroll when the landing unmounts. Restore is armed only when an event was opened from the landing.
  useLayoutEffect(() => {
    const sc = scrollRef.current
    if (landingMemory.restore && sc) {
      const top = landingMemory.scrollTop
      sc.scrollTop = top
      // Rows may settle a frame later; reapply once.
      requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = top })
    }
    landingMemory.restore = false
    return () => {
      if (sc) landingMemory.scrollTop = sc.scrollTop
    }
  }, [])

  const pickFromLanding = useCallback((id) => {
    const sc = scrollRef.current
    if (sc) landingMemory.scrollTop = sc.scrollTop
    landingMemory.restore = true
    onPickEvent(id)
  }, [onPickEvent])

  // The row nearest the vertical center of the visible landing has the full-size focused flyer. As scrolling brings the
  // next row toward the center it grows into that size, and the row leaving the center shrinks to the non-focus size.
  // Rows rest centered (scroll snap), with the rows above and below still visible. Rows reserve the full-size height, so nothing jumps.
  const updateProminence = useCallback(() => {
    const sc = scrollRef.current
    if (!sc) return
    const rowEls = [...sc.querySelectorAll('.he-cat-row')]
    if (!rowEls.length) return
    const sr = sc.getBoundingClientRect()
    // Short phones rest the focused row a little below center (scroll-padding-top) so the row above stays visible.
    const cs = getComputedStyle(sc)
    const padTop = parseFloat(cs.scrollPaddingTop) || 0
    const padBottom = parseFloat(cs.scrollPaddingBottom) || 0
    // The first row rests at the top of the scroll, on the true center, so ease the offset in over the first row.
    const pitch0 = rowEls.length > 1 ? Math.max(1, rowEls[1].offsetTop - rowEls[0].offsetTop) : 1
    const bias = Math.min(1, Math.max(0, sc.scrollTop / pitch0))
    const center = sr.top + sc.clientHeight / 2 + bias * (padTop - padBottom) / 2
    const centers = rowEls.map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 })
    const next = {}
    rowEls.forEach((el, i) => {
      const d = Math.abs(centers[i] - center)
      const pitchPrev = i > 0 ? Math.max(1, centers[i] - centers[i - 1]) : Infinity
      const pitchNext = i < centers.length - 1 ? Math.max(1, centers[i + 1] - centers[i]) : Infinity
      const pitch = centers[i] >= center ? pitchPrev : pitchNext
      const span = Number.isFinite(pitch) ? pitch : (Number.isFinite(pitchPrev) ? pitchPrev : (Number.isFinite(pitchNext) ? pitchNext : 1))
      next[el.dataset.rowId] = Math.max(0, 1 - d / span)
    })
    setProminence(prev => {
      const keys = Object.keys(next)
      if (keys.length === Object.keys(prev).length && keys.every(k => Math.abs((prev[k] ?? -1) - next[k]) < 0.005)) return prev
      return next
    })
  }, [])

  useLayoutEffect(() => {
    updateProminence()
  })

  const cityLabel = city === 'all' ? 'All cities' : city

  return (
    <div
      className="he-cat-landing"
      data-testid="phone-category-landing"
    >
      {/* Fixed dark header strip behind the floating Search (left), City pill (center), and Menu (right) */}
      <div className="he-cat-topbar">
        <button
          type="button"
          className={'he-citybtn' + (pickerOpen ? ' open' : '')}
          onClick={() => setPickerOpen(o => !o)}
          aria-expanded={pickerOpen}
          aria-haspopup="listbox"
          data-testid="city-pill"
        >
          <svg className="pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
            <circle cx="12" cy="10" r="2.4" />
          </svg>
          <span>{cityLabel}</span>
          <svg className="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      </div>

      {pickerOpen && (
        <>
          <div className="he-city-scrim" onClick={() => setPickerOpen(false)} aria-hidden="true" />
          <div className="he-city-picker" role="listbox" aria-label="Choose city" data-testid="city-picker">
            <button type="button" className="he-city-opt loc" onClick={useMyLocation}>
              <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                <circle cx="12" cy="12" r="8" />
              </svg>
              <span>
                Use my location
                <span className="sub">{locStatus || 'Sets the city from where you are'}</span>
              </span>
            </button>
            <div className="he-city-sep" />
            <div className="he-city-hd">Cities with events</div>
            {cities.map(c => {
              const on = city.toLowerCase() === c.city.toLowerCase()
              return (
                <button
                  key={c.city}
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={'he-city-opt' + (on ? ' on' : '')}
                  onClick={() => selectCity(c.city)}
                >
                  <span>{c.city}</span>
                  {c.state && <span className="st">{c.state}</span>}
                  {on && (
                    <svg className="ck" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  )}
                </button>
              )
            })}
            {cities.length > 1 && (
              <>
                <div className="he-city-sep" />
                <button
                  type="button"
                  role="option"
                  aria-selected={city === 'all'}
                  className={'he-city-opt' + (city === 'all' ? ' on' : '')}
                  onClick={() => selectCity('all')}
                >
                  <span>All cities</span>
                  {city === 'all' && (
                    <svg className="ck" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  )}
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* Main vertical scrolling content */}
      <div
        ref={scrollRef}
        onScroll={updateProminence}
        data-landing-scroll=""
        className="he-cat-scroll"
      >
        {rows.length === 0 ? (
          <div className="px-6 py-20 text-center">
            <p className="text-base font-semibold text-white">No upcoming events in {cityLabel}</p>
            <p className="mt-1.5 text-sm text-white/60">Try switching cities or check the full calendar.</p>
            <div className="mt-5 flex justify-center gap-3">
              {city !== 'all' && (
                <button type="button" onClick={() => selectCity('all')} className="rounded-full bg-brand px-4 py-2 text-sm font-semibold text-brand-fg">
                  Show all cities
                </button>
              )}
              <button type="button" onClick={() => navigate('/calendar')} className="rounded-full border border-white/15 bg-white/10 px-4 py-2 text-sm font-semibold text-white">
                Open calendar
              </button>
            </div>
          </div>
        ) : (
          rows.map(r => (
            <CenterFocusRow
              key={r.id}
              row={r}
              now={now}
              today={today}
              prominence={prominence[r.id] ?? (r === rows[0] ? 1 : 0)}
              reserveH={reserveH}
              onReserveH={onReserveH}
              onPickEvent={pickFromLanding}
              onSeeAll={setSeeAll}
            />
          ))
        )}
      </div>

      {seeAll && <SeeAllSheet sheet={seeAll} now={now} onPick={pickFromLanding} onClose={() => setSeeAll(null)} />}
    </div>
  )
}
