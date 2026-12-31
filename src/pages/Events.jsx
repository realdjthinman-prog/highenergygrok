import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useDesktop } from '../lib/useMedia'
import { loadEventById, loadEvents } from '../lib/events'
import EventSwiper from '../components/EventSwiper'
import PhoneCategoryLanding from '../components/PhoneCategoryLanding'
import MemorialBanner from '../components/MemorialBanner'
import { closeSearch, openSearch, useEventSearch } from '../lib/eventSearch'
import { sortSearchResults } from '../lib/searchSheetSort'
import SearchResultsSheet from '../components/SearchResultsSheet'
import { matches, matchNote } from '../lib/searchMatch'
import { chipLabel, matchesChip } from '../lib/searchDates'
import PullToRefresh from '../components/PullToRefresh'
import SwipeDownHome from '../components/SwipeDownHome'
import EventsTopControls from '../components/EventsTopControls'
import { pullFocusId } from '../lib/pullRefresh'
import { loadFeatured } from '../lib/featuredApi'
import { insertPins, detroitToday } from '../lib/featured'
import { orderOwnerNye } from '../lib/ownerPriority'
import { useSelectedCity } from '../lib/useSelectedCity'
import { cityResolver, matchesCity } from '../lib/categoryLanding'
import { useFeaturedPast } from '../lib/pastFeaturedApi'
import { featurePastInTimeline } from '../lib/pastFeatured'
import { eventStatus } from '../lib/eventTime'
import { useCategoryMeta } from '../components/CategoryPicker'
import CategoryChips, { ActiveFilterPill } from '../components/CategoryChips'
import FeedCarousels, { useFeedRows } from '../components/FeedCarousels'
import FollowCategoryButton from '../components/FollowCategoryButton'
import { singleFilter } from '../lib/categoryFollow'
import { EMPTY_FILTER, chipOptions, clearFilter, filterKey, filterLabel, hasFilter, matchesFilter, readFilter, toggleFilter } from '../lib/categoryFilter'

// lg+ shows a grid of flyer cards instead of the phone's swiper (EventGrid); phones and tablets never download it.
const EventGrid = lazy(() => import('../components/EventGrid'))

// The original's page shell: fixed inset-0 with 64px (+ notch) above for the header and the bottom tab bar below,
// overflow hidden, a flex column of [tab strip + scrolling card]. (Deviations: the compact search bar is gone, search is
// an icon in the top bar; and the bottom reserve is the tab bar's real height including the home-indicator inset.)
const SHELL = 'fixed inset-0 z-30 flex flex-col overflow-hidden pt-[calc(env(safe-area-inset-top)+4px)] pb-[var(--tabbar)] md:pt-[calc(4rem+env(safe-area-inset-top))]'

