import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { proximityTone } from '../lib/eventTime'
import { headingNeighbors } from '../lib/headingNav'
import { FEATURED_TAB_ID } from '../lib/featured'
import { dotWindow, headingTransition, slideHeadings } from '../lib/headingFlow'

const TONE = {
  past: 'text-white',
  today: 'text-orange-400',
  tomorrow: 'text-amber-300',
  week: 'text-primary',
  later: 'text-white/92',
}

const Chevron = ({ dir, ...p }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>
    {dir === 'left' ? <path d="M14.5 5.5 8 12l6.5 6.5" /> : <path d="M9.5 5.5 16 12l-6.5 6.5" />}
  </svg>
)

// How far (px) a heading travels while it glides out / in between the chevrons. Sized from the two labels so the outgoing
// and incoming headings pass side by side without overlapping (mockup 03: ~42-50px apart in shift at mid-swipe on 390px).
const MIN_TRAVEL = 72
// Text width without the label's side padding / radial wash.
const textW = (el) => Math.max(0, (el?.offsetWidth || 0) - 16)
const travelFor = (a, b) => Math.max(MIN_TRAVEL, (textW(a) + textW(b)) / 2 + 12)

// Heading title and chevrons float over the top of the flyer (no bar, border, or reserved height).
// The arrows still jump to the first flyer of the neighbouring heading; a swipe still moves one flyer.
// A heading with more than one event shows a small smoked-chrome dot pill under the text (active dot = white bar).
// While swiping between two headings, EventSwiper calls ref.paint(position) on every scroll frame: the labels glide and
// cross-fade in step with the cards, without React re-rendering (a mid-swipe render would jolt the flyer).
const StickyHeadingBar = forwardRef(function StickyHeadingBar({ ev, events, now, tabs, selectedIndex, onPrev, onNext }, ref) {
  const { current, prev, next } = headingNeighbors(tabs, selectedIndex)
  const label = current?.label || ''
  const tone = ev ? proximityTone(ev, now) : 'later'
  const featured = current?.id === FEATURED_TAB_ID
  const rootRef = useRef(null)
  const stageRef = useRef(null)
  const aRef = useRef(null)
  const bRef = useRef(null)
  const dotsRef = useRef(null)
  const slidesRef = useRef([])
  const eventsRef = useRef(events)
  const nowRef = useRef(now)
  const lastPos = useRef(selectedIndex)
  eventsRef.current = events
  nowRef.current = now

  useImperativeHandle(ref, () => rootRef.current, [])

  const toneClass = useCallback((slide) => {
    const e = eventsRef.current?.[slide]
    return TONE[e ? proximityTone(e, nowRef.current) : 'later'] || TONE.later
  }, [])

  const setLabel = useCallback((el, slide, d) => {
    if (!el) return
    if (d?.featured) {
      el.dataset.kind = 'featured'
      el.innerHTML = '<span class="heading-featured-pill"><span aria-hidden="true">★</span> Featured</span>'
      el.className = 'heading-flow-label'
    } else {
      if (el.dataset.kind === 'featured') el.textContent = ''
      el.dataset.kind = 'label'
      const text = d?.label || ''
      if (el.textContent !== text) el.textContent = text
      el.className = `heading-flow-label sticky-day-label inline-block max-w-full truncate px-2 text-[14px] font-bold tracking-[0.02em] ${toneClass(slide)}`
    }
  }, [toneClass])

  const setDots = useCallback((d, dotPos, opacity) => {
    const box = dotsRef.current
    if (!box) return
    if (!d || d.featured || !(d.count > 1) || opacity <= 0.01) { box.style.opacity = '0'; box.dataset.count = '0'; return }
    const active = Math.round(dotPos)
    const key = `${d.id}|${d.count}|${dotWindow(d.count, active).start}`
    if (box.dataset.key !== key) {
      box.dataset.key = key
      const { dots } = dotWindow(d.count, active)
      box.innerHTML = dots.map(x => `<i data-i="${x.index}"${x.edge ? ' class="edge"' : ''}></i>`).join('')
    }
    const kids = box.children
    // Continuous position: the stretch moves smoothly from one dot to the next with the swipe.
    for (let k = 0; k < kids.length; k++) {
      const i = Number(kids[k].dataset.i)
      const w = Math.max(0, 1 - Math.abs(i - dotPos))
      kids[k].style.width = `${(4 + 8 * w).toFixed(2)}px`
      kids[k].style.background = w > 0.5 ? '#fff' : ''
      kids[k].classList.toggle('on', i === active)
    }
    box.dataset.count = String(d.count)
    box.style.opacity = String(opacity)
  }, [])

  // Paint the heading for a (possibly fractional) card position.
  const paint = useCallback((pos) => {
    const slides = slidesRef.current
    const n = slides.length
    if (!n || !aRef.current) return
    lastPos.current = pos
    const p = Math.min(Math.max(0, pos), n - 1)
    const l = Math.floor(p)
    const r = Math.min(n - 1, l + 1)
    const f = p - l
    const L = slides[l], R = slides[r]
    const a = aRef.current, b = bRef.current
    const tr = headingTransition(L, R, f)
    const settled = f < 0.001 || l === r
    if (tr.same || settled) {
      const cur = settled && f >= 0.999 ? r : l
      const d = slides[cur]
      setLabel(a, cur, d)
      a.style.transform = 'translateX(-50%)'
      a.style.opacity = '1'
      if (b) { b.style.opacity = '0'; b.style.visibility = 'hidden' }
      a.style.visibility = ''
      setDots(d, tr.same && !settled ? tr.dot : d.pos, 1)
      return
    }
    setLabel(a, l, L)
    setLabel(b, r, R)
    b.style.visibility = ''
    const travel = travelFor(a, b)
    a.style.transform = `translateX(calc(-50% + ${(tr.out.shift * travel).toFixed(2)}px))`
    a.style.opacity = tr.out.opacity.toFixed(3)
    b.style.transform = `translateX(calc(-50% + ${(tr.inn.shift * travel).toFixed(2)}px))`
    b.style.opacity = tr.inn.opacity.toFixed(3)
    // Dots belong to a group at rest: fade the left group's dots out with its heading, bring the right group's in with it.
    if (f < 0.5) setDots(L, L.pos, 1 - f * 2)
    else setDots(R, R.pos, (f - 0.5) * 2)
  }, [setLabel, setDots])

  // New tabs / selection (after the swipe settled): rebuild the per-card map and paint the settled card.
  useLayoutEffect(() => {
    slidesRef.current = slideHeadings(tabs, events?.length ?? 0)
    const root = rootRef.current
    if (root) root.__headingPaint = paint
    paint(selectedIndex)
  }, [tabs, events, selectedIndex, paint, label, tone, featured])

  useEffect(() => () => { if (rootRef.current) delete rootRef.current.__headingPaint }, [])

  const groupCount = current && !featured ? current.count : 0

  return (
    <div ref={rootRef} className="sticky-day" data-testid="sticky-heading" aria-label="Event headings">
      <div className="sticky-day-row mx-auto flex h-10 sm:h-11 max-w-xl items-center px-[62px] sm:px-8">
        <button
          type="button"
          className="sticky-heading-arrow"
          onClick={() => prev && onPrev(prev)}
          disabled={!prev}
          aria-label={prev ? `Previous heading, ${prev.label}` : 'No previous heading'}
          data-testid="heading-prev"
        >
          <Chevron dir="left" />
        </button>
        <div ref={stageRef} className="heading-stage relative h-full min-w-0 flex-1 overflow-hidden text-center pointer-events-none">
          {/* Two stacked labels: A is the heading at rest (and the left one mid-transition), B the incoming one. */}
          <span
            ref={aRef}
            className={featured
              ? 'heading-flow-label'
              : `heading-flow-label sticky-day-label inline-block max-w-full truncate px-2 text-[14px] font-bold tracking-[0.02em] ${TONE[tone] || TONE.later}`}
            data-kind={featured ? 'featured' : 'label'}
            data-testid="heading-label"
          >
            {featured ? <span className="heading-featured-pill" data-testid="heading-featured" aria-label="Featured event"><span aria-hidden="true">★</span> Featured</span> : label}
          </span>
          <span ref={bRef} className="heading-flow-label sticky-day-label" aria-hidden="true" style={{ opacity: 0 }} data-testid="heading-label-next" />
        </div>
        <button
          type="button"
          className="sticky-heading-arrow"
          onClick={() => next && onNext(next)}
          disabled={!next}
          aria-label={next ? `Next heading, ${next.label}` : 'No next heading'}
          data-testid="heading-next"
        >
          <Chevron dir="right" />
        </button>
      </div>
      <div
        ref={dotsRef}
        className="heading-dots"
        style={{ opacity: groupCount > 1 ? 1 : 0 }}
        aria-hidden="true"
        data-testid="heading-dots"
        data-count={groupCount > 1 ? groupCount : 0}
      />
    </div>
  )
})

export default StickyHeadingBar
