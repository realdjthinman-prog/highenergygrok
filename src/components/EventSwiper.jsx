import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import useEmblaCarousel from 'embla-carousel-react'
import EventSlide from './EventSlide'
import { downloadIcs } from '../lib/calendar'
import { initialIndex, eventStatus, formatDay } from '../lib/eventTime'
import { useFollows, followedOn, nextFollowedIndex } from '../lib/follow'
import { buildEventShare } from '../lib/eventShare'
import { shareLink } from '../lib/share'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { StarIcon } from './Icons'

// A soft glow tinted with the current flyer's colours, behind everything. It is a heavily blurred copy of the
// flyer, so no text is ever drawn on art. Cross-fades when the event changes (instant for reduced motion).
function Bloom({ ev, status }) {
  if (typeof document === 'undefined') return null
  return createPortal(
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" data-testid="bloom">
      {ev?.flyer_url && (
        <img
          key={ev.id}
          src={flyerSrc(ev.flyer_url, { w: 300 })}
          alt=""
          className={`absolute left-1/2 top-[-12%] h-[75vh] w-[150vw] max-w-none -translate-x-1/2 animate-bloom object-cover blur-[90px] saturate-150 ${status === 'past' ? 'opacity-60' : ''}`}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-ink/10 via-ink/70 to-ink" />
    </div>,
    document.body,
  )
}

// One chronological timeline (oldest -> newest). Opens on the live / next event; swipe right for the past.
// Same engine as the original highenergy.app carousel (Embla, no loop, duration 20) but the slides are a little
// narrower and centred so the neighbouring events peek in at the edges.
export default function EventSwiper({ events, focusId, hasMorePast = false, onLoadOlder }) {
  const [now, setNow] = useState(() => new Date())
  const [home] = useState(() => {
    const f = focusId ? events.findIndex(e => e.id === focusId) : -1
    return f >= 0 ? f : initialIndex(events)
  })
  // Reduced-motion users get a near-instant snap instead of the slide animation.
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const [emblaRef, embla] = useEmblaCarousel({
    loop: false, align: 'center', containScroll: false, slidesToScroll: 1, duration: reduced ? 4 : 20, startIndex: home,
  })
  const [selected, setSelected] = useState(home)

  // "Load older": reaching the oldest slide fetches the next page of past series. They are prepended, so keep the
  // event that was on screen in place instead of jumping by the number of new slides.
  const [loadingOlder, setLoadingOlder] = useState(false)
  const onScreenId = useRef(events[home]?.id)
  useEffect(() => { onScreenId.current = events[selected]?.id }, [selected]) // eslint-disable-line react-hooks/exhaustive-deps
  const firstId = events[0]?.id
  useEffect(() => {
    if (!embla) return
    embla.reInit()
    const i = events.findIndex(e => e.id === onScreenId.current)
    if (i >= 0 && i !== embla.selectedScrollSnap()) embla.scrollTo(i, true)
  }, [embla, firstId, events.length]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (selected !== 0 || !hasMorePast || !onLoadOlder || loadingOlder) return
    let live = true
    setLoadingOlder(true)
    Promise.resolve(onLoadOlder()).finally(() => { if (live) setLoadingOlder(false) })
    return () => { live = false }
  }, [selected, hasMorePast]) // eslint-disable-line react-hooks/exhaustive-deps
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

  // Keep the address bar pointing at the event on screen, so copying the URL (or the browser's own Share) opens
  // the same event. replaceState keeps the router's history entry intact.
  useEffect(() => {
    const id = events[selected]?.id
    if (!id) return
    const url = new URL(window.location.href)
    url.searchParams.set('focus', id)
    window.history.replaceState(window.history.state, '', url)
  }, [selected, events])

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
    else if (r === 'failed') say('Couldn’t share. Copy the address bar instead')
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
    <section aria-roledescription="carousel" aria-label="Events in date order" className="pb-4">
      <Bloom ev={cur} status={curStatus} />

      <div className="mb-3 flex items-center justify-between gap-2">
        <button type="button" className={arrow} onClick={prev} disabled={selected === 0 && !hasMorePast} aria-label="Earlier event">‹</button>
        <div className="min-w-0 text-center">
          <p className="text-xs text-gray-400" aria-live="polite">
            {curStatus === 'past' ? 'Earlier' : curStatus === 'live' ? 'Now' : 'Coming up'}
            {loadingOlder && <span className="sr-only"> · loading older events</span>}
          </p>
          <div className="flex items-center justify-center whitespace-nowrap">
            <button
              type="button"
              onClick={goNow}
              disabled={atNow}
              className="-my-1.5 min-h-[44px] px-3 text-xs font-medium text-brand disabled:text-gray-500"
            >
              {atNow ? 'At next event' : 'Jump to now'}
            </button>
            {follows.items.length > 0 && (
              <button
                type="button"
                onClick={jumpFollowed}
                disabled={aheadCount === 0}
                className="-my-1.5 inline-flex min-h-[44px] items-center gap-1 px-3 text-xs font-medium text-brand disabled:text-gray-500"
                aria-label={aheadCount > 0 ? `Jump to the next of ${aheadCount} upcoming events with entertainers you follow` : 'None of your entertainers have upcoming events'}
                data-testid="jump-following"
              >
                <StarIcon width="12" height="12" /> {aheadCount > 0 ? `Following · ${aheadCount}` : 'None ahead'}
              </button>
            )}
          </div>
        </div>
        <button type="button" className={arrow} onClick={next} disabled={selected === events.length - 1} aria-label="Later event">›</button>
      </div>

      {/* Full-bleed on phones so the neighbouring events can peek in past the page padding. */}
      <div className="-mx-4 overflow-hidden sm:-mx-6" ref={emblaRef}>
        <div className="flex [touch-action:pan-y_pinch-zoom]">
          {events.map((ev, i) => (
            <div
              key={ev.id}
              className={`min-w-0 shrink-0 grow-0 basis-[84%] px-2 transition-[opacity,transform] duration-300 sm:basis-[80%] ${i === selected ? '' : 'scale-[0.96] opacity-40'}`}
              role="group"
              aria-roledescription="slide"
              aria-label={`${eventTitle(ev)}, ${formatDay(ev.event_date, now)}`}
              onClickCapture={(e) => {
                // Tapping a peeking neighbour brings it to the front instead of triggering its buttons.
                if (i !== selected) { e.preventDefault(); e.stopPropagation(); embla?.scrollTo(i) }
              }}
            >
              <EventSlide ev={ev} now={now} selected={i === selected} shareCue={i === selected && !cueSeen} follows={follows} onToggleFollow={toggleOne} onToggleAll={toggleAll} onShare={share} onCalendar={addToCalendar} onOpenFlyer={setFlyer} />
            </div>
          ))}
        </div>
      </div>

      <p className="mt-3 hidden text-center text-xs text-gray-500 sm:block">Use ← → keys or swipe</p>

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
