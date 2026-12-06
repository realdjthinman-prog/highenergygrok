import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import useEmblaCarousel from 'embla-carousel-react'
import EventSlide from './EventSlide'
import { initialIndex, eventStatus, dateKey, todayKey } from '../lib/eventTime'
import { useFollows, followedOn, nextFollowedIndex } from '../lib/follow'
import { buildEventShare } from '../lib/eventShare'
import { shareLink } from '../lib/share'
import { copyText } from '../lib/clipboard'
import { saveFlyer } from '../lib/shareFlyer'
import { shareStory } from '../lib/storyImage'
import { eventTitle } from '../lib/text'
import { ticketAction } from '../lib/ticketAction'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { loadSavedIds, toggleSaved, withSaved, missingTable } from '../lib/savedEvents'
import { fillProgress, REDUCED_FILL } from '../lib/scrollFill'
import ShareFloat from './ShareFloat'
import TicketSheet from './TicketSheet'
import SignInPanel from './SignInPanel'
import { ShareIcon, CalendarPlusIcon, CalendarCheckIcon, ClapperboardIcon, TicketIcon, CloseIcon } from './Icons'
import { flyerSrc, viewerWidth, prefetchFlyer } from '../lib/flyer'
import MediaViewer from './MediaViewer'
import EventEditSheet from './EventEditSheet'
import TimelineTabs from './TimelineTabs'
import { buildTabs, tabForIndex } from '../lib/timelineTabs'

// One chronological timeline (oldest -> newest). Opens on the live / next event; swipe right for the past.
// Same setup as the original highenergy.app carousel (Embla, no loop, align start, trimSnaps, duration 20, one
// full-width slide at a time) under a Then / date tabs / Now strip.
// Embla's snap is a spring. `duration` only applies to arrow / tab jumps: after a finger release Embla 8 uses its own
// hard-coded speed 25 (slower than 20), so a swipe took ~0.75s to reach the card edge and kept creeping sub-pixels for
// another ~0.5s. We re-apply our own release speed on pointerUp and finish the last half-pixel in one step.
const SNAP_DURATION = 20
const RELEASE_DURATION = 16

