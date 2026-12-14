import { forwardRef } from 'react'
import { proximityTone } from '../lib/eventTime'
import { headingNeighbors } from '../lib/headingNav'
import { FEATURED_TAB_ID } from '../lib/featured'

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

// Heading title and chevrons float over the top of the flyer (no bar, border, or reserved height).
// The arrows still jump to the first flyer of the neighbouring heading; a swipe still moves one flyer.
const StickyHeadingBar = forwardRef(function StickyHeadingBar({ ev, now, tabs, selectedIndex, onPrev, onNext }, ref) {
  const { current, prev, next } = headingNeighbors(tabs, selectedIndex)
  const label = current?.label || ''
  const tone = ev ? proximityTone(ev, now) : 'later'

  return (
    <div ref={ref} className="sticky-day" data-testid="sticky-heading" aria-label="Event headings">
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
        <div className="min-w-0 flex-1 px-1 text-center pointer-events-none">
          {current?.id === FEATURED_TAB_ID ? (
            // A featured (pinned) card is on screen: the gold pill takes the date label's place; the next normal card brings the date back.
            <span key={current.id} className="inline-flex items-center gap-1 rounded-full bg-primary [text-shadow:none] px-3 py-[3px] text-[12px] font-bold uppercase tracking-[0.06em] text-primary-foreground shadow-[0_2px_10px_rgb(0_0_0/0.35)]"
              data-testid="heading-featured" aria-label="Featured event">
              <span aria-hidden="true">★</span> Featured
            </span>
          ) : label && (
            <span
              key={current.id}
              className={`sticky-day-label inline-block max-w-full truncate px-2 text-[14px] font-bold tracking-[0.02em] ${TONE[tone] || TONE.later}`}
              data-testid="heading-label"
            >
              {label}
            </span>
          )}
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
    </div>
  )
})

export default StickyHeadingBar
