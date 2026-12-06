import { useCallback, useEffect, useState } from 'react'
import useEmblaCarousel from 'embla-carousel-react'
import { SNAP_DURATION, RELEASE_DURATION, REDUCED_DURATION } from '../../lib/swipeFeel'

const Chevron = ({ dir }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {dir === 'left' ? <path d="M14.5 5.5 8 12l6.5 6.5" /> : <path d="M9.5 5.5 16 12l-6.5 6.5" />}
  </svg>
)

// Months side by side; swipe left / right with the same Embla setup and softened release as the feed
// (one month per swipe, no loop, pan-y so the page still scrolls). Only the month on screen and its neighbours
// render a grid; the rest are same-height placeholders.
export default function MonthCarousel({ months, initial, onChange, label, renderMonth }) {
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const start = Math.max(0, months.indexOf(initial))
  const [ref, embla] = useEmblaCarousel({ loop: false, align: 'start', containScroll: 'trimSnaps', slidesToScroll: 1, skipSnaps: false, dragFree: false, duration: reduced ? REDUCED_DURATION : SNAP_DURATION, startIndex: start })
  const [at, setAt] = useState(start)

  useEffect(() => {
    if (!embla) return undefined
    const engine = embla.internalEngine()
    const onSelect = () => setAt(embla.selectedScrollSnap())
    const onRelease = () => { engine.scrollBody.useDuration(reduced ? REDUCED_DURATION : RELEASE_DURATION).useBaseFriction() }
    embla.on('select', onSelect); embla.on('pointerUp', onRelease)
    return () => { embla.off('select', onSelect); embla.off('pointerUp', onRelease) }
  }, [embla, reduced])
  useEffect(() => { if (months[at]) onChange?.(months[at]) }, [at]) // eslint-disable-line react-hooks/exhaustive-deps

  const go = useCallback((n) => embla?.scrollTo(at + n), [embla, at])
  const ym = months[at]
  return (
    <section className="card px-2 pb-2 pt-1" aria-roledescription="carousel" aria-label="Months">
      <div className="flex h-12 items-center justify-between">
        <button type="button" onClick={() => go(-1)} disabled={at <= 0} className="sticky-heading-arrow !text-foreground disabled:opacity-30" aria-label="Previous month" data-testid="month-prev"><Chevron dir="left" /></button>
        <h2 className="font-display text-[17px] font-bold tracking-[0.02em]" aria-live="polite" data-testid="month-label">{ym ? label(ym) : ''}</h2>
        <button type="button" onClick={() => go(1)} disabled={at >= months.length - 1} className="sticky-heading-arrow !text-foreground disabled:opacity-30" aria-label="Next month" data-testid="month-next"><Chevron dir="right" /></button>
      </div>
      <div className="embla-viewport overflow-hidden" ref={ref}>
        <div className="flex">
          {months.map((m, i) => (
            <div key={m} className="min-w-0 shrink-0 grow-0 basis-full px-1" aria-hidden={i !== at}>
              {Math.abs(i - at) <= 1 ? renderMonth(m) : <div style={{ height: 286 }} />}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
