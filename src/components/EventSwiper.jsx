import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import useEmblaCarousel from 'embla-carousel-react'
import EventSlide from './EventSlide'
import { downloadIcs } from '../lib/calendar'
import { initialIndex, eventStatus } from '../lib/eventTime'
import { useFollows, followedOn, nextFollowedIndex } from '../lib/follow'
import { buildEventShare } from '../lib/eventShare'
import { shareLink } from '../lib/share'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import TimelineTabs from './TimelineTabs'
import { buildTabs, tabForIndex } from '../lib/timelineTabs'

// A soft glow tinted with the current flyer's colours, behind everything. It is a heavily blurred copy of the
// flyer, so no text is ever drawn on art. Cross-fades when the event changes (instant for reduced motion).
function Bloom({ ev, status }) {
  if (typeof document === 'undefined') return null
  return createPortal(
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" data-testid="bloom">
      {ev?.flyer_url && (
        <img
          key={ev.id}
          src={flyerSrc(ev.flyer_url, { w: 480 })}
          alt=""
          className={`absolute left-1/2 top-[-12%] h-[75vh] w-[150vw] max-w-none -translate-x-1/2 animate-bloom object-cover opacity-35 blur-[90px] saturate-125 ${status === 'past' ? 'opacity-20' : ''}`}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-ink/40 via-ink/80 to-ink" />
    </div>,
    document.body,
  )
}

// One chronological timeline (oldest -> newest). Opens on the live / next event; swipe right for the past.
// Same setup as the original highenergy.app carousel (Embla, no loop, align start, trimSnaps, duration 20, one
// full-width slide at a time) under a Then / date tabs / Now strip.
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
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef(0)
  const follows = useFollows()
  // A one-time nudge on Share the first time anyone opens the app (remembered per device).
  const [cueSeen, setCueSeen] = useState(() => { try { return !!localStorage.getItem('he-share-cue-seen') } catch { return true } })
  const markCueSeen = useCallback(() => { setCueSeen(true); try { localStorage.setItem('he-share-cue-seen', '1') } catch { /* private mode */ } }, [])
  useEffect(() => {
    if (cueSeen) return
    const t = setTimeout(markCueSeen, 7000)
    return () => clearTimeout(t)
  }, [cueSeen, markCueSeen])

  const say = useCallback((msg) => {
    setNotice(msg)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(''), 2200)
  }, [])
  useEffect(() => () => clearTimeout(noticeTimer.current), [])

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
  const tabs = useMemo(() => buildTabs(events, now), [events, now])
  const activeTab = tabForIndex(tabs, selected)
  // Which half of the strip the visible event belongs to: Then (ended) or Now (live / upcoming).
  const section = curStatus === 'past' ? 'then' : 'now'
  const arrow = 'h-11 w-11 rounded-full bg-white/[0.07] text-xl flex items-center justify-center disabled:opacity-30'

  const aheadCount = events.filter(ev => eventStatus(ev, now) !== 'past' && followedOn(ev, follows.keys).length > 0).length

  const toggleOne = useCallback((e) => {
    if (follows.has(e.key)) { follows.unfollow(e.key); say(`Unfollowed ${e.name}`) }
    else { follows.follow(e); say(`Following ${e.name}`) }
  }, [follows, say])

  const toggleAll = useCallback((ev, ents) => {
    if (!ents.length) return
    if (ents.every(e => follows.has(e.key))) {
      follows.unfollowMany(ents.map(e => e.key))
      say(ents.length === 1 ? `Unfollowed ${ents[0].name}` : 'Unfollowed them all')
    } else {
      follows.followMany(ents)
      say(ents.length === 1 ? `Following ${ents[0].name}` : `Following ${ents.length} entertainers`)
    }
  }, [follows, say])

  const share = useCallback(async (ev) => {
    markCueSeen()
    const r = await shareLink(buildEventShare(ev, new Date()))
    if (r === 'copied') say('Link copied. Paste it anywhere')
    else if (r === 'failed') say('Couldn’t share this event')
    return r
  }, [markCueSeen, say])

  const addToCalendar = useCallback((ev) => {
    downloadIcs(ev)
    say('Calendar file ready. Open it to add the event')
  }, [say])

  const jumpFollowed = useCallback(() => {
    const i = nextFollowedIndex(events, follows.keys, selected, eventStatus, new Date())
    if (i >= 0) embla?.scrollTo(i)
  }, [events, follows.keys, selected, embla])

  return (
    <section aria-roledescription="carousel" aria-label="Events in date order" className="relative flex h-full flex-col">
      <Bloom ev={cur} status={curStatus} />

      <TimelineTabs
        tabs={tabs}
        section={section}
        activeId={activeTab}
        hasThen={nowIdx > 0}
        onThen={() => embla?.scrollTo(Math.max(0, nowIdx - 1))}
        onNow={() => embla?.scrollTo(nowIdx)}
        onTab={(t) => embla?.scrollTo(t.first)}
        followCount={aheadCount}
        onFollowing={jumpFollowed}
      />
      <p className="sr-only" aria-live="polite">{curStatus === 'past' ? 'Earlier' : curStatus === 'live' ? 'Happening now' : 'Coming up'}, event {selected + 1} of {events.length}</p>
      {/* Desktop only: arrows sit outside the card column so they never cover a flyer. */}
      <button type="button" className={`${arrow} absolute -left-16 top-1/2 hidden -translate-y-1/2 lg:flex`} onClick={prev} disabled={selected === 0} aria-label="Earlier event">‹</button>
      <button type="button" className={`${arrow} absolute -right-16 top-1/2 hidden -translate-y-1/2 lg:flex`} onClick={next} disabled={selected === events.length - 1} aria-label="Later event">›</button>

      {/* One event per screen, like the original: no peeking neighbours, just a small gutter. */}
      <div className="min-h-0 flex-1 overflow-hidden" ref={emblaRef}>
        <div className="flex h-full [touch-action:pan-y_pinch-zoom]">
          {events.map((ev, i) => (
            <div
              key={ev.id}
              className="min-w-0 shrink-0 grow-0 basis-full px-3 pt-3"
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${events.length}`}
            >
              <EventSlide ev={ev} now={now} index={i} total={events.length} selected={i === selected} selectedIndex={selected} shareCue={i === selected && !cueSeen} follows={follows} onToggleFollow={toggleOne} onToggleAll={toggleAll} onShare={share} onCalendar={addToCalendar} onOpenFlyer={setFlyer} />
            </div>
          ))}
        </div>
      </div>

      {notice && createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar)+1rem)] z-40 flex justify-center px-4" role="status" data-testid="notice">
          <span className="animate-sheet-in rounded-full bg-surface/95 px-4 py-2 text-sm ring-1 ring-white/15 backdrop-blur-xl">{notice}</span>
        </div>,
        document.body,
      )}

      {flyer && (
        <div className="fixed inset-0 z-50 flex animate-sheet-in items-center justify-center bg-black/90 p-4 backdrop-blur-sm" onClick={() => setFlyer(null)} role="dialog" aria-modal="true" aria-label={`${eventTitle(flyer)} flyer`}>
          <img src={flyerSrc(flyer.flyer_url, { w: 1600 })} alt={flyer.title} className="max-h-full max-w-full rounded-2xl object-contain" />
          <button type="button" className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] h-11 w-11 rounded-full bg-raised text-xl" onClick={() => setFlyer(null)} aria-label="Close flyer">✕</button>
        </div>
      )}
    </section>
  )
}
