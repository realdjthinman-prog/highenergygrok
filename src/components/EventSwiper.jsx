import { verifiedForCards } from '../lib/rolesApi'
import { startTransition, useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import useEmblaCarousel from 'embla-carousel-react'
import EventSlide from './EventSlide'
import { initialIndex, eventStatus, cardDateLine } from '../lib/eventTime'
import { useFollows } from '../lib/follow'
import { buildEventShare } from '../lib/eventShare'
import { shareLink } from '../lib/share'
import { copyText } from '../lib/clipboard'
import { saveFlyer } from '../lib/shareFlyer'
import { eventTitle, calmTitle } from '../lib/text'
import { ticketAction } from '../lib/ticketAction'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { missingTable } from '../lib/savedEvents'
import { savedStore, useSaved } from '../lib/savedStore'
import { showToast } from '../lib/toast'
import { fillProgress, REDUCED_FILL, headingFade } from '../lib/scrollFill'
import ShareSheet from './ShareSheet'
import StoryShareSheet from './StoryShareSheet'
import QrCodeSheet from './QrCodeSheet'
import { canGetEventQr, eventLink } from '../lib/shareSource'
import { slugTitle } from '../lib/shareFlyer'
import { canManageEvent } from '../lib/eventPerms'
import { useOwnedIds } from '../lib/ownedEvents'
import { shareSelection, useShareStatus, toShareItem } from '../lib/shareStore'
import { shareBlock } from '../lib/socialShare'
import TicketSheet from './TicketSheet'
import TicketCodeChip from './TicketCodeChip'
import ReserveSheet from './ReserveSheet'
import TierPickerSheet from './tix/TierPickerSheet'
import { engineOn } from '../lib/ticketApi'
import { useMyTickets } from '../lib/myTicketsStore'
import { heldFor, paidFor } from '../lib/rsvp'
import { pillAnimDisabled, pillAnimFor } from '../lib/dealPill'
import SignInSheet from './SignInSheet'
import { ShareIcon, CalendarPlusIcon, CalendarCheckIcon, ClapperboardIcon, TicketIcon, CheckIcon, CardIcon } from './Icons'
import { flyerSrc, viewerWidth, prefetchFlyer } from '../lib/flyer'
import { shareOnWhatsApp } from '../lib/whatsappShare'
import MediaViewer from './MediaViewer'
import EventEditSheet from './EventEditSheet'
import { setCurrentEvent } from '../lib/currentEvent'
import StickyHeadingBar from './StickyHeadingBar'
import { buildTabs } from '../lib/timelineTabs'
import { FEED_SNAP_DURATION as SNAP_DURATION, FEED_RELEASE_DURATION as RELEASE_DURATION } from '../lib/swipeFeel'

// One chronological timeline (oldest -> newest). Opens on the live / next event; swipe right for the past.
// Same setup as the original highenergy.app carousel (Embla, no loop, align start, trimSnaps, one full-width
// slide at a time). Embla's snap is a spring. `duration` only applies to arrow / heading jumps; after a finger
// release Embla 8 uses its own hard-coded speed 25. We used to force 16 on release, which felt rigid. 30 is a
// touch softer than that default so the card eases into place; the last half-pixel still snaps in one step so
// text does not creep.

const NO_VERIFIED = { people: new Set() }

export default function EventSwiper({ events, focusId, onEventChanged, matchNotes = null }) {
  const [now, setNow] = useState(() => new Date())
  const [home] = useState(() => {
    const f = focusId ? events.findIndex(e => e.id === focusId) : -1
    return f >= 0 ? f : initialIndex(events)
  })
  // Reduced-motion users get a near-instant snap instead of the slide animation.
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const [emblaRef, embla] = useEmblaCarousel({
    loop: false,
    align: 'start',
    containScroll: 'trimSnaps',
    slidesToScroll: 1,
    skipSnaps: false,
    dragFree: false,
    duration: reduced ? 4 : SNAP_DURATION,
    startIndex: home,
  })
  const [selected, setSelected] = useState(home)
  const scrollRef = useRef(null)
  const trackRef = useRef(null)
  const [slideH, setSlideH] = useState(0)
  // The viewport is as tall as the card on screen, and eases between two cards' heights as you drag between them
  // (written straight to the element, never through React state). Without this the height popped by up to ~90px the
  // moment you let go, and the incoming card was clipped at the old card's height while it slid in.
  const viewportRef = useRef(null)
  const heightsRef = useRef(new Map())
  const lastH = useRef(0)
  const setViewport = useCallback((node) => { viewportRef.current = node; emblaRef(node) }, [emblaRef])
  const [flyer, setFlyer] = useState(null)
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef(0)
  const follows = useFollows()
  // Verified promoters / venues on this page of cards: ONE batched lookup per events list, never per card.
  const [verified, setVerified] = useState(NO_VERIFIED)
  useEffect(() => { let live = true; verifiedForCards(events).then(v => { if (live) setVerified(v) }, () => {}); return () => { live = false } }, [events])
  const { user, isAdmin, canCreate } = useAuth()
  const uid = user?.id || null
  const owned = useOwnedIds()
  const shareStatus = useShareStatus(!!uid && canCreate)
  // My reservations (signed in): an event I hold tickets for shows the booked pill instead of the gold deal pill.
  const myTickets = useMyTickets(uid)
  // Owner / admin: the Edit sheet for one event (see EventEditSheet). The database re-checks every save.
  const [editing, setEditing] = useState(null)
  const openEdit = useCallback((ev) => setEditing(ev), [])
  const closeEdit = useCallback(() => setEditing(null), [])
  const editChanged = useCallback((next) => { setEditing(next); onEventChanged?.(next) }, [onEventChanged])
  // The occurrence on screen (a series card can step to another date); the floating actions act on it.
  const [activeEv, setActiveEv] = useState(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [storyOpen, setStoryOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [ticketOpen, setTicketOpen] = useState(false)
  // The compact reserve sheet (RSVP pill). ?reserve=1 (the old /reserve/:id link, e.g. after signing in) opens it too.
  const [reserveOpen, setReserveOpen] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const ticketBtnRef = useRef(null)
  const navigate = useNavigate()
  const actionsRef = useRef(null)
  const headingRef = useRef(null)
  const shareBtnRef = useRef(null)
  // Saved events: one app-wide store (device when signed out, user_calendar_entries when signed in; see savedStore).
  const { ids: saved } = useSaved()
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

  // The carousel is as tall as the card on screen (not the tallest of ~280 cards), so scrolling stops right after
  // its description clears the floating actions instead of running on into empty space.
  // The height is written at most a few times per swipe, NEVER per animation frame: it used to be re-eased on every Embla
  // 'scroll' tick, and each write re-laid-out and repainted the whole 250-slide track (the swipe stutter). Now: at the
  // finger-down / when the target changes it grows to the tallest of the cards that can slide in (nothing is clipped, and the
  // extra strip under a shorter card is just page background), and once the spring has settled it shrinks to the card on screen.
  const movingRef = useRef(false)
  const fromRef = useRef(home)
  const applyHeight = useCallback(() => {
    const vp = viewportRef.current
    const hs = heightsRef.current
    if (!vp || !embla) return
    const at = embla.selectedScrollSnap()
    let h = hs.get(at)
    if (!h) return
    if (movingRef.current) for (const i of [fromRef.current, at - 1, at + 1]) { const v = hs.get(i); if (v && v > h) h = v }
    if (h !== lastH.current) { lastH.current = h; vp.style.height = `${h}px` }
  }, [embla])

  useEffect(() => {
    if (!embla) return
    const engine = embla.internalEngine()
    // Do not update React mid-drag or mid-spring (heading, video, pills, accent sampling, the next flyers' images). The
    // re-render is a long task: committed while the flyer was still gliding it froze rAF for ~40ms+ on a phone, Embla then ran
    // its fixed 60Hz steps back to back (catch-up) and the flyer jolted and crept back ~1px: the "shimmy". So the new
    // selection is committed only once the flyer has all but landed (< 3px left, or settle), when nothing visible is moving.
    const applySelect = () => { pending = false; startTransition(() => setSelected(embla.selectedScrollSnap())) }
    let pending = false
    let dir = 0 // which way the spring is travelling to the snap, to catch an overshoot
    const toTop = () => { if (scrollRef.current) scrollRef.current.scrollTop = 0 } // the new card starts at its top, now, not at the end
    const onSelect = () => { dir = 0; movingRef.current = true; applyHeight(); if (!engine.dragHandler.pointerDown()) { pending = true; toTop() } }
    let tail = 0
    // A vertical scroll of the card also lands on the carousel, and Embla reports it as pointerDown. Growing the viewport
    // there made the scroll range longer while the finger was down; when it shrank again after the finger lifted, a card
    // scrolled to its end had its scrollTop clamped and the flyer jumped. So only grow once the finger is clearly moving
    // sideways (a swipe), never for an up/down scroll or a tap.
    const vpNode = viewportRef.current
    let touch = null
    const onTouchStart = (e) => { const t = e.touches?.[0]; touch = t ? { x: t.clientX, y: t.clientY } : null }
    const onTouchMove = (e) => {
      if (!touch || movingRef.current) return
      const t = e.touches?.[0]
      if (!t) return
      const dx = Math.abs(t.clientX - touch.x), dy = Math.abs(t.clientY - touch.y)
      if (dx >= 6 && dx > dy) { movingRef.current = true; applyHeight() }
    }
    // Mouse drags on desktop: same rule, only a sideways drag grows the viewport.
    const onPointerDown = (e) => { if (e.pointerType !== 'touch') touch = { x: e.clientX, y: e.clientY } }
    const onPointerMove = (e) => {
      if (e.pointerType === 'touch' || !touch || movingRef.current || !(e.buttons & 1)) return
      const dx = Math.abs(e.clientX - touch.x), dy = Math.abs(e.clientY - touch.y)
      if (dx >= 6 && dx > dy) { movingRef.current = true; applyHeight() }
    }
    vpNode?.addEventListener('touchstart', onTouchStart, { passive: true })
    vpNode?.addEventListener('touchmove', onTouchMove, { passive: true })
    vpNode?.addEventListener('pointerdown', onPointerDown, { passive: true })
    vpNode?.addEventListener('pointermove', onPointerMove, { passive: true })
    const onDown = () => { clearTimeout(tail); dir = 0; fromRef.current = embla.selectedScrollSnap() }
    const onSettle = () => { clearTimeout(tail); dir = 0; movingRef.current = false; fromRef.current = embla.selectedScrollSnap(); applySelect(); applyHeight() }
    // Land exactly: finish the spring's sub-pixel tail in one step (no visible creep or blurry text on fractional offsets), and
    // if the spring ever crosses the snap (release speed, or a frame-drop catch-up) put it on the snap instead of bouncing back.
    const onScroll = () => {
      if (engine.dragHandler.pointerDown()) return
      const gap = engine.target.get() - engine.location.get()
      if (gap === 0) return
      const g = Math.abs(gap)
      if (!dir && g > 1) dir = Math.sign(gap)
      if (pending && g < 3) applySelect()
      if (g < 0.5 || g < Math.abs(engine.scrollBody.velocity()) || (dir && Math.sign(gap) !== dir)) { dir = 0; embla.scrollTo(embla.selectedScrollSnap(), true) }
    }
    const onRelease = () => {
      engine.scrollBody.useDuration(reduced ? 4 : RELEASE_DURATION).useBaseFriction()
      dir = 0; pending = true
      clearTimeout(tail); tail = setTimeout(onSettle, 1400) // a tap with no drag may never emit 'settle'
    }
    embla.on('pointerDown', onDown)
    embla.on('select', onSelect)
    embla.on('settle', onSettle)
    embla.on('scroll', onScroll)
    embla.on('pointerUp', onRelease)
    applySelect()
    return () => {
      clearTimeout(tail)
      embla.off('pointerDown', onDown)
      embla.off('select', onSelect)
      embla.off('settle', onSettle)
      embla.off('scroll', onScroll)
      embla.off('pointerUp', onRelease)
      vpNode?.removeEventListener('touchstart', onTouchStart)
      vpNode?.removeEventListener('touchmove', onTouchMove)
      vpNode?.removeEventListener('pointerdown', onPointerDown)
      vpNode?.removeEventListener('pointermove', onPointerMove)
    }
  }, [embla, reduced, applyHeight])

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
  const tabs = useMemo(() => buildTabs(events, now), [events, now])

  // The pinned heading follows the event on screen (same groups and labels as the old TimelineTabs).

  // The carousel is as tall as the card on screen (not the tallest of ~280 cards), so scrolling stops right after
  // its description clears the floating actions instead of running on into empty space.

  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track || !embla) return undefined
    const hs = heightsRef.current
    const slides = [...track.children]
    const from = Math.max(0, selected - 2), to = Math.min(slides.length - 1, selected + 2)
    for (let i = from; i <= to; i++) hs.set(i, slides[i].offsetHeight)
    setSlideH(hs.get(selected) || 0)
    applyHeight()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) { const i = slides.indexOf(e.target); if (i >= 0) hs.set(i, e.target.offsetHeight) }
      setSlideH(hs.get(selected) || 0)
      applyHeight()
    })
    for (let i = from; i <= to; i++) ro.observe(slides[i])
    return () => ro.disconnect()
  }, [selected, events, embla, applyHeight])

  // Each new event starts at the top of the page scroller (the original leaves the scroll where it was).
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; setShareOpen(false); setTicketOpen(false) }, [selected])

  // One passive, rAF-throttled listener writes --fill (0..1) on the action bar and --heading-fade (1..0) on the
  // floating heading, so scrolling never re-renders React. The pills fill in over the whole scroll; the heading,
  // chevrons and top-edge wash fade out over the first 120px (or the whole range on a short card). Reduced motion:
  // pills stay at a fixed mid fill; the heading snaps hidden once you have scrolled a little, with no interpolation.
  const hasActions = !!(activeEv || cur)
  useEffect(() => {
    const sc = scrollRef.current
    const bar = actionsRef.current
    const heading = headingRef.current
    if (!sc || (!bar && !heading)) return undefined
    let raf = 0
    const paint = () => {
      raf = 0
      if (bar) bar.style.setProperty('--fill', (reduced ? REDUCED_FILL : fillProgress(sc.scrollTop, sc.scrollHeight, sc.clientHeight)).toFixed(3))
      if (heading) {
        const fade = headingFade(sc.scrollTop, sc.scrollHeight, sc.clientHeight, { reduced })
        heading.style.setProperty('--heading-fade', fade.toFixed(3))
        heading.classList.toggle('is-faded', fade <= 0)
      }
    }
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

  // WhatsApp: the event's name, date, venue and link in one message; WhatsApp builds the picture card from the link.
  // Called straight from the tap, so the new tab opens before any await (pop-up blockers allow it).
  const whatsApp = useCallback(async (ev) => {
    markCueSeen()
    const r = await shareOnWhatsApp([ev])
    if (r === 'copied') say('WhatsApp didn’t open. The message is copied; paste it in WhatsApp')
    else if (r === 'blocked' || r === 'empty') say('Couldn’t open WhatsApp. Allow pop-ups and try again')
  }, [markCueSeen, say])

  const copyLink = useCallback(async (ev) => {
    const ok = await copyText(buildEventShare(ev, new Date()).copyText)
    say(ok ? 'Copied' : 'Couldn’t copy the link')
  }, [say])

  // Calendar = save the event to the user's own in-app calendar (My calendar), not an .ics file. Optimistic.
  // Signed out it saves on this device and offers sign-in to sync (no blocking sign-in sheet).
  const toggleCalendar = useCallback(async (ev) => {
    const r = await savedStore.toggle(supabase, ev.id)
    if (r.error) { say(missingTable(r.error) ? 'Saving events isn’t switched on yet' : 'Couldn’t update your calendar'); return }
    if (r.saved && r.where === 'local' && !uid) {
      showToast({ text: 'Saved on this phone', actionLabel: 'Sign in to sync', onAction: () => navigate(`/signin?next=${encodeURIComponent('/me/calendar')}`), ms: 4500 })
      return
    }
    say(r.saved ? 'Saved to your calendar' : 'Removed from your calendar')
  }, [uid, say, navigate])

  // The floating bar acts on the occurrence on screen (falls back to the selected event until the slide reports in).
  const actEv = activeEv && activeEv.index === selected ? activeEv.ev : cur
  useEffect(() => { setCurrentEvent(actEv, openEdit); return () => setCurrentEvent(null, null) }, [actEv, openEdit])
  const actUpcoming = actEv ? eventStatus(actEv, now) !== 'past' : false
  const actSaved = actEv ? saved.has(actEv.id) : false
  const actTicket = actEv ? ticketAction(actEv, typeof window !== 'undefined' ? window.location.origin : '') : { show: false, label: '', mode: 'noop', tiers: [], link: { kind: 'none' } }
  const pill = 'fill-pill pointer-events-auto relative flex h-14 min-w-0 flex-1 items-center justify-center rounded-2xl border transition-transform active:scale-[0.97]'
  const pillGold = '!border-primary/50 !bg-primary/40 !text-primary' // calendar saved
  const closeShare = useCallback(() => setShareOpen(false), [])
  const openShare = useCallback(() => { markCueSeen(); setTicketOpen(false); setShareOpen(true) }, [markCueSeen])

  const closeTickets = useCallback(() => setTicketOpen(false), [])
  // RSVP pill: signed in -> the compact sheet over the card; signed out -> sign in, which comes back to /reserve/:id and on to
  // this card with the sheet open (?reserve=1).
  const rsvpQuery = searchParams.get('reserve') === '1'
  const pillAnimOff = pillAnimDisabled(`?${searchParams.toString()}`)   // ?pillAnim=off for tests / debugging
  const openReserve = useCallback(() => {
    setShareOpen(false); setTicketOpen(false)
    if (!user) { setSignInOpen(true); return }
    setReserveOpen(true)
  }, [user, actEv, navigate])
  // Signed-out tap on the deal pill: a sign-in bottom sheet over the card instead of the RequireAuth page; once signed in,
  // the reserve sheet opens straight away. Save is unchanged: signed out it saves on this phone (no sign-in).
  const [signInOpen, setSignInOpen] = useState(false)
  const closeSignIn = useCallback(() => setSignInOpen(false), [])
  const closeReserve = useCallback(() => {
    setReserveOpen(false)
    if (searchParams.get('reserve')) { const next = new URLSearchParams(searchParams); next.delete('reserve'); setSearchParams(next, { replace: true }) }
  }, [searchParams, setSearchParams])
  useEffect(() => {
    if (rsvpQuery && user && actEv && actTicket.rsvp) setReserveOpen(true)
  }, [rsvpQuery, user, actEv, actTicket.rsvp])
  useEffect(() => {
    if (!user || !signInOpen) return
    setSignInOpen(false)
    if (actEv && actTicket.rsvp) setReserveOpen(true)
  }, [user, signInOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  const goTicketLink = useCallback((link) => {
    if (link?.kind === 'internal' && link.path) navigate(link.path)
    else if (link?.kind === 'external' && link.href) window.open(link.href, '_blank', 'noopener,noreferrer')
  }, [navigate])
  const onTickets = useCallback(() => {
    if (actTicket.mode === 'sheet') { setShareOpen(false); setTicketOpen(o => !o) }
    else if (actTicket.mode === 'link') goTicketLink(actTicket.link)
  }, [actTicket, goTicketLink])

  return (
    <section aria-roledescription="carousel" aria-label="Events in date order" className="relative flex h-full min-h-0 flex-col" style={{ '--actions-h': '76px' }}>
      {/* Heading title + chevrons float over the flyer (no reserved bar). Vertical scroll is this page
          scroller; the Embla viewport is overflow-hidden only; the track is flex. A swipe still moves one
          flyer; the arrows jump a whole heading. */}
      {/* Phones: the date-group label and its heading arrows are gone; the groups live in the filter sheet (top-left). Desktop keeps the heading bar. */}
      <div className="hidden md:contents">
      <StickyHeadingBar
        ref={headingRef}
        ev={actEv}
        now={now}
        tabs={tabs}
        selectedIndex={selected}
        onPrev={(t) => embla?.scrollTo(t.first)}
        onNext={(t) => embla?.scrollTo(t.first)}
      />
      </div>
      <div ref={scrollRef} className="card-scroll min-h-0 flex-1 overflow-y-auto" data-testid="card-scroll">
        <p className="sr-only" aria-live="polite">{curStatus === 'past' ? 'Earlier' : curStatus === 'live' ? 'Happening now' : 'Coming up'}, event {selected + 1} of {events.length}</p>
        <div className="pb-[calc(var(--actions-h)+1.25rem)]" style={{ scrollSnapAlign: 'start' }} data-testid="card-scroll-content">
          <div className="mx-auto w-full max-w-xl px-0 sm:px-4">
            {/* Desktop-only earlier/later chevrons. Hidden on phones so they don't add space above the flyer. */}
            <div className="mb-0 hidden items-center justify-end gap-2 sm:mb-6 sm:flex">
              <button type="button" className={arrow} onClick={prev} disabled={selected === 0} aria-label="Earlier event">‹</button>
              <button type="button" className={arrow} onClick={next} disabled={selected === events.length - 1} aria-label="Later event">›</button>
            </div>
            <div className="embla-viewport overflow-hidden" ref={setViewport}>
              <div className="embla-track flex items-start" ref={trackRef} data-testid="embla-track">
                {events.map((ev, i) => (
                  <div
                    key={ev.id}
                    className="min-w-0 w-full flex-shrink-0 px-0 sm:px-2"
                    role="group"
                    aria-roledescription="slide"
                    aria-label={`${i + 1} of ${events.length}`}
                  >
                    <EventSlide ev={ev} matchNote={matchNotes?.[ev.id] || null} now={now} index={i} total={events.length} eager={Math.abs(i - selected) <= 1} withImage={Math.abs(i - selected) <= 3} selected={i === selected} follows={follows} onToggleFollow={toggleOne} onToggleAll={toggleAll} onOpenFlyer={openFlyer} onActive={reportActive} verified={verified} userId={uid} isAdmin={isAdmin} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Floating actions for the card on screen: icon-only, 56px frosted pills hovering just above the tab bar (no solid
          band). The card scrolls up behind them; the page's bottom padding lets its last line clear them. */}
      {actEv && (
        <div ref={actionsRef} className={`pointer-events-none absolute inset-x-0 bottom-0 px-3.5 py-2.5 ${ticketOpen ? 'z-50' : 'z-30'}`} data-testid="card-actions">
          <div className="mx-auto flex w-full max-w-xl gap-2.5" role="group" aria-label={`Actions for ${eventTitle(actEv)}`}
            onClickCapture={(e) => {
              if (ticketOpen && !e.target.closest?.('[data-ticket-wrap]')) closeTickets()
            }}>
            <div className={`relative flex min-w-0 ${actUpcoming && actTicket.show && (actTicket.pillText || '').length > 16 ? 'flex-[0.8]' : 'flex-1'}`} data-share-wrap="">
              <button ref={shareBtnRef} type="button" onClick={openShare} aria-haspopup="dialog" aria-expanded={shareOpen} aria-label="Share" data-testid="share-bar"
                className={`${pill} fill-pill-gold w-full ${!cueSeen ? 'anim-share-cue' : ''}`}>
                <ShareIcon width="28" height="28" />
              </button>
            </div>
            {actUpcoming ? (
              <button type="button" onClick={() => toggleCalendar(actEv)} aria-pressed={actSaved} aria-label={actSaved ? 'Saved to your calendar' : 'Save to your calendar'} data-testid="rail-calendar"
                className={`${pill} action-side ${actSaved ? pillGold : ''}`}>
                {actSaved ? <CalendarCheckIcon width="28" height="28" /> : <CalendarPlusIcon width="28" height="28" />}
              </button>
            ) : (
              <Link to={`/events/${encodeURIComponent(actEv.id)}/recap`} aria-label="Recap" data-testid="rail-recap" className={`${pill} action-side`}>
                <ClapperboardIcon width="28" height="28" />
              </Link>
            )}
            {actUpcoming && actTicket.show && (() => {
              const isRsvp = actTicket.mode === 'rsvp'
              // Booked: I hold n tickets for this event. A check with a soft glow (no gold shimmer / flip); tapping still opens the
              // reserve sheet, which adds another ticket.
              const booked = isRsvp && user ? heldFor(myTickets.list, actEv.id) : 0
              if (booked > 0) {
                const paid = paidFor(myTickets.list, actEv.id)
                return (
                  <div className="relative flex min-w-0 flex-1" data-ticket-wrap="">
                    <button type="button" onClick={openReserve} aria-haspopup="dialog" aria-label={`${booked === 1 ? 'Booked, 1 ticket' : `Booked, ${booked} tickets`}${paid ? ', paid' : ''}. Add another`}
                      data-testid="rail-rsvp" data-booked={booked} className={`${pill} action-side fill-pill-booked px-1.5 ${pillAnimOff ? '' : 'anim-booked'}`}>
                      <span className="booked-check" aria-hidden="true"><CheckIcon width="20" height="20" /></span>
                      {booked > 1 && <span className="ml-1.5 text-[15px] font-semibold tabular-nums" aria-hidden="true" data-testid="booked-count">{booked}</span>}
                      {paid && <span className="booked-paid ml-1.5" aria-hidden="true" data-testid="booked-paid"><CardIcon width="16" height="16" /></span>}
                    </button>
                  </div>
                )
              }
              // Text only when there is text (the perk, else the printed flyer price). With no text (a ticket link with no printed
              // price, or RSVP with no perk and no price) the ticket icon alone; the aria-label still names the action.
              const pillText = actTicket.pillText || ''
              // Flipping pill: screen readers get both faces once (the back face is aria-hidden).
              const pillAnim = pillAnimFor({ deal: actTicket.dealFace, canFlip: actTicket.canFlip }, { disabled: pillAnimOff })
              const ariaText = pillAnim === 'flip' ? `${actTicket.dealFace}, ${actTicket.priceFace}` : pillText
              const aria = isRsvp ? ['Reserve', ariaText].filter(Boolean).join(', ') : (ariaText ? `Tickets, ${ariaText}` : 'Tickets')
              const cls = `${pill} action-side px-1.5 ${ticketOpen ? 'fill-pill-open' : ''}`
              const textCls = 'min-w-0 break-words text-center text-[15px] font-semibold leading-tight tracking-tight'
              const flip = pillAnim === 'flip'
              const shimmer = pillAnim === 'shimmer'
              const inner = <>
                {flip ? (
                  <span className="deal-flip" data-testid="pill-flip">
                    <span className="deal-flip-rotor">
                      <span className={`deal-flip-face ${textCls}`} data-testid="pill-face-deal">{actTicket.dealFace}</span>
                      <span className={`deal-flip-face deal-flip-back ${textCls}`} aria-hidden="true" data-testid="pill-face-price">{actTicket.priceFace}</span>
                    </span>
                  </span>
                ) : pillText
                  ? <span className={textCls} data-testid={isRsvp ? 'rsvp-label' : 'ticket-price'}>{pillText}</span>
                  : <TicketIcon width={28} height={28} className="shrink-0" />}
                {shimmer && <span className="deal-shimmer" aria-hidden="true" data-testid="pill-shimmer" />}
              </>
              const isInternal = actTicket.mode === 'link' && actTicket.link.kind === 'internal'
              const isExternal = actTicket.mode === 'link' && actTicket.link.kind === 'external'
              return (
                <div className="relative flex min-w-0 flex-1" data-ticket-wrap="">
                  {/* High Energy code for a non-Eventbrite outside link: a small copyable chip floating just above the Tickets pill. */}
                  {actTicket.codeChip && !ticketOpen && !reserveOpen && <TicketCodeChip code={actTicket.codeChip} className="absolute bottom-[calc(100%+6px)] right-0 z-10" />}
                  {isRsvp ? (
                    <button type="button" onClick={openReserve} aria-haspopup="dialog" aria-label={aria} data-testid="rail-rsvp" className={cls}>{inner}</button>
                  ) : isInternal ? (
                    <Link to={actTicket.link.path} aria-label={aria} data-testid="rail-tickets" className={cls}>{inner}</Link>
                  ) : isExternal ? (
                    <a href={actTicket.link.href} target="_blank" rel="noopener noreferrer" aria-label={aria} data-testid="rail-tickets" className={cls}>{inner}</a>
                  ) : (
                    <button type="button" ref={ticketBtnRef} onClick={onTickets} aria-expanded={actTicket.mode === 'sheet' ? ticketOpen : undefined} aria-controls={ticketOpen ? 'ticket-sheet' : undefined} aria-label={aria} data-testid="rail-tickets" className={cls}>{inner}</button>
                  )}
                  {ticketOpen && actTicket.mode === 'sheet' && (
                    <TicketSheet tiers={actTicket.tiers} link={actTicket.link} rsvpPath={actTicket.rsvpPath} onReserve={actTicket.rsvp ? openReserve : null} onClose={closeTickets} returnFocusRef={ticketBtnRef} codeChip={actTicket.codeChip} />
                  )}
                </div>
              )
            })()}
          </div>
        </div>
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
      {shareOpen && actEv && (
        <ShareSheet
          hasFlyer={!!actEv.flyer_url}
          onFriend={() => share(actEv)}
          onSave={() => saveImage(actEv)}
          onCopy={() => copyLink(actEv)}
          onSocial={shareStatus?.enabled && canCreate && canManageEvent(actEv, { userId: uid, isAdmin, owned }) && !shareBlock(actEv) ? () => shareSelection.open([toShareItem(actEv)]) : null}
          onWhatsApp={actEv?.id ? () => whatsApp(actEv) : null}
          onStory={actEv?.id ? () => setStoryOpen(true) : null}
          onQr={actEv?.id && canGetEventQr(actEv, { userId: uid, isAdmin, owned }) ? () => setQrOpen(true) : null}
          onClose={closeShare}
          returnFocusRef={shareBtnRef}
        />
      )}
      {/* the ticket engine's picker (Pay now / Reserve) once it is live; the legacy reserve sheet until then */}
      {storyOpen && actEv && <StoryShareSheet ev={actEv} onClose={() => setStoryOpen(false)} />}
      {qrOpen && actEv && (
        <QrCodeSheet
          url={eventLink(actEv.id, 'qr')}
          title={eventTitle(actEv)}
          subtitle={[cardDateLine(actEv, now), actEv.venue ? calmTitle(actEv.venue) : ''].filter(Boolean).join(' · ')}
          filename={`${slugTitle(actEv)}-qr`}
          onClose={() => setQrOpen(false)}
        />
      )}
      {reserveOpen && actEv && user && (engineOn() ? <TierPickerSheet ev={actEv} onClose={closeReserve} /> : <ReserveSheet ev={actEv} onClose={closeReserve} />)}
      {signInOpen && !user && <SignInSheet onClose={closeSignIn} />}
    </section>
  )
}
