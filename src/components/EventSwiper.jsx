import { verifiedForCards } from '../lib/rolesApi'
import { listEventRecapStats } from '../lib/recapApi'
import { mergeRecapStats, recapButtonCount } from '../lib/recapStats'
import { listEventGoingCounts } from '../lib/recapSocialApi'
import { recapSocialOn } from '../lib/recapSocial'
import { lazy, Suspense, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import useEmblaCarousel from 'embla-carousel-react'
import EventSlide from './EventSlide'
import { eventStatus, cardDateLine } from '../lib/eventTime'
import { useFollows } from '../lib/follow'
import { useShareActions } from '../lib/useShareActions'
import { saveFlyer } from '../lib/shareFlyer'
import { eventTitle, calmTitle } from '../lib/text'
import { ticketAction, sellsOnline } from '../lib/ticketAction'
import BuyPill from './BuyPill'
import { useAuth } from '../lib/auth'
import { headingFade } from '../lib/scrollFill'
const ShareSheet = lazy(() => import('./ShareSheet'))
const StoryShareSheet = lazy(() => import('./StoryShareSheet'))
const QrCodeSheet = lazy(() => import('./QrCodeSheet'))
import { canGetEventQr, eventLink } from '../lib/shareSource'
import { slugTitle } from '../lib/shareFlyer'
import { canManageEvent } from '../lib/eventPerms'
import { useOwnedIds } from '../lib/ownedEvents'
import { shareSelection, useShareStatus, toShareItem } from '../lib/shareStore'
import { shareBlock } from '../lib/socialShare'
const TicketSheet = lazy(() => import('./TicketSheet'))
import TicketCodeChip from './TicketCodeChip'
const ReserveSheet = lazy(() => import('./ReserveSheet'))
const TierPickerSheet = lazy(() => import('./tix/TierPickerSheet'))
const CreatorTicketsSheet = lazy(() => import('./tix/CreatorTicketsSheet'))
import { engineOn } from '../lib/ticketApi'
import { useMyTickets } from '../lib/myTicketsStore'
import { prefetchQuote } from '../lib/ticketApi'
import { heldFor, paidFor } from '../lib/rsvp'
import { pillAnimDisabled, pillAnimFor } from '../lib/dealPill'
const SignInSheet = lazy(() => import('./SignInSheet'))
import { ShareIcon, CalendarIcon, ClapperboardIcon, TicketIcon, CheckIcon, CardIcon } from './Icons'
import { flyerSrc, viewerWidth, prefetchFlyer } from '../lib/flyer'
import { trackAction } from '../lib/trackAction'
import { metaPixel } from '../lib/metaPixel'
import { tiktokPixel } from '../lib/tiktokPixel'
const MediaViewer = lazy(() => import('./MediaViewer'))
const EventEditSheet = lazy(() => import('./EventEditSheet'))
import { setCurrentEvent } from '../lib/currentEvent'
import StickyHeadingBar from './StickyHeadingBar'
import { buildTabs } from '../lib/timelineTabs'
import { openingIndex, realIndexOf, slideKey, tabsWithPins } from '../lib/featured'
import { FEED_SNAP_DURATION as SNAP_DURATION, FEED_RELEASE_DURATION as RELEASE_DURATION } from '../lib/swipeFeel'
import { positionFromProgress } from '../lib/headingFlow'

// One chronological timeline (oldest -> newest). Opens on the live / next event; swipe right for the past.
// Same setup as the original highenergy.app carousel (Embla, no loop, align start, trimSnaps, one full-width
// slide at a time). Embla's snap is a spring. `duration` only applies to arrow / heading jumps; after a finger
// release Embla 8 uses its own hard-coded speed 25. We used to force 16 on release, which felt rigid. 30 is a
// touch softer than that default so the card eases into place; the last half-pixel still snaps in one step so
// text does not creep.

const NO_VERIFIED = { people: new Set() }

export default function EventSwiper({ events, focusId, onEventChanged, matchNotes = null, jumpTo = null }) {
  const [now, setNow] = useState(() => new Date())
  const [recapStats, setRecapStats] = useState({})
  const socialOn = recapSocialOn()
  const [goingCounts, setGoingCounts] = useState({})
  const upcomingEventIdsKey = useMemo(
    () => (socialOn ? events.filter(e => e?.id && eventStatus(e, now) !== 'past').map(e => e.id).slice(0, 200).join(',') : ''),
    [events, now, socialOn],
  )
  useEffect(() => {
    let live = true
    if (!upcomingEventIdsKey) { setGoingCounts({}); return }
    listEventGoingCounts(upcomingEventIdsKey.split(',')).then(map => { if (live) setGoingCounts(map) }, () => {})
    return () => { live = false }
  }, [upcomingEventIdsKey])
  const pastEventIdsKey = useMemo(
    () => events.filter(e => e?.id && eventStatus(e, now) === 'past').map(e => e.id).slice(0, 200).join(','),
    [events, now],
  )
  // Defer neighbouring slide images and past-event recap lookups briefly on focused initial loads so the focused
  // flyer and compact video get the full network pipe first; flips immediately on any swipe/nav gesture.
  const [neighborsReady, setNeighborsReady] = useState(() => !focusId)
  useEffect(() => {
    if (neighborsReady) return undefined
    const t = setTimeout(() => setNeighborsReady(true), 1400)
    return () => clearTimeout(t)
  }, [neighborsReady])
  const pastEventIds = useMemo(() => new Set(pastEventIdsKey ? pastEventIdsKey.split(',') : []), [pastEventIdsKey])
  const requestedRecapIds = useRef(new Set())
  // Separate batches must merge: a focused event (initially loaded alone) may be outside the first 200 past events
  // of the full timeline. Keep earlier in-flight results too, since they still apply to their own events.
  useEffect(() => {
    if (!pastEventIdsKey || !neighborsReady) return
    const ids = pastEventIdsKey.split(',')
    for (const id of ids) requestedRecapIds.current.add(id)
    listEventRecapStats(ids).then(map => setRecapStats(prev => mergeRecapStats(prev, map)), () => {})
  }, [pastEventIdsKey, neighborsReady])
  // A shared link / search pick (focusId) opens that event's own card; else the first featured pin (Events.jsx adds them); else the
  // live / next event as before.
  const [home] = useState(() => openingIndex(events, { focusId }))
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
  const selectedIdRef = useRef(events[home]?.id || focusId || null)
  const prevEventsRef = useRef(events)
  useEffect(() => {
    const prevEvents = prevEventsRef.current
    prevEventsRef.current = events
    // Same events array (normal swipe): remember which event the user is currently looking at.
    if (events === prevEvents) {
      if (events[selected]?.id) selectedIdRef.current = events[selected].id
      return
    }
    // Events array hydrated (e.g. from [focusedEv] to the full timeline): keep the exact same event on screen.
    const targetId = selectedIdRef.current || focusId
    if (!targetId) return
    const idx = realIndexOf(events, targetId)
    const nextIdx = idx >= 0 ? idx : events.findIndex(e => e.id === targetId)
    if (nextIdx >= 0) {
      if (nextIdx !== selected) setSelected(nextIdx)
      if (embla) {
        embla.reInit({ startIndex: nextIdx })
        embla.scrollTo(nextIdx, true)
      }
    }
  }, [events, embla, selected, focusId])
  const scrollRef = useRef(null)
  const trackRef = useRef(null)
  // Every slide is exactly the scroller's height (one full-screen card), so the viewport no longer follows each card's height.
  const viewportRef = useRef(null)
  const setViewport = useCallback((node) => { viewportRef.current = node; emblaRef(node) }, [emblaRef])
  const [flyer, setFlyer] = useState(null)
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef(0)
  const follows = useFollows()
  // Verified promoters / venues on this page of cards: ONE batched lookup per events list, never per card.
  const [verified, setVerified] = useState(NO_VERIFIED)
  useEffect(() => { let live = true; verifiedForCards(events).then(v => { if (live) setVerified(v) }, () => {}); return () => { live = false } }, [events])
  const { user, isAdmin, canCreate, ready: authReady } = useAuth()
  const uid = user?.id || null
  const owned = useOwnedIds()
  const shareStatus = useShareStatus(!!uid && canCreate)
  // My reservations (signed in): an event I hold tickets for shows the booked pill instead of the gold deal pill.
  const myTickets = useMyTickets(uid)
  // Owner / admin: the Edit sheet for one event (see EventEditSheet). The database re-checks every save.
  const [editing, setEditing] = useState(null)
  const [creatorTicketsOpen, setCreatorTicketsOpen] = useState(false)
  const openEdit = useCallback((ev, initialRow = '') => setEditing(ev ? { ev, initialRow } : null), [])
  const closeEdit = useCallback(() => setEditing(null), [])
  const editChanged = useCallback((next) => { setEditing(cur => (cur ? { ...cur, ev: next } : null)); onEventChanged?.(next) }, [onEventChanged])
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
  const headingRef = useRef(null)
  const shareBtnRef = useRef(null)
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
    const engine = embla.internalEngine()
    // Do not update React mid-drag or mid-spring (heading, video, pills, accent sampling, the next flyers' images). The
    // re-render is a long task: committed while the flyer was still gliding it froze rAF for ~40ms+ on a phone, Embla then ran
    // its fixed 60Hz steps back to back (catch-up) and the flyer jolted and crept back ~1px: the "shimmy". So the new
    // selection is committed only once the flyer has all but landed (< 3px left, or settle), when nothing visible is moving.
    const applySelect = () => { pending = false; startTransition(() => setSelected(embla.selectedScrollSnap())) }
    let pending = false
    let dir = 0 // which way the spring is travelling to the snap, to catch an overshoot
    const toTop = () => { if (scrollRef.current) scrollRef.current.scrollTop = 0 } // the new card starts at its top, now, not at the end
    const onSelect = () => { dir = 0; if (!engine.dragHandler.pointerDown()) { pending = true; toTop() } }
    let tail = 0
    const onDown = () => { clearTimeout(tail); dir = 0; setNeighborsReady(true) }
    const onSettle = () => { clearTimeout(tail); dir = 0; applySelect() }
    // Land exactly: finish the spring's sub-pixel tail in one step (no visible creep or blurry text on fractional offsets), and
    // if the spring ever crosses the snap (release speed, or a frame-drop catch-up) put it on the snap instead of bouncing back.
    const onScroll = () => {
      if (engine.dragHandler.pointerDown()) return
      const gap = engine.target.get() - engine.location.get()
      if (gap === 0) return
      const g = Math.abs(gap)
      if (!dir && g > 1) dir = Math.sign(gap)
      // Within 3px of the snap: land now, then commit. The commit is a long React render (the next card's live buttons, images,
      // heading); if the flyer is still easing its last 1-3px, the frames after it are slow and that tail lands in visible
      // 1px hops, which the buttons' bright 1px chrome / gold rims make read as a shimmy. Landing first means nothing moves
      // while React renders (the jump left is at most one normal frame of the spring).
      if (pending && g < 3) { dir = 0; embla.scrollTo(embla.selectedScrollSnap(), true); applySelect(); return }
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
    // Heading flow: every scroll frame (finger drag, release spring, arrow / heading jumps) moves the heading with the cards.
    // Direct DOM writes on the heading bar, no React state, so the swipe never waits on a render.
    const paintHeading = () => {
      const paint = headingRef.current?.__headingPaint
      if (!paint) return
      const snaps = embla.scrollSnapList()
      const slidesOfSnap = engine.slideRegistry?.length === snaps.length ? engine.slideRegistry.map(g => g[0]) : null
      paint(positionFromProgress(embla.scrollProgress(), snaps, slidesOfSnap))
    }
    embla.on('scroll', paintHeading)
    embla.on('reInit', paintHeading)
    paintHeading()
    return () => {
      embla.off('scroll', paintHeading)
      embla.off('reInit', paintHeading)
      clearTimeout(tail)
      embla.off('pointerDown', onDown)
      embla.off('select', onSelect)
      embla.off('settle', onSettle)
      embla.off('scroll', onScroll)
      embla.off('pointerUp', onRelease)
    }
  }, [embla, reduced])

  const prev = useCallback(() => { setNeighborsReady(true); embla?.scrollPrev() }, [embla])
  const next = useCallback(() => { setNeighborsReady(true); embla?.scrollNext() }, [embla])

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
  // Headings are built on the cards without the featured pins; the pins get their own "featured" heading (the ★ FEATURED pill).
  const tabs = useMemo(() => {
    const pinStart = events.findIndex(e => e.__pin)
    if (pinStart < 0) return buildTabs(events, now)
    const pinCount = events.filter(e => e.__pin).length
    return tabsWithPins(buildTabs(events.filter(e => !e.__pin), now), pinStart, pinCount)
  }, [events, now])

  // The pinned heading follows the event on screen (same groups and labels as the old TimelineTabs).


  // Each new event starts at the top of the page scroller (the original leaves the scroll where it was).
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; setShareOpen(false); setTicketOpen(false) }, [selected])

  // One passive, rAF-throttled listener writes --heading-fade (1..0) on the floating heading (desktop), so scrolling never
  // re-renders React. The heading fades out over the first 120px; reduced motion snaps it hidden with no interpolation.
  // (The action pills no longer fill with the scroll: they sit in the card's bottom row / the sticky bar at a fixed fill.)
  useEffect(() => {
    const sc = scrollRef.current
    const heading = headingRef.current
    if (!sc || !heading) return undefined
    let raf = 0
    const paint = () => {
      raf = 0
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
  }, [reduced, selected])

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

  const arrow = 'h-11 w-11 rounded-md border border-border/60 text-lg flex items-center justify-center hover:bg-muted/80 disabled:opacity-30'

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

  // Send / WhatsApp / Facebook / X / Text / Copy: tagged links (utm + the promoter's ref) and counted taps (lib/useShareActions.js)
  const sharer = useShareActions({ say, markCueSeen })

  const saveImage = useCallback(async (ev) => {
    say('Preparing the flyer…')
    const r = await saveFlyer(ev)
    if (r === 'downloaded' || r === 'shared') trackAction('share', { eventId: ev.id, channel: 'flyer_image', ref: sharer.ref })
    if (r === 'downloaded') say('Flyer saved to your downloads')
    else if (r === 'shared') setNotice('')
    else if (r === 'failed') say('Couldn’t save this flyer')
    else setNotice('')
  }, [say, sharer.ref])

  // The floating bar acts on the occurrence on screen (falls back to the selected event until the slide reports in).
  const actEv = activeEv && activeEv.index === selected ? activeEv.ev : cur
  useEffect(() => { setCurrentEvent(actEv, openEdit); return () => setCurrentEvent(null, null) }, [actEv, openEdit])
  // Meta Pixel ViewContent: the event has been on screen for a moment (not every card swiped past). No-op unless the Pixel is configured.
  useEffect(() => {
    if (!actEv?.id) return undefined
    const t = setTimeout(() => { metaPixel.viewContent({ id: actEv.id, title: actEv.title }); tiktokPixel.viewContent({ id: actEv.id, title: actEv.title }) }, 1200)
    return () => clearTimeout(t)
  }, [actEv?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const actUpcoming = actEv ? eventStatus(actEv, now) !== 'past' : false
  // When the user swipes to a past event beyond the first batch, load that event's stats as well.
  const missingRecapId = actEv?.id && !actUpcoming && !pastEventIds.has(actEv.id) ? actEv.id : null
  useEffect(() => {
    if (!missingRecapId || !neighborsReady || requestedRecapIds.current.has(missingRecapId)) return undefined
    const t = setTimeout(() => {
      if (requestedRecapIds.current.has(missingRecapId)) return
      requestedRecapIds.current.add(missingRecapId)
      listEventRecapStats([missingRecapId]).then(map => setRecapStats(prev => mergeRecapStats(prev, map)), () => {})
    }, 150)
    return () => clearTimeout(t)
  }, [missingRecapId, neighborsReady])
  const actCanEdit = !!(actEv?.id && canManageEvent(actEv, { userId: uid, isAdmin, owned }))
  const actTicket = actEv ? ticketAction(actEv, typeof window !== 'undefined' ? window.location.origin : '') : { show: false, label: '', mode: 'noop', tiers: [], link: { kind: 'none' } }
  // Booked on this card: warm the ticket sheet's quote now, so tapping the Booked pill opens straight on their tickets (cached a minute).
  const actBooked = !!(actEv && user && actTicket.mode === 'rsvp' && heldFor(myTickets.list, actEv.id) > 0)
  useEffect(() => { if (actBooked && engineOn()) prefetchQuote(actEv.id) }, [actBooked, actEv?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const pill = 'fill-pill pointer-events-auto relative flex h-14 min-w-0 flex-1 items-center justify-center rounded-2xl border transition-transform active:scale-[0.97]'
  const closeShare = useCallback(() => setShareOpen(false), [])
  const openShare = useCallback(() => { markCueSeen(); setTicketOpen(false); setShareOpen(true) }, [markCueSeen])

  const closeTickets = useCallback(() => setTicketOpen(false), [])
  // RSVP pill: signed in -> the compact sheet over the card; signed out -> sign in, which comes back to /reserve/:id and on to
  // this card with the sheet open (?reserve=1).
  const rsvpQuery = searchParams.get('reserve') === '1'
  // a package link (/e/<id>/birthday -> /?focus=<id>&package=birthday): signed in, the picker opens on that package; signed out, the sign-in sheet first
  const packageQuery = (searchParams.get('package') || '').toLowerCase()
  const pillAnimOff = pillAnimDisabled(`?${searchParams.toString()}`)   // ?pillAnim=off for tests / debugging
  const openReserve = useCallback(() => {
    setShareOpen(false); setTicketOpen(false)
    trackAction('reserve_tap', { eventId: actEv?.id, channel: 'card' })
    // paid tickets: a signed-out guest opens the picker too (guest checkout, or sign in for the member price)
    if (!user && !(engineOn() && actEv?.sell_tickets === true)) { setSignInOpen(true); return }
    setReserveOpen(true)
  }, [user, actEv, navigate])
  // Signed-out tap on the deal pill: a sign-in bottom sheet over the card instead of the RequireAuth page; once signed in,
  // the reserve sheet opens straight away. Save is unchanged: signed out it saves on this phone (no sign-in).
  const [signInOpen, setSignInOpen] = useState(false)
  const closeSignIn = useCallback(() => setSignInOpen(false), [])
  const closeReserve = useCallback(() => {
    setReserveOpen(false)
    if (searchParams.get('reserve') || searchParams.get('package')) { const next = new URLSearchParams(searchParams); next.delete('reserve'); next.delete('package'); setSearchParams(next, { replace: true }) }
  }, [searchParams, setSearchParams])
  useEffect(() => {
    if (rsvpQuery && (user || (engineOn() && actEv?.sell_tickets === true)) && actEv && actTicket.rsvp) setReserveOpen(true)
  }, [rsvpQuery, user, actEv, actTicket.rsvp])
  const packageAsked = useRef(false)
  useEffect(() => {
    if (!packageQuery || !actEv || !authReady || packageAsked.current || !engineOn()) return
    packageAsked.current = true
    if (user) setReserveOpen(true); else setSignInOpen(true)
  }, [packageQuery, actEv, user, authReady]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!user || !signInOpen) return
    setSignInOpen(false)
    if (actEv && (actTicket.rsvp || packageQuery)) setReserveOpen(true)
  }, [user, signInOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  const goTicketLink = useCallback((link) => {
    if (link?.kind === 'internal' && link.path) navigate(link.path)
    else if (link?.kind === 'external' && link.href) window.open(link.href, '_blank', 'noopener,noreferrer')
  }, [navigate])
  const onTickets = useCallback(() => {
    if (actTicket.mode === 'sheet') { setShareOpen(false); if (!ticketOpen) trackAction('ticket_tap', { eventId: actEv?.id, channel: 'sheet' }); setTicketOpen(o => !o) }
    else if (actTicket.mode === 'link') { trackAction('ticket_tap', { eventId: actEv?.id, channel: 'link' }); goTicketLink(actTicket.link) }
  }, [actTicket, goTicketLink, ticketOpen, actEv])

  // Search result picked (Events passes { id, n }): jump the carousel to that event.
  useEffect(() => {
    if (!jumpTo?.id || !embla) return
    const i = realIndexOf(events, jumpTo.id)
    if (i < 0) return
    embla.scrollTo(i, true)      // an instant jump emits no 'settle', so commit the selection here
    setSelected(i)
  }, [jumpTo, embla, events])
  // The card's bottom row for the event on screen: Share, Calendar (opens the calendar view), Tickets/Reserve (or Recap for a past
  // event). SOLID buttons now that nothing scrolls behind them (user, 2026-12-11). Reserving saves the event to My Calendar on its own.
  const renderActions = () => {
    if (!actEv) return null
    const recapCount = recapButtonCount(recapStats[actEv.id])
    const pill = 'pointer-events-auto relative flex h-11 min-w-0 flex-1 sm:h-12 items-center justify-center rounded-2xl transition-transform active:scale-[0.97]'
    const solid = 'chrome text-white'
    const ticketWrap = 'relative order-3 flex min-w-0 flex-1 sm:order-none'
    const ticket = () => {
      const isRsvp = actTicket.mode === 'rsvp'
      // Booked: I hold n tickets for this event. A check with a tight glow; tapping still opens the reserve sheet (adds another).
      const booked = isRsvp && user ? heldFor(myTickets.list, actEv.id) : 0
      if (booked > 0) {
        const paid = paidFor(myTickets.list, actEv.id)
        return (
          <div className={ticketWrap} data-ticket-wrap="">
            <button type="button" onClick={openReserve} aria-haspopup="dialog" aria-label={`${booked === 1 ? 'Booked, 1 ticket' : `Booked, ${booked} tickets`}${paid ? ', paid' : ''}. Add another`}
              data-testid="rail-rsvp" data-booked={booked} className={`${pill} ${solid} action-side fill-pill-booked w-full px-1.5 ${pillAnimOff ? '' : 'anim-booked'}`}>
              <span className="booked-check" aria-hidden="true"><CheckIcon width="20" height="20" /></span>
              {booked > 1 && <span className="ml-1.5 text-base font-semibold tabular-nums" aria-hidden="true" data-testid="booked-count">{booked}</span>}
              {paid && <span className="booked-paid ml-1.5" aria-hidden="true" data-testid="booked-paid"><CardIcon width="16" height="16" /></span>}
            </button>
          </div>
        )
      }
      // Text only when there is text (the perk, else the printed flyer price); otherwise the ticket icon alone. Never "Free".
      const pillText = actTicket.pillText || ''
      const pillAnim = pillAnimFor({ deal: actTicket.dealFace, canFlip: actTicket.canFlip }, { disabled: pillAnimOff })
      const ariaText = pillAnim === 'flip' ? `${actTicket.dealFace}, ${actTicket.priceFace}` : pillText
      // Keep Reserve on the event itself; online payment remains available inside the ticket picker.
      const buy = isRsvp && sellsOnline(actEv, actTicket)
      const aria = buy ? ['Reserve', ariaText].filter(Boolean).join(', ') : isRsvp ? ['Reserve', ariaText].filter(Boolean).join(', ') : (ariaText ? `Tickets, ${ariaText}` : 'Tickets')
      const cls = `${pill} ${solid} action-side w-full px-1.5 ${ticketOpen ? 'chrome-on' : ''}`
      const textCls = 'min-w-0 break-words text-center text-base font-semibold leading-tight tracking-tight'
      const inner = <>
        {buy
          ? <BuyPill label={pillText} deal={pillAnim === 'flip' ? actTicket.dealFace : ''} price={pillAnim === 'flip' ? actTicket.priceFace : ''} />
          : pillAnim === 'flip' ? (
          <span className="deal-flip" data-testid="pill-flip">
            <span className="deal-flip-rotor">
              <span className={`deal-flip-face ${textCls}`} data-testid="pill-face-deal">{actTicket.dealFace}</span>
              <span className={`deal-flip-face deal-flip-back ${textCls}`} aria-hidden="true" data-testid="pill-face-price">{actTicket.priceFace}</span>
            </span>
          </span>
        ) : pillText
          ? <span className={textCls} data-testid={isRsvp ? 'rsvp-label' : 'ticket-price'}>{pillText}</span>
          : (isRsvp || actCanEdit)
            ? <><TicketIcon width={18} height={18} className="mr-1.5 shrink-0" /><span className={textCls} data-testid="rsvp-label">Reserve</span></>
            : <TicketIcon width={26} height={26} className="shrink-0" />}
        {pillAnim === 'shimmer' && <span className="deal-shimmer" aria-hidden="true" data-testid="pill-shimmer" />}
      </>
      const isInternal = actTicket.mode === 'link' && actTicket.link.kind === 'internal'
      const isExternal = actTicket.mode === 'link' && actTicket.link.kind === 'external'
      return (
        <div className={ticketWrap} data-ticket-wrap="">
          {/* High Energy code for a non-Eventbrite outside link: a small copyable chip just above the Tickets pill. */}
          {actTicket.codeChip && !ticketOpen && !reserveOpen && <TicketCodeChip code={actTicket.codeChip} className="absolute bottom-[calc(100%+6px)] right-0 z-10" />}
          {actCanEdit ? (
            <button type="button" ref={ticketBtnRef} onClick={() => { setShareOpen(false); setTicketOpen(false); setCreatorTicketsOpen(true) }} aria-haspopup="dialog" aria-label={aria} data-testid="rail-creator-tickets" className={cls}>{inner}</button>
          ) : isRsvp ? (
            <button type="button" onClick={openReserve} onPointerDown={user && engineOn() ? () => prefetchQuote(actEv.id) : undefined} aria-haspopup="dialog" aria-label={aria} data-testid="rail-rsvp" className={cls}>{inner}</button>
          ) : isInternal ? (
            <Link to={actTicket.link.path} onClick={() => trackAction('ticket_tap', { eventId: actEv?.id, channel: 'link' })} aria-label={aria} data-testid="rail-tickets" className={cls}>{inner}</Link>
          ) : isExternal ? (
            <a href={actTicket.link.href} target="_blank" rel="noopener noreferrer" onClick={() => trackAction('ticket_tap', { eventId: actEv?.id, channel: 'link' })} aria-label={aria} data-testid="rail-tickets" className={cls}>{inner}</a>
          ) : (
            <button type="button" ref={ticketBtnRef} onClick={onTickets} aria-expanded={actTicket.mode === 'sheet' ? ticketOpen : undefined} aria-controls={ticketOpen ? 'ticket-sheet' : undefined} aria-label={aria} data-testid="rail-tickets" className={cls}>{inner}</button>
          )}
        </div>
      )
    }
    return (
      <div className="grid min-w-0 flex-1 grid-flow-col auto-cols-fr items-center gap-2" role="group" aria-label={`Actions for ${eventTitle(actEv)}`}
        onClickCapture={(e) => { if (ticketOpen && !e.target.closest?.('[data-ticket-wrap]')) closeTickets() }} data-testid="card-actions">
        <button ref={shareBtnRef} type="button" onClick={openShare} aria-haspopup="dialog" aria-expanded={shareOpen} aria-label="Share" data-testid="share-bar"
          className={`order-2 sm:order-none ${pill} gold text-brand-fg ${!cueSeen ? 'anim-share-cue' : ''}`}>
          <ShareIcon width="24" height="24" />
        </button>
        <Link to="/calendar" aria-label="Calendar" data-testid="rail-calendar" className={`order-1 sm:order-none ${pill} ${solid}`}>
          <CalendarIcon width="24" height="24" />
        </Link>
        {actUpcoming ? ((actTicket.show || actCanEdit) && ticket()) : (
          <Link to={`/events/${encodeURIComponent(actEv.id)}/recap`} aria-label={recapCount > 0 ? `Recap, ${recapCount} ${recapCount === 1 ? 'item' : 'items'}` : 'Recap'} data-testid="rail-recap" className={`order-3 sm:order-none ${pill} ${solid} action-side`}>
            {recapCount > 0 ? (
              <span style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
                <ClapperboardIcon width="26" height="26" />
                <span aria-hidden="true" data-testid="recap-count-badge" style={{
                  position: 'absolute', top: -7, left: 14, boxSizing: 'border-box',
                  minWidth: 20, height: 20, padding: recapCount < 100 ? 0 : '0 3px',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  borderRadius: 9999, background: 'rgb(236,174,19)', border: '1.5px solid #080808',
                  color: '#111', fontSize: recapCount < 10 ? 12 : 10, fontWeight: 800, lineHeight: 1,
                  whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 1,
                }}>{recapCount}</span>
              </span>
            ) : <ClapperboardIcon width="26" height="26" />}
          </Link>
        )}
      </div>
    )
  }
  const cardActions = renderActions()

  return (
    <section aria-roledescription="carousel" aria-label="Events in date order" className="relative flex h-full min-h-0 flex-col">
      {/* The date-group heading ("Tonight", "Tomorrow", "This Weekend", "Next Weekend", "Jan 12–14", month ...: lib/timelineTabs, the
          original site's tab buckets) at the top of the screen, between the search and menu buttons on phones. It follows the card on
          screen as you swipe (the original's tab strip highlighted the tab holding the visible event); its arrows jump a whole heading. */}
      <StickyHeadingBar
        ref={headingRef}
        ev={actEv}
        now={now}
        events={events}
        tabs={tabs}
        selectedIndex={selected}
        onPrev={(t) => embla?.scrollTo(t.first)}
        onNext={(t) => embla?.scrollTo(t.first)}
      />
      <div ref={scrollRef} className="card-scroll min-h-0 flex-1 overflow-y-auto" data-testid="card-scroll">
        <p className="sr-only" aria-live="polite">{curStatus === 'past' ? 'Earlier' : curStatus === 'live' ? 'Happening now' : 'Coming up'}, event {selected + 1} of {events.length}</p>
        {/* The full-screen card: exactly the scroller's height (under the heading row on phones), so nothing scrolls inside it. */}
        <div className="flex h-full flex-col pb-1 pt-7 sm:pb-2 sm:pt-0" data-testid="card-scroll-content">
          {/* Desktop-only earlier/later chevrons (hidden on phones so the card keeps the whole height). */}
          <div className="mx-auto hidden w-full max-w-xl shrink-0 items-center justify-end gap-2 px-4 pb-3 sm:flex">
            <button type="button" className={arrow} onClick={prev} disabled={selected === 0} aria-label="Earlier event">‹</button>
            <button type="button" className={arrow} onClick={next} disabled={selected === events.length - 1} aria-label="Later event">›</button>
          </div>
          <div className="mx-auto min-h-0 w-full max-w-xl flex-1 px-0 sm:px-4">
            <div className="embla-viewport h-full overflow-hidden" ref={setViewport}>
              <div className="embla-track flex h-full items-stretch" ref={trackRef} data-testid="embla-track">
                {events.map((ev, i) => (
                  <div
                    key={slideKey(ev)}
                    className="h-full min-w-0 w-full flex-shrink-0 px-0 sm:px-2"
                    role="group"
                    aria-roledescription="slide"
                    aria-label={`${i + 1} of ${events.length}`}
                  >
                    {Math.abs(i - selected) <= 2 ? (
                      <EventSlide ev={ev} matchNote={matchNotes?.[ev.id] || null} now={now} index={i} total={events.length} eager={i === selected || (neighborsReady && Math.abs(i - selected) <= 1)} withImage={i === selected || (neighborsReady && Math.abs(i - selected) <= 1)} selected={i === selected} follows={follows} onToggleFollow={toggleOne} onToggleAll={toggleAll} onOpenFlyer={openFlyer} onActive={reportActive} verified={verified} userId={uid} isAdmin={isAdmin} actions={i === selected ? cardActions : null}
                        staticBooked={user && Math.abs(i - selected) <= 2 ? heldFor(myTickets.list, ev.id) : 0} staticPaid={user && Math.abs(i - selected) <= 2 ? paidFor(myTickets.list, ev.id) : false}
                        recapStat={recapStats[ev.id] || null} goingCount={socialOn ? (goingCounts[ev.id] || 0) : null} />
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {notice && createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar)+5.5rem)] z-40 flex justify-center px-4" role="status" data-testid="notice">
          <span className="animate-sheet-in rounded-full bg-surface/95 px-4 py-2 text-sm ring-1 ring-white/15 backdrop-blur-xl">{notice}</span>
        </div>,
        document.body,
      )}

      {/* One viewer for every flyer: the main flyer first, then the event's approved extra flyers and promo / live /
          recap media (swipe), each with one Save. */}
      <Suspense fallback={null}>
      {flyer && <MediaViewer ev={flyer.ev} placeholder={flyer.placeholder} onClose={closeFlyer} />}

      {ticketOpen && actEv && actTicket.mode === 'sheet' && (
        <TicketSheet onGet={() => trackAction('ticket_tap', { eventId: actEv?.id, channel: 'sheet_get' })} tiers={actTicket.tiers} link={actTicket.link} rsvpPath={actTicket.rsvpPath} onReserve={actTicket.rsvp ? openReserve : null} onClose={closeTickets} returnFocusRef={ticketBtnRef} codeChip={actTicket.codeChip} />
      )}
      {editing && <EventEditSheet ev={editing.ev} initialRow={editing.initialRow} onClose={closeEdit} onChanged={editChanged} />}
      {creatorTicketsOpen && actEv && (
        <CreatorTicketsSheet
          ev={actEv}
          onClose={() => setCreatorTicketsOpen(false)}
          onAddTickets={() => openEdit(actEv, 'tickets')}
          onPreviewReserve={actTicket.rsvp ? openReserve : null}
        />
      )}
      {shareOpen && actEv && (
        <ShareSheet
          hasFlyer={!!actEv.flyer_url}
          onFriend={() => sharer.send(actEv)}
          onSave={() => saveImage(actEv)}
          onCopy={() => sharer.copy(actEv)}
          onSocial={shareStatus?.enabled && canCreate && canManageEvent(actEv, { userId: uid, isAdmin, owned }) && !shareBlock(actEv) ? () => shareSelection.open([toShareItem(actEv)]) : null}
          onWhatsApp={actEv?.id ? () => sharer.whatsapp(actEv) : null}
          onFacebook={actEv?.id ? () => sharer.facebook(actEv) : null}
          onX={actEv?.id ? () => sharer.x(actEv) : null}
          onSms={actEv?.id ? () => sharer.sms(actEv) : null}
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
      {reserveOpen && actEv && (user || (engineOn() && actEv?.sell_tickets === true)) && (engineOn() ? <TierPickerSheet ev={actEv} onClose={closeReserve} initialPackage={packageQuery} /> : <ReserveSheet ev={actEv} onClose={closeReserve} />)}
      {signInOpen && !user && <SignInSheet onClose={closeSignIn} />}
      </Suspense>
    </section>
  )
}
