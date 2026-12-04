import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import useEmblaCarousel from 'embla-carousel-react'
import EventSlide from './EventSlide'
import { downloadIcs } from '../lib/calendar'
import { initialIndex, eventStatus, dateKey, todayKey } from '../lib/eventTime'
import { useFollows, followedOn, nextFollowedIndex } from '../lib/follow'
import { buildEventShare } from '../lib/eventShare'
import { shareLink } from '../lib/share'
import { eventTitle } from '../lib/text'
import { flyerSrc, FLYER_FULLSCREEN_W } from '../lib/flyer'
import TimelineTabs from './TimelineTabs'
import SaveFlyerButton from './SaveFlyerButton'
import { buildTabs, tabForIndex } from '../lib/timelineTabs'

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
  const scrollRef = useRef(null)
  const stripRef = useRef(null)
  const [vpHeight, setVpHeight] = useState(undefined)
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
    // A transition: React may yield to the slide animation instead of blocking it while it updates the header and slides.
    const onSelect = () => startTransition(() => setSelected(embla.selectedScrollSnap()))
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
  const nowIdx = useMemo(() => initialIndex(events, now), [events, now])
  const tabs = useMemo(() => buildTabs(events, now), [events, now])

  // Header state, as in the original: `activeTab` is the pill last clicked (starts on Today/Tonight, else the first
  // upcoming pill) and does NOT move on swipe; `highlightedTab` follows the event on screen; the Then / Now underline
  // follows it too (Then = dated before today in Detroit).
  const defaultTab = useMemo(() => {
    const t = tabs.find(x => x.id === 'today' || x.id === 'tonight') || tabs.find(x => x.id === 'upcoming') || tabs.find(x => x.section === 'now') || tabs[0]
    return t?.id || ''
  }, [tabs])
  const [clickedTab, setClickedTab] = useState(null)
  const activeTabId = clickedTab !== null ? clickedTab : (focusId && tabForIndex(tabs, home)) || defaultTab
  const highlightedTab = tabForIndex(tabs, selected)
  const curTz = cur?.event_tz || 'America/Detroit'
  const activeSection = cur && dateKey(cur.event_date) < todayKey(curTz, now) ? 'recent' : 'upcoming'

  // Scroll the highlighted pill into view when the visible event changes (original: 50ms later, smooth, centred).
  useEffect(() => {
    if (!highlightedTab) return
    const t = setTimeout(() => {
      stripRef.current?.querySelector(`[data-tab-id="${highlightedTab}"]`)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', inline: 'center', block: 'nearest' })
    }, 50)
    return () => clearTimeout(t)
  }, [highlightedTab, reduced])

  // The page scrolls inside the card area (as in the original), so each new event starts at its top, and the viewport
  // is as tall as the event on screen (an event with a short description does not leave blank scroll below it).
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0 }, [selected])
  // The viewport is as tall as the tallest of the slides that can be on screen mid-swipe (this one and its two
  // neighbours), so a neighbour is never clipped while you drag, and the card area does not scroll into blank space.
  useEffect(() => {
    if (!embla) return undefined
    const nodes = embla.slideNodes()
    const els = [selected - 1, selected, selected + 1].map(i => nodes[i]).filter(Boolean)
    if (!els.length) return undefined
    const measure = () => setVpHeight(Math.max(...els.map(el => el.offsetHeight)))
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    els.forEach(el => ro.observe(el))
    return () => ro.disconnect()
  }, [embla, selected, events])

  const arrow = 'h-9 w-9 rounded-md border border-border/60 text-base flex items-center justify-center hover:bg-muted/80 disabled:opacity-30'
  const aheadCount = useMemo(() => events.filter(ev => eventStatus(ev, now) !== 'past' && followedOn(ev, follows.keys).length > 0).length, [events, now, follows.keys])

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
    <section aria-roledescription="carousel" aria-label="Events in date order" className="flex h-full min-h-0 flex-col">
      {/* Pinned above the scrolling card (the original scrolls it away with the page): more of the card stays on screen. */}
      <TimelineTabs
        tabs={tabs}
        stripRef={stripRef}
        activeSection={activeSection}
        activeTab={activeTabId}
        highlightedTab={highlightedTab}
        onThen={() => { setClickedTab(''); embla?.scrollTo(Math.max(0, nowIdx - 1)) }}
        onNow={() => { setClickedTab(''); embla?.scrollTo(nowIdx) }}
        onTab={(t) => { setClickedTab(t.id); embla?.scrollTo(t.first) }}
        followCount={aheadCount}
        onFollowing={jumpFollowed}
      />
      <p className="sr-only" aria-live="polite">{curStatus === 'past' ? 'Earlier' : curStatus === 'live' ? 'Happening now' : 'Coming up'}, event {selected + 1} of {events.length}</p>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="card-scroll">
        <div className="border-t border-border pb-6 sm:pb-12" style={{ scrollSnapAlign: 'start' }}>
          <div className="mx-auto w-full max-w-xl px-4">
            {/* The original's (empty-titled) header row: it is where the desktop chevrons live. */}
            <div className="mb-4 flex items-center justify-end gap-2 sm:mb-6">
              <button type="button" className={`${arrow} hidden sm:flex`} onClick={prev} disabled={selected === 0} aria-label="Earlier event">‹</button>
              <button type="button" className={`${arrow} hidden sm:flex`} onClick={next} disabled={selected === events.length - 1} aria-label="Later event">›</button>
            </div>
            <div className="overflow-hidden" ref={emblaRef} style={vpHeight ? { height: vpHeight } : undefined}>
              <div className="flex items-start [touch-action:pan-y_pinch-zoom]">
                {events.map((ev, i) => (
                  <div
                    key={ev.id}
                    className="min-w-0 shrink-0 grow-0 basis-full px-1 sm:px-2"
                    role="group"
                    aria-roledescription="slide"
                    aria-label={`${i + 1} of ${events.length}`}
                  >
                    <EventSlide ev={ev} now={now} index={i} total={events.length} eager={Math.abs(i - selected) <= 1} withImage={Math.abs(i - selected) <= 3} selected={i === selected} shareCue={i === selected && !cueSeen} follows={follows} onToggleFollow={toggleOne} onToggleAll={toggleAll} onShare={share} onCalendar={addToCalendar} onOpenFlyer={setFlyer} />
                  </div>
                ))}
              </div>
            </div>
          </div>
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
          <img src={flyerSrc(flyer.flyer_url, { w: FLYER_FULLSCREEN_W })} alt={flyer.title} className="max-h-full max-w-full rounded-2xl object-contain" onClick={(e) => e.stopPropagation()} />
          <button type="button" className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] h-11 w-11 rounded-full bg-raised text-xl" onClick={() => setFlyer(null)} aria-label="Close flyer">✕</button>
          <div className="absolute bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-0 right-0 flex justify-center" onClick={(e) => e.stopPropagation()}>
            <SaveFlyerButton ev={flyer} variant="sheet" />
          </div>
        </div>
      )}
    </section>
  )
}