export default function EventSwiper({ events, focusId, onEventChanged }) {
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
  const trackRef = useRef(null)
  const [slideH, setSlideH] = useState(0)
  const stripRef = useRef(null)
  const [flyer, setFlyer] = useState(null)
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef(0)
  const follows = useFollows()
  const { user, isAdmin } = useAuth()
  const uid = user?.id || null
  // Owner / admin: the Edit sheet for one event (see EventEditSheet). The database re-checks every save.
  const [editing, setEditing] = useState(null)
  const openEdit = useCallback((ev) => setEditing(ev), [])
  const closeEdit = useCallback(() => setEditing(null), [])
  const editChanged = useCallback((next) => { setEditing(next); onEventChanged?.(next) }, [onEventChanged])
  // The occurrence on screen (a series card can step to another date); the floating actions act on it.
  const [activeEv, setActiveEv] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [shareMounted, setShareMounted] = useState(false)
  const [ticketOpen, setTicketOpen] = useState(false)
  const ticketBtnRef = useRef(null)
  const navigate = useNavigate()
  const actionsRef = useRef(null)
  const shareBtnRef = useRef(null)
  const [signInFor, setSignInFor] = useState(null)
  const [saved, setSaved] = useState(() => new Set())
  useEffect(() => {
    if (!uid) { setSaved(new Set()); return undefined }
    let live = true
    loadSavedIds(supabase, uid).then(({ ids }) => { if (live) setSaved(ids) })
    return () => { live = false }
  }, [uid])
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
      if (flyer || editing) return // the media viewer / edit sheet own the keys (Esc, arrows) while open
      const tag = (e.target?.tagName || '').toLowerCase()
      if (['input', 'textarea', 'select'].includes(tag) || e.target?.isContentEditable) return
      if (e.key === 'ArrowLeft') { e.preventDefault(); prev() }
      if (e.key === 'ArrowRight') { e.preventDefault(); next() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [prev, next, flyer, editing])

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

  // The carousel is as tall as the card on screen (not the tallest of ~280 cards), so scrolling stops right after
  // its description clears the floating actions instead of running on into empty space.
  useEffect(() => {
    const el = trackRef.current?.children[selected]
    if (!el) return undefined
    const set = () => setSlideH(el.offsetHeight)
    set()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => ro.disconnect()
  }, [selected, events])

  // Each new event starts at the top of the page scroller (the original leaves the scroll where it was).
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; setMenuOpen(false); setShareMounted(false); setTicketOpen(false) }, [selected])

  // The action pills fill in with the card's scroll: one passive, rAF-throttled listener writes --fill (0..1) on the bar,
  // CSS does the rest (index.css .fill-pill), so scrolling never re-renders React. The one page scroller is reset and
  // re-measured for every card (its height follows the card on screen), so each card has its own 0..1 progress.
  // Reduced motion: a fixed mid state, no listener.
  const hasActions = !!(activeEv || cur)
  useEffect(() => {
    const sc = scrollRef.current
    const bar = actionsRef.current
    if (!sc || !bar) return undefined
    if (reduced) { bar.style.setProperty('--fill', String(REDUCED_FILL)); return undefined }
    let raf = 0
    const paint = () => { raf = 0; bar.style.setProperty('--fill', fillProgress(sc.scrollTop, sc.scrollHeight, sc.clientHeight).toFixed(3)) }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(paint) }
    paint()
    sc.addEventListener('scroll', onScroll, { passive: true })
    return () => { sc.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf) }
  }, [reduced, selected, slideH, hasActions])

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
  const reportActive = useCallback((ev, index) => setActiveEv({ ev, index }), [])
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
    say(ok ? 'Copied' : 'Couldn’t copy the link')
  }, [say])

  // Calendar = save the event to the user's own in-app calendar (user_calendar_entries), not an .ics file.
  // Signed out: a sign-in prompt that comes back to this event. Optimistic, rolled back on error.
  const toggleCalendar = useCallback(async (ev) => {
    if (!uid) { setSignInFor(ev); return }
    const was = saved.has(ev.id)
    setSaved(s => withSaved(s, ev.id, !was))
    const r = await toggleSaved(supabase, { userId: uid, eventId: ev.id, saved: was })
    if (r.error) {
      setSaved(s => withSaved(s, ev.id, was))
      say(missingTable(r.error) ? 'Saving events isn’t switched on yet' : 'Couldn’t update your calendar')
      return
    }
    say(was ? 'Removed from your calendar' : 'Saved to your calendar')
  }, [uid, saved, say])

  // The floating bar acts on the occurrence on screen (falls back to the selected event until the slide reports in).
  const actEv = activeEv && activeEv.index === selected ? activeEv.ev : cur
  const actUpcoming = actEv ? eventStatus(actEv, now) !== 'past' : false
  const actSaved = actEv ? saved.has(actEv.id) : false
  const actTicket = actEv ? ticketAction(actEv, typeof window !== 'undefined' ? window.location.origin : '') : { show: false, label: '', mode: 'noop', tiers: [], link: { kind: 'none' } }
  const pill = 'fill-pill pointer-events-auto relative flex h-14 min-w-0 flex-1 items-center justify-center rounded-2xl border transition-transform active:scale-[0.97]'
  const pillGold = '!border-primary/50 !bg-primary/40 !text-primary' // calendar saved
  const closeShare = useCallback(() => setMenuOpen(false), [])
  const onShareExited = useCallback(() => setShareMounted(false), [])
  const toggleShare = useCallback(() => {
    markCueSeen()
    setTicketOpen(false)
    if (menuOpen) setMenuOpen(false)
    else { setShareMounted(true); setMenuOpen(true) }
  }, [markCueSeen, menuOpen])

  const closeTickets = useCallback(() => setTicketOpen(false), [])
  const goTicketLink = useCallback((link) => {
    if (link?.kind === 'internal' && link.path) navigate(link.path)
    else if (link?.kind === 'external' && link.href) window.open(link.href, '_blank', 'noopener,noreferrer')
  }, [navigate])
  const onTickets = useCallback(() => {
    if (actTicket.mode === 'sheet') { setMenuOpen(false); setShareMounted(false); setTicketOpen(o => !o) }
    else if (actTicket.mode === 'link') goTicketLink(actTicket.link)
  }, [actTicket, goTicketLink])

  const jumpFollowed = useCallback(() => {
    const i = nextFollowedIndex(events, follows.keys, selected, eventStatus, new Date())
    if (i >= 0) embla?.scrollTo(i)
  }, [events, follows.keys, selected, embla])

  return (
    <section aria-roledescription="carousel" aria-label="Events in date order" className="relative flex h-full min-h-0 flex-col" style={{ '--actions-h': '76px' }}>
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
        <div className="border-t border-border pb-[calc(var(--actions-h)+1.25rem)]" style={{ scrollSnapAlign: 'start' }} data-testid="card-scroll-content">
          <div className="mx-auto w-full max-w-xl px-2 sm:px-4">
            {/* The original's (empty-titled) header row: it is where the desktop chevrons live. */}
            <div className="mb-2 flex items-center justify-end gap-2 sm:mb-6">
              <button type="button" className={`${arrow} hidden sm:flex`} onClick={prev} disabled={selected === 0} aria-label="Earlier event">‹</button>
              <button type="button" className={`${arrow} hidden sm:flex`} onClick={next} disabled={selected === events.length - 1} aria-label="Later event">›</button>
            </div>
            <div className="overflow-hidden transition-[height] duration-200" ref={emblaRef} style={slideH ? { height: slideH } : undefined}>
              <div className="flex items-start" ref={trackRef}>
                {events.map((ev, i) => (
                  <div
                    key={ev.id}
                    className="min-w-0 w-full flex-shrink-0 px-1 sm:px-2"
                    role="group"
                    aria-roledescription="slide"
                    aria-label={`${i + 1} of ${events.length}`}
                  >
                    <EventSlide ev={ev} now={now} index={i} total={events.length} eager={Math.abs(i - selected) <= 1} withImage={Math.abs(i - selected) <= 3} selected={i === selected} follows={follows} onToggleFollow={toggleOne} onToggleAll={toggleAll} onOpenFlyer={openFlyer} onActive={reportActive} userId={uid} isAdmin={isAdmin} onEdit={openEdit} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Floating actions for the card on screen: icon-only, 56px frosted pills hovering just above the tab bar (no solid
          band). The card scrolls up behind them; the page's bottom padding lets its last line clear them. */}
      {actEv && shareMounted && (
        <div className="share-hit" onClick={closeShare} aria-hidden="true" data-testid="share-dim" />
      )}
      {actEv && (
        <div ref={actionsRef} className={`pointer-events-none absolute inset-x-0 bottom-0 px-3.5 py-2.5 ${shareMounted || ticketOpen ? 'z-50' : 'z-30'}`} data-testid="card-actions">
          {shareMounted && <div className={`share-shade ${menuOpen ? '' : 'is-off'}`} aria-hidden="true" data-testid="share-shade" />}
          <div className="mx-auto flex w-full max-w-xl gap-2.5" role="group" aria-label={`Actions for ${eventTitle(actEv)}`}
            onClickCapture={(e) => {
              if (menuOpen && !e.target.closest?.('[data-share-wrap]')) closeShare()
              if (ticketOpen && !e.target.closest?.('[data-ticket-wrap]')) closeTickets()
            }}>
            <div className="relative flex min-w-0 flex-1" data-share-wrap="">
              <button ref={shareBtnRef} type="button" onPointerDown={(e) => { if (!menuOpen) e.preventDefault() }} onClick={toggleShare} aria-expanded={menuOpen} aria-controls={shareMounted ? 'share-float' : undefined} aria-label="Share" data-testid="share-bar"
                className={`${pill} fill-pill-gold w-full ${shareMounted ? 'fill-pill-open' : ''} ${!cueSeen ? 'anim-share-cue' : ''}`}>
                <ShareIcon width="28" height="28" />
              </button>
              {shareMounted && (
                <ShareFloat
                  open={menuOpen}
                  hasFlyer={!!actEv.flyer_url}
                  originRef={shareBtnRef}
                  onFriend={() => share(actEv)}
                  onStory={() => storyImage(actEv)}
                  onSave={() => saveImage(actEv)}
                  onCopy={() => copyLink(actEv)}
                  onClose={closeShare}
                  onExited={onShareExited}
                  returnFocusRef={shareBtnRef}
                />
              )}
            </div>
            {actUpcoming ? (
              <button type="button" onClick={() => toggleCalendar(actEv)} aria-pressed={actSaved} aria-label={actSaved ? 'Saved to your calendar' : 'Save to your calendar'} data-testid="rail-calendar"
                className={`${pill} action-side ${actSaved ? pillGold : ''} ${shareMounted ? 'share-recess' : ''}`}>
                {actSaved ? <CalendarCheckIcon width="28" height="28" /> : <CalendarPlusIcon width="28" height="28" />}
              </button>
            ) : (
              <Link to={`/events/${encodeURIComponent(actEv.id)}/recap`} aria-label="Recap" data-testid="rail-recap" className={`${pill} action-side ${shareMounted ? 'share-recess' : ''}`}>
                <ClapperboardIcon width="28" height="28" />
              </Link>
            )}
            {actUpcoming && actTicket.show && (() => {
              const label = actTicket.label
              const aria = label ? `Tickets, ${label}` : 'Tickets'
              const icon = label ? 22 : 28
              const cls = `${pill} action-side gap-1 px-1.5 ${ticketOpen ? 'fill-pill-open' : ''} ${shareMounted ? 'share-recess' : ''}`
              const inner = <>
                <TicketIcon width={icon} height={icon} />
                {label ? <span className="max-w-[4.25rem] truncate text-[13px] font-semibold tabular-nums leading-none tracking-tight" data-testid="ticket-price">{label}</span> : null}
              </>
              const isInternal = actTicket.mode === 'link' && actTicket.link.kind === 'internal'
              const isExternal = actTicket.mode === 'link' && actTicket.link.kind === 'external'
              return (
                <div className="relative flex min-w-0 flex-1" data-ticket-wrap="">
                  {isInternal ? (
                    <Link to={actTicket.link.path} aria-label={aria} data-testid="rail-tickets" className={cls}>{inner}</Link>
                  ) : isExternal ? (
                    <a href={actTicket.link.href} target="_blank" rel="noopener noreferrer" aria-label={aria} data-testid="rail-tickets" className={cls}>{inner}</a>
                  ) : (
                    <button type="button" ref={ticketBtnRef} onClick={onTickets} aria-expanded={actTicket.mode === 'sheet' ? ticketOpen : undefined} aria-controls={ticketOpen ? 'ticket-sheet' : undefined} aria-label={aria} data-testid="rail-tickets" className={cls}>{inner}</button>
                  )}
                  {ticketOpen && actTicket.mode === 'sheet' && (
                    <TicketSheet tiers={actTicket.tiers} link={actTicket.link} onClose={closeTickets} returnFocusRef={ticketBtnRef} />
                  )}
                </div>
              )
            })()}
          </div>
        </div>
      )}

      {signInFor && createPortal(
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={() => setSignInFor(null)} role="dialog" aria-modal="true" aria-label="Sign in to save events" data-testid="calendar-signin">
          <div className="relative max-h-[90dvh] w-full max-w-md animate-sheet-in overflow-y-auto rounded-t-2xl pb-[env(safe-area-inset-bottom)]" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => setSignInFor(null)} aria-label="Close" className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center text-muted-foreground"><CloseIcon width="18" height="18" /></button>
            <SignInPanel next={`/?focus=${encodeURIComponent(signInFor.id)}`} title="Sign in to save events" blurb="Saved events go to your own calendar in High Energy." />
          </div>
        </div>,
        document.body,
      )}

      {notice && createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar)+76px+0.5rem)] z-40 flex justify-center px-4" role="status" data-testid="notice">
          <span className="animate-sheet-in rounded-full bg-surface/95 px-4 py-2 text-sm ring-1 ring-white/15 backdrop-blur-xl">{notice}</span>
        </div>,
        document.body,
      )}

      {/* One viewer for every flyer: the main flyer first, then the event's approved extra flyers and promo / live /
          recap media (swipe), each with one Save. */}
      {flyer && <MediaViewer ev={flyer.ev} placeholder={flyer.placeholder} onClose={closeFlyer} />}

      {editing && <EventEditSheet ev={editing} onClose={closeEdit} onChanged={editChanged} />}
    </section>
  )
}
