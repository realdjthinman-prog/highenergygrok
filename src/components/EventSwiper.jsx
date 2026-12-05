import PromoRollout from './PromoRollout'
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import useEmblaCarousel from 'embla-carousel-react'
import EventSlide from './EventSlide'
import { downloadIcs } from '../lib/calendar'
import { initialIndex, eventStatus, dateKey, todayKey } from '../lib/eventTime'
import { useFollows, followedOn, nextFollowedIndex } from '../lib/follow'
import { buildEventShare } from '../lib/eventShare'
import { shareLink } from '../lib/share'
import { copyText } from '../lib/clipboard'
import { saveFlyer } from '../lib/shareFlyer'
import { shareStory } from '../lib/storyImage'
import { eventTitle } from '../lib/text'
import { flyerSrc, viewerWidth, prefetchFlyer } from '../lib/flyer'
import FlyerViewer from './FlyerViewer'
import { eventMedia } from '../lib/flyerMedia'
import TimelineTabs from './TimelineTabs'
import SaveFlyerButton from './SaveFlyerButton'
import { buildTabs, tabForIndex } from '../lib/timelineTabs'

// One chronological timeline (oldest -> newest). Opens on the live / next event; swipe right for the past.
// Same setup as the original highenergy.app carousel (Embla, no loop, align start, trimSnaps, duration 20, one
// full-width slide at a time) under a Then / date tabs / Now strip.
// Embla's snap is a spring. `duration` only applies to arrow / tab jumps: after a finger release Embla 8 uses its own
// hard-coded speed 25 (slower than 20), so a swipe took ~0.75s to reach the card edge and kept creeping sub-pixels for
// another ~0.5s. We re-apply our own release speed on pointerUp and finish the last half-pixel in one step.
const SNAP_DURATION = 20
const RELEASE_DURATION = 16

