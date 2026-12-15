import { useCallback, useEffect, useRef, useState } from 'react'
import useEmblaCarousel from 'embla-carousel-react'
import { SNAP_DURATION, RELEASE_DURATION, REDUCED_DURATION } from '../../lib/swipeFeel'

const Chevron = ({ dir }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {dir === 'left' ? <path d="M14.5 5.5 8 12l6.5 6.5" /> : <path d="M9.5 5.5 16 12l-6.5 6.5" />}
  </svg>
)

// One period (month / week / day) per pane, swiped with the same Embla setup and softened release as the feed (one pane per swipe, no loop,
// pan-y so the page still scrolls). Only the pane on screen and its neighbours render; the rest are same-height placeholders and every
// pane that is not showing is inert (not focusable, hidden from screen readers).
//   items: ordered keys.  value: the key to show (controlled: change it and the carousel moves; a swipe or chevron calls onChange(key)).
//   title(key): the heading text.  testId: 'month' -> month-prev / month-next / month-label.
export default function PeriodCarousel({ items, value, initial, onChange, title, renderItem, ariaLabel, noun = 'month', testId = noun, placeholderHeight = 286, className = '' }) {
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  // Embla options must not change after mount (a new startIndex would re-initialise it): the start pane is read once.
  const [start] = useState(() => Math.max(0, items.indexOf(value ?? initial)))
  const [ref, embla] = useEmblaCarousel({ loop: false, align: 'start', containScroll: 'trimSnaps', slidesToScroll: 1, skipSnaps: false, dragFree: false, duration: reduced ? REDUCED_DURATION : SNAP_DURATION, startIndex: start })
  const [at, setAt] = useState(start)
  const lastReported = useRef(items[start])

  useEffect(() => {
    if (!embla) return undefined
    const engine = embla.internalEngine()
    const onSelect = () => setAt(embla.selectedScrollSnap())
    const onRelease = () => { engine.scrollBody.useDuration(reduced ? REDUCED_DURATION : RELEASE_DURATION).useBaseFriction() }
    embla.on('select', onSelect); embla.on('pointerUp', onRelease)
    return () => { embla.off('select', onSelect); embla.off('pointerUp', onRelease) }
  }, [embla, reduced])

  // pane changed by a swipe / chevron -> tell the page (once per key)
  useEffect(() => {
    const key = items[at]
    if (key === undefined || key === lastReported.current) return
    lastReported.current = key
    onChange?.(key)
  }, [at]) // eslint-disable-line react-hooks/exhaustive-deps
  // the page changed the value (Today, a tapped day, a filter's first match) -> move there; a far jump is instant
  useEffect(() => {
    if (!embla || value === undefined) return
    const i = items.indexOf(value)
    if (i < 0 || i === embla.selectedScrollSnap()) return
    lastReported.current = value
    embla.scrollTo(i, Math.abs(i - embla.selectedScrollSnap()) > 1)
  }, [value, embla]) // eslint-disable-line react-hooks/exhaustive-deps

  const go = useCallback((n) => embla?.scrollTo(at + n), [embla, at])
  const key = items[at]
  return (
    <section className={`card px-2 pb-2 pt-1 ${className}`} aria-roledescription="carousel" aria-label={ariaLabel || `${noun}s`}>
      <div className="flex h-12 items-center justify-between">
        <button type="button" onClick={() => go(-1)} disabled={at <= 0} className="sticky-heading-arrow !text-foreground disabled:opacity-30" aria-label={`Previous ${noun}`} data-testid={`${testId}-prev`}><Chevron dir="left" /></button>
        <h2 className="font-display text-[17px] font-bold tracking-[0.02em]" aria-live="polite" data-testid={`${testId}-label`}>{key ? title(key) : ''}</h2>
        <button type="button" onClick={() => go(1)} disabled={at >= items.length - 1} className="sticky-heading-arrow !text-foreground disabled:opacity-30" aria-label={`Next ${noun}`} data-testid={`${testId}-next`}><Chevron dir="right" /></button>
      </div>
      <div className="embla-viewport overflow-hidden" ref={ref}>
        <div className="flex">
          {items.map((k, i) => (
            <div key={k} className="min-w-0 shrink-0 grow-0 basis-full px-1" aria-hidden={i !== at ? 'true' : undefined} inert={i !== at ? '' : undefined}>
              {Math.abs(i - at) <= 1 ? renderItem(k) : <div style={{ height: placeholderHeight }} />}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