export default function Events() {
  const [events, setEvents] = useState([])
  const [memorials, setMemorials] = useState([])
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [feedHydrating, setFeedHydrating] = useState(false)
  const [error, setError] = useState('')
  const [params, setParams] = useSearchParams()
  const desktop = useDesktop()
  const { query, chip, results, open: searchOpen } = useEventSearch()
  // Phones: typing no longer filters the carousel; submitting opens the results sheet (SearchResultsSheet). Desktop keeps the
  // header search filtering the feed as you type.
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(min-width: 768px)').matches)
  useEffect(() => {
    const mq = window.matchMedia?.('(min-width: 768px)')
    if (!mq) return undefined
    const on = () => setWide(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  const [jump, setJump] = useState(null)   // { id, n }: a search result picked, the carousel jumps to it
  useEffect(() => closeSearch, []) // leaving the page leaves search; coming back starts clean
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setQ(query.trim().toLowerCase()), 200); return () => clearTimeout(t) }, [query])
  // Typed text and the quick date chip combine (both must match). `now` is read when the filter runs, so Tonight / This weekend
  // follow the real clock in America/Detroit.
  const fq = wide ? q : ''   // the text filter on the feed itself (desktop only)
  // Category chips (?g= ?t= ?o= ?th=): only once the categories SQL is live (catMeta.on); before that the params are ignored.
  const catMeta = useCategoryMeta(!loading && !feedHydrating)
  const catF = catMeta.on ? readFilter(params) : EMPTY_FILTER
  const catOn = hasFilter(catF)
  const catK = filterKey(catF)
  const active = !!(fq || chip || catOn)
  const shown = useMemo(() => (fq || chip || catOn ? orderOwnerNye(events.filter(e => (!fq || matches(e, fq)) && (!chip || matchesChip(e, chip)) && matchesFilter(e, catF))) : events), [events, fq, chip, catK]) // eslint-disable-line react-hooks/exhaustive-deps
  const catOptions = useMemo(() => chipOptions(events, catMeta, detroitToday(), catF), [events, catMeta, catK]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggleCat = useCallback((k, slug) => setParams(p => toggleFilter(p, k, slug), { replace: true }), [setParams])
  const clearCat = useCallback(() => setParams(p => clearFilter(p), { replace: true }), [setParams])
  const feedRows = useFeedRows(events, catMeta)
  // One category picked: a Follow button for it in front of the chips (signed out -> sign-in sheet).
  const oneCat = singleFilter(catF)
  const catChips = catOptions.length
    ? <div className="flex items-center gap-2">{oneCat && <FollowCategoryButton small kind={oneCat.kind} slug={oneCat.slug} label={filterLabel(catF, catMeta)} />}<div className="min-w-0 flex-1"><CategoryChips options={catOptions} onToggle={toggleCat} /></div></div>
    : null
  const rq = query.trim().toLowerCase()
  const hits = useMemo(() => (results && rq ? sortSearchResults(events.filter(e => matches(e, rq) && (!chip || matchesChip(e, chip)) && matchesFilter(e, catF))) : []), [events, rq, chip, results, catK]) // eslint-disable-line react-hooks/exhaustive-deps
  const openPhoneEvent = useCallback((id) => { closeSearch(); navigate('/?focus=' + encodeURIComponent(id)) }, [navigate])
  const pickResult = useCallback((id) => { if (!wide) { openPhoneEvent(id); return } closeSearch(); setJump({ id, n: Date.now() }) }, [wide, openPhoneEvent])
  // A carousel card on a phone: leave any category filter (the event may not be in it) and jump the swiper to it.
  const pickRow = useCallback((id) => { if (!wide) { openPhoneEvent(id); return } closeSearch(); setParams(p => clearFilter(p), { replace: true }); setJump({ id, n: Date.now() }) }, [wide, openPhoneEvent, setParams])
  // Why a result matched when the card does not show it (lineup / description): "Matched: Mixology Sound".
  const matchNotes = useMemo(() => {
    const m = {}
    if (fq) for (const e of shown) { const n = matchNote(e, fq); if (n) m[e.id] = n }
    return m
  }, [shown, fq])

  // Featured events (paid / free "Feature this event"): up to 2 pinned COPIES just before today's card, and the swiper opens on the first
  // one. Never during a search or a date chip. Nothing featured (or the featured SQL not applied yet) = the list exactly as before.
  const [featured, setFeatured] = useState(() => new Set())
  const [pinSeed, setPinSeed] = useState(() => Math.random())   // which 2 when more are featured: a new pick each time the app opens / refreshes
  const pinned = useMemo(() => insertPins(orderOwnerNye(events), featured, { seed: pinSeed }).list, [events, featured, pinSeed])
  const filtered = active ? shown : pinned
  const gridNow = useMemo(() => new Date(), [events]) // eslint-disable-line react-hooks/exhaustive-deps

  // A shared link (?focus=<id>) only applies to the first load; Refresh goes back to "now".
  const [focusId, setFocusId] = useState(() => params.get('focus'))

  // Owner, Dec 31 2026: swiping back into the past shows only past events with reviews or recap media, most
  // activity first, within the selected city. Search / filter results and the focused event of a direct link stay.
  const [swiperCity] = useSelectedCity()
  const featuredPast = useFeaturedPast()
  const timeline = useMemo(() => {
    if (active) return pinned
    const resolve = cityResolver(pinned)
    const nowT = new Date()
    const inCity = pinned.filter(ev => ev.__pin || eventStatus(ev, nowT) !== 'past' || matchesCity(ev, swiperCity, resolve))
    const keep = [params.get('focus'), focusId, jump?.id].filter(Boolean)
    return featurePastInTimeline(inCity, featuredPast, nowT, { keepIds: keep })
  }, [active, pinned, swiperCity, featuredPast, params, focusId, jump]) // eslint-disable-line react-hooks/exhaustive-deps
  const swiperEvents = active ? shown : timeline
  // `quiet` refreshes in place (no skeleton) when the app comes back to the foreground; the swiper remounts and
  // opens on the next upcoming event again.
  const [epoch, setEpoch] = useState(0)
  const loadedAt = useRef(Date.now())
  const loadSeq = useRef(0)
  const hydrateTimer = useRef(0)
  useEffect(() => () => clearTimeout(hydrateTimer.current), [])
  const load = useCallback(async (focus = null, quiet = false) => {
    const seq = ++loadSeq.current
    clearTimeout(hydrateTimer.current)
    if (!quiet) { setLoading(true); setError('') }

    // Focused phone link (/?focus=<id>, e.g. from /e/:id): show that event immediately in the swiper, then hydrate the
    // full timeline in the background after the focused flyer/video gets the network pipe to itself.
    if (!quiet && !desktop && focus) {
      const one = await loadEventById(focus)
      if (seq !== loadSeq.current) return
      if (one.redirect) { navigate(one.redirect, { replace: true }); return }
      if (one.ev) {
        const resolvedId = one.focusId || one.ev.id
        setEvents([one.ev])
        if (resolvedId !== focus) setFocusId(resolvedId)
        setLoading(false)
        setFeedHydrating(true)
        loadedAt.current = Date.now()
        hydrateTimer.current = setTimeout(async () => {
          const [r, f] = await Promise.all([loadEvents({ focusId: resolvedId }), loadFeatured({ fresh: false })])
          if (seq !== loadSeq.current) return
          setFeatured(f.ids)
          if (!r.error && !r.redirect) {
            setEvents(r.events)
            setMemorials(r.memorials || [])
            if (r.focusId && r.focusId !== resolvedId) setFocusId(r.focusId)
          }
          setFeedHydrating(false)
          loadedAt.current = Date.now()
        }, 1200)
        return
      }
    }

    const [r, f] = await Promise.all([loadEvents({ focusId: focus }), loadFeatured({ fresh: quiet })])
    if (seq !== loadSeq.current) return
    setFeatured(f.ids); if (quiet) setPinSeed(Math.random())
    if (r.error) { if (!quiet) setError(r.error) }
    else if (r.redirect && !quiet) { navigate(r.redirect, { replace: true }); return }
    else { setEvents(r.events); setMemorials(r.memorials || []); if (r.focusId && r.focusId !== focus) setFocusId(r.focusId); if (quiet) setEpoch(n => n + 1) }
    loadedAt.current = Date.now()
    setFeedHydrating(false)
    if (!quiet) setLoading(false)
  }, [desktop, navigate])

  // lg+: a ?focus=<id> link is the event page (below), not a feed load.
  useEffect(() => { if (desktop && focusId) return; load(focusId) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { setFocusId(null); load() }
  const swipeHome = !wide && !!params.get('focus')
  const goCategoryHome = useCallback(() => { closeSearch(); navigate('/') }, [navigate])

  // Pull-to-refresh: re-run the same fetch, then remount the swiper (bump `epoch`) with no focus, so it opens where the screen
  // opens by default: the event happening now, else the next upcoming one. It does NOT keep the card that was on screen.
  const pullRefresh = useCallback(async () => {
    const [r, f] = await Promise.all([loadEvents(), loadFeatured({ fresh: true })])
    if (r.error) return // keep showing what we had
    setFeatured(f.ids); setPinSeed(Math.random())
    setEvents(r.events)
    setMemorials(r.memorials || [])
    setFocusId(pullFocusId())
    setEpoch(n => n + 1)
    loadedAt.current = Date.now()
  }, [])
  // An owner / admin edit or a new cover: swap that one event in place (no reload, so the swiper stays where it is).
  const onEventChanged = useCallback((next) => setEvents(list => list.map(e => (e.id === next.id ? next : e))), [])

  // No manual refresh button: coming back to the app after 10+ minutes reloads the list.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > 10 * 60 * 1000) { setFocusId(null); load(null, true) }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  // Browser pull-to-refresh would fight the page scroller and the horizontal swipe, so it is switched off on this
  // route only (other pages keep it). Returning to the app reloads the list instead.
  useEffect(() => {
    document.documentElement.classList.add('no-ptr')
    return () => document.documentElement.classList.remove('no-ptr')
  }, [])

  // lg+: a shared / saved ?focus=<id> link opens that event's own page (/e/<id>), keeping a package or reserve hint.
  if (desktop && params.get('focus')) {
    const pkgSlug = (params.get('package') || '').toLowerCase()
    return <Navigate replace to={'/e/' + encodeURIComponent(params.get('focus')) + (pkgSlug ? '/' + encodeURIComponent(pkgSlug) : '') + (params.get('reserve') === '1' ? '?reserve=1' : '')} />
  }

  if (loading && desktop) {
    return (
      <div className={SHELL} aria-busy="true" aria-label="Loading events">
        <div className="mx-auto grid w-full max-w-[96rem] grid-cols-3 gap-5 px-6 pt-8 xl:grid-cols-4 2xl:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => <div key={i} className="skeleton aspect-[4/5] !rounded-2xl" />)}
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className={SHELL} aria-busy="true" aria-label="Loading events">
        <div className="mx-auto w-full max-w-xl px-4 pt-3">
          <div className="skeleton mb-4 h-7 w-full" />
          <div className="flex items-stretch px-1">
            <div className="skeleton h-[375px] min-w-0 flex-1 !rounded-xl" />
            <div className="w-12 flex-shrink-0" />
          </div>
          <div className="skeleton mx-1 mt-1 h-8 !rounded" />
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className={`${SHELL} items-center justify-center text-center`}>
        <p className="text-red-400 mb-4">{error}</p>
        <button type="button" onClick={refresh} className="px-5 min-h-[44px] rounded-control bg-brand text-brand-fg font-semibold">Try again</button>
      </div>
    )
  }

  if (events.length === 0) {
    return (
      <div className={`${SHELL} items-center justify-center text-center`}>
        {memorials.map(g => <div key={g.id} className="w-full px-4"><MemorialBanner group={g} /></div>)}
        <p className="text-xl mb-2">No events yet</p>
        <Link to="/create" className="text-brand underline inline-flex min-h-[44px] items-center">Upload a flyer to add the first one</Link>
      </div>
    )
  }

  return (
    <div className={SHELL}>
      {/* Phone event screen opened from the landing / search (?focus=<id>): swipe down goes back to the category Home.
          That screen gives up pull-to-refresh, which uses the same downward gesture; everywhere else keeps it. */}
      {swipeHome ? <SwipeDownHome onHome={goCategoryHome} /> : <PullToRefresh onRefresh={pullRefresh} />}
      <h1 className="sr-only">Events</h1>
      {!active && memorials.length > 0 && (
        <div className="px-4 pt-2">{memorials.map(g => <MemorialBanner key={g.id} group={g} />)}</div>
      )}
      {/* Phones: the floating search + menu buttons live here, NOT inside EventSwiper. The swiper is remounted whenever the
          search query changes (key) and is not rendered at all when nothing matches, so controls inside it were destroyed
          mid-typing (keyboard drops) and vanished completely on "No events match", leaving no way to edit or clear the search. */}
      <div className="relative flex min-h-0 flex-1 flex-col" data-swipe-down-surface="">
        <EventsTopControls chips={catChips || feedRows.length ? <div className="max-h-[58vh] overflow-y-auto overscroll-contain px-3 pb-3">{catChips}{feedRows.length > 0 && <FeedCarousels rows={feedRows} onPick={pickRow} className="mt-3 border-t border-white/10 pt-3" />}</div> : null} />
        {!searchOpen && <ActiveFilterPill label={filterLabel(catF, catMeta)} onClear={clearCat} />}
        {shown.length === 0 ? (
          <p className="px-4 py-10 pt-48 text-center text-sm text-muted-foreground md:pt-10" data-testid="no-match">
            {catOn ? <>No events match {filterLabel(catF, catMeta)}{chip ? <> {chipLabel(chip).toLowerCase()}</> : null}{fq ? <> and “{query.trim()}”</> : null}.</> : fq && chip ? <>No events match “{query.trim()}” for {chipLabel(chip).toLowerCase()}.</> : chip ? <>No events {chipLabel(chip).toLowerCase()}.</> : <>No events match “{query.trim()}”.</>}
          </p>
        ) : desktop ? (
          <Suspense fallback={null}><EventGrid events={shown} now={gridNow} matchNotes={matchNotes} filtered={active} top={catChips ? <div className="mt-3">{catChips}</div> : null} after={!active && feedRows.length ? <FeedCarousels rows={feedRows} className="mt-10 border-t border-border pt-8" /> : null} /></Suspense>
        ) : (!wide && !params.get('focus') && !active) ? (
          <PhoneCategoryLanding events={events} catMeta={catMeta} onPickEvent={openPhoneEvent} />
        ) : (
          <EventSwiper key={`${epoch}:${fq}:${chip || ''}:${catK}:${params.get('focus') || ''}`} events={swiperEvents} matchNotes={matchNotes} focusId={active ? null : (jump?.id || params.get('focus') || focusId)} jumpTo={jump} onEventChanged={onEventChanged} />
        )}
      </div>
      {results && !wide && <SearchResultsSheet query={query.trim()} hits={hits} onPick={pickResult} onEdit={openSearch} onClose={closeSearch} />}
    </div>
  )
}
