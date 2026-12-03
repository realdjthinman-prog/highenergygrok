import { useCallback, useEffect, useState } from 'react'
import useEmblaCarousel from 'embla-carousel-react'
import EventSlide from './EventSlide'
import { initialIndex, eventStatus } from '../lib/eventTime'

// One chronological timeline (oldest -> newest). Opens on the live / next event; swipe right for the past.
// Same engine and settings as the original highenergy.app carousel: Embla, no loop, align start, duration 20.
export default function EventSwiper({ events, focusId }) {
  const [now, setNow] = useState(() => new Date())
  const [home] = useState(() => {
    const f = focusId ? events.findIndex(e => e.id === focusId) : -1
    return f >= 0 ? f : initialIndex(events)
  })
  // Reduced-motion users get a near-instant snap instead of the slide animation.
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const [emblaRef, embla] = useEmblaCarousel({
    loop: false, align: 'start', containScroll: 'trimSnaps', slidesToScroll: 1, duration: reduced ? 4 : 20, startIndex: home,
  })
  const [selected, setSelected] = useState(home)
  const [flyer, setFlyer] = useState(null)

  // Keep "Happening now" accurate while the page stays open.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (!embla) return
    const onSelect = () => setSelected(embla.selectedScrollSnap())
    embla.on('select', onSelect)
    onSelect()
    return () => embla.off('select', onSelect)
  }, [embla])

  const prev = useCallback(() => embla?.scrollPrev(), [embla])
  const next = useCallback(() => embla?.scrollNext(), [embla])
  const goNow = useCallback(() => embla?.scrollTo(initialIndex(events, new Date())), [embla, events])

  useEffect(() => {
    function onKey(e) {
      if (flyer) { if (e.key === 'Escape') setFlyer(null); return }
      const tag = (e.target?.tagName || '').toLowerCase()
      if (['input', 'textarea', 'select'].includes(tag) || e.target?.isContentEditable) return
      if (e.key === 'ArrowLeft') { e.preventDefault(); prev() }
      if (e.key === 'ArrowRight') { e.preventDefault(); next() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [prev, next, flyer])

  const cur = events[selected]
  const curStatus = cur ? eventStatus(cur, now) : 'upcoming'
  const nowIdx = initialIndex(events, now)
  const atNow = selected === nowIdx
  const arrow = 'h-11 w-11 rounded-full bg-raised text-xl flex items-center justify-center disabled:opacity-30'

  return (
    <section aria-roledescription="carousel" aria-label="Events in date order">
      <div className="flex items-center justify-between gap-2 mb-3">
        <button type="button" className={arrow} onClick={prev} disabled={selected === 0} aria-label="Earlier event">‹</button>
        <div className="text-center min-w-0">
          <p className="text-xs text-gray-400" aria-live="polite">
            {curStatus === 'past' ? 'Earlier' : curStatus === 'live' ? 'Now' : 'Coming up'} · {selected + 1} of {events.length}
          </p>
          <button
            type="button"
            onClick={goNow}
            disabled={atNow}
            className="min-h-[44px] -my-1.5 px-3 text-xs font-semibold text-brand disabled:text-gray-600"
          >
            {atNow ? 'You’re at the next event' : 'Jump to now'}
          </button>
        </div>
        <button type="button" className={arrow} onClick={next} disabled={selected === events.length - 1} aria-label="Later event">›</button>
      </div>

      <div className="overflow-hidden" ref={emblaRef}>
        <div className="flex [touch-action:pan-y_pinch-zoom]">
          {events.map((ev, i) => (
            <div key={ev.id} className="min-w-0 shrink-0 grow-0 basis-full px-1" role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${events.length}`}>
              <EventSlide ev={ev} now={now} index={i} total={events.length} onOpenFlyer={setFlyer} />
            </div>
          ))}
        </div>
      </div>

      <p className="hidden sm:block text-center text-xs text-gray-500 mt-3">Use ← → keys or swipe</p>

      {flyer && (
        <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 animate-sheet-in" onClick={() => setFlyer(null)} role="dialog" aria-modal="true" aria-label={`${flyer.title} flyer`}>
          <img src={flyer.flyer_url} alt={flyer.title} className="max-h-full max-w-full object-contain rounded-lg" />
          <button type="button" className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] h-11 w-11 rounded-full bg-raised text-xl" onClick={() => setFlyer(null)} aria-label="Close flyer">✕</button>
        </div>
      )}
    </section>
  )
}