export default function EventSwiper({ events, focusId }) {
  const [now, setNow] = useState(() => new Date())
  const [home] = useState(() => {
    const f = focusId ? events.findIndex(e => e.id === focusId) : -1
    return f >= 0 ? f : initialIndex(events)
  })
  // Reduced-motion users get a near-instant snap instead of the slide animation.
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const [emblaRef, embla] = useEmblaCarousel({
    loop: false, align: 'start', containScroll: 'trimSnaps', slidesToScroll: 1, duration: reduced ? 4 : SNAP_DURATION, startIndex: home,
  })
  const [selected, setSelected] = useState(home)
  const scrollRef = useRef(null)
  const stripRef = useRef(null)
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
    // Finish the spring's sub-pixel tail in one step (no visible creep or blurry text on fractional offsets).
    const engine = embla.internalEngine()
    const onScroll = () => {
      if (engine.dragHandler.pointerDown()) return
      const gap = engine.target.get() - engine.location.get()
      if (gap !== 0 && Math.abs(gap) < 0.5) embla.scrollTo(embla.selectedScrollSnap(), true)
    }
    const onRelease = () => { engine.scrollBody.useDuration(reduced ? 4 : RELEASE_DURATION).useBaseFriction() }
    embla.on('select', onSelect)
    embla.on('scroll', onScroll)
    embla.on('pointerUp', onRelease)
    onSelect()
    return () => { embla.off('select', onSelect); embla.off('scroll', onScroll); embla.off('pointerUp', onRelease) }
  }, [embla, reduced])

  const prev = useCallback(() => embla?.scrollPrev(), [embla])
  const next = useCallback(() => embla?.scrollNext(), [embla])

  useEffect(() => {
    function onKey(e) {
      if (flyer) { if (e.key === 'Escape') setFlyer(null); return } // the promo lightbox has no Esc handler of its own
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
      stripRef.current?.querySelector(`[data-tab-id="${highlightedTab}"]`)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
    }, 50)
    return () => clearTimeout(t)
  }, [highlightedTab])

  // Each new event starts at the top of the page scroller (the original leaves the scroll where it was).
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0 }, [selected])

  // Warm the viewer's high-res copy for the event on screen once the swipe has settled (idle, low priority).
  useEffect(() => {
    const ev = events[selected]
    if (!ev?.flyer_url) return undefined
    const src = flyerSrc(ev.flyer_url, { w: viewerWidth() })
    const ric = window.requestIdleCallback || ((fn) => setTimeout(fn, 1))
    const cic = window.cancelIdleCallback || clearTimeout
    let id = 0
    const t = setTimeout(() => { id = ric(() => prefetchFlyer(src), { timeout: 3000 }) }, 900)
    return () => { clearTimeout(t); cic(id) }
  }, [events, selected])
  const openFlyer = useCallback((ev, placeholder) => setFlyer({ ev, placeholder }), [])
  const closeFlyer = useCallback(() => setFlyer(null), [])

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

  const saveImage = useCallback(async (ev) => {
    say('Preparing the flyer…')
    const r = await saveFlyer(ev)
    if (r === 'downloaded') say('Flyer saved to your downloads')
    else if (r === 'shared') setNotice('')
    else if (r === 'failed') say('Couldn’t save this flyer')
    else setNotice('')
  }, [say])

  const storyImage = useCallback(async (ev) => {
    say('Making your Story image…')
    const r = await shareStory(ev, { copy: copyText })
    if (r === 'downloaded') say('Story image saved. Post it from your photos')
    else if (r === 'shared') say('Event link copied. Paste it in a link sticker')
    else if (r === 'failed') say('Couldn’t make the Story image')
    else setNotice('')
  }, [say])

  const copyLink = useCallback(async (ev) => {
    const ok = await copyText(buildEventShare(ev, new Date()).copyText)
    say(ok ? 'Link copied. Paste it anywhere' : 'Couldn’t copy the link')
  }, [say])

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
      {/* Vertical scroll is this page scroller (the original's PullToRefresh wrapper), not each slide. The tab strip
          scrolls away with the page, as in the original. The Embla viewport is overflow-hidden only; the track is flex. */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="card-scroll">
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
        <div className="border-t border-border pb-6 sm:pb-12" style={{ scrollSnapAlign: 'start' }}>
          <div className="mx-auto w-full max-w-xl px-2 sm:px-4">
            {/* The original's (empty-titled) header row: it is where the desktop chevrons live. */}
            <div className="mb-2 flex items-center justify-end gap-2 sm:mb-6">
              <button type="button" className={`${arrow} hidden sm:flex`} onClick={prev} disabled={selected === 0} aria-label="Earlier event">‹</button>
              <button type="button" className={`${arrow} hidden sm:flex`} onClick={next} disabled={selected === events.length - 1} aria-label="Later event">›</button>
            </div>
            <div className="overflow-hidden" ref={emblaRef}>
              <div className="flex">
                {events.map((ev, i) => (
                  <div
                    key={ev.id}
                    className="min-w-0 w-full flex-shrink-0 px-1 sm:px-2"
                    role="group"
                    aria-roledescription="slide"
                    aria-label={`${i + 1} of ${events.length}`}
                  >
                    <EventSlide ev={ev} now={now} index={i} total={events.length} eager={Math.abs(i - selected) <= 1} withImage={Math.abs(i - selected) <= 3} selected={i === selected} shareCue={i === selected && !cueSeen} follows={follows} onToggleFollow={toggleOne} onToggleAll={toggleAll} onShare={share} onSaveImage={saveImage} onShareStory={storyImage} onCopyLink={copyLink} onCalendar={addToCalendar} onOpenFlyer={openFlyer} />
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

      {/* Still flyer with no promo / live media: the fast viewer (instant open, pinch, Download). Video / animated flyers
          and events with promo flyers or media: the promo rollout lightbox (plays the video, strip of flyers, Save flyer). */}
      {flyer && (eventMedia(flyer.ev).type === 'image' && !(flyer.ev.media_count > 0)
        ? <FlyerViewer ev={flyer.ev} placeholder={flyer.placeholder} onClose={closeFlyer} onNotice={say} />
        : (
          <div className="fixed inset-0 z-50 flex animate-sheet-in items-center justify-center bg-black/90 p-4 backdrop-blur-sm" onClick={closeFlyer} role="dialog" aria-modal="true" aria-label={`${eventTitle(flyer.ev)} flyer`}>
            <PromoRollout ev={flyer.ev} />
            <button type="button" className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] h-11 w-11 rounded-full bg-raised text-xl" onClick={closeFlyer} aria-label="Close flyer">✕</button>
            <div className="absolute bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-0 right-0 flex justify-center" onClick={(e) => e.stopPropagation()}>
              <SaveFlyerButton ev={flyer.ev} variant="sheet" />
            </div>
          </div>
        ))}
    </section>
  )
}
