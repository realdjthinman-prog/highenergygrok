import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { loadEvents } from '../lib/events'
import EventSwiper from '../components/EventSwiper'
import MemorialBanner from '../components/MemorialBanner'
import { closeSearch, useEventSearch } from '../lib/eventSearch'
import { eventTitle } from '../lib/text'
import { entertainersOf } from '../lib/follow'
import { organizersOf } from '../lib/organizer'
import { buildTabs } from '../lib/timelineTabs'

// Phones (< 768px, Tailwind md). The date-group filter only exists there.
function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const on = () => setPhone(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return phone
}

// The original's page shell: fixed inset-0 with 64px (+ notch) above for the header and the bottom tab bar below,
// overflow hidden, a flex column of [tab strip + scrolling card]. (Deviations: the compact search bar is gone, search is
// an icon in the top bar; and the bottom reserve is the tab bar's real height including the home-indicator inset.)
const SHELL = 'fixed inset-0 z-30 flex flex-col overflow-hidden pt-[calc(env(safe-area-inset-top)+16px)] pb-[var(--tabbar)] md:pt-[calc(4rem+env(safe-area-inset-top))]'

const matches = (ev, q) => {
  const hay = [eventTitle(ev), ev.venue, ev.venue_address, ev.city, ...organizersOf(ev), ev.description, ...entertainersOf(ev).map(e => e.name)].filter(Boolean).join(' ').toLowerCase()
  return q.split(/\s+/).every(w => hay.includes(w))
}

export default function Events() {
  const [events, setEvents] = useState([])
  const [memorials, setMemorials] = useState([])
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [params] = useSearchParams()
  const { query } = useEventSearch()
  useEffect(() => closeSearch, []) // leaving the page leaves search; coming back starts clean
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setQ(query.trim().toLowerCase()), 200); return () => clearTimeout(t) }, [query])
  const shown = useMemo(() => (q ? events.filter(e => matches(e, q)) : events), [events, q])

  // Date-group filter (the groups that used to be written above the flyer). The groups come from the same buildTabs as before,
  // built on the searched list. Phones only: on desktop the heading bar still shows the groups.
  const [dateFilter, setDateFilter] = useState(null)
  const [filterOpen, setFilterOpen] = useState(false)
  const now = useMemo(() => new Date(), [shown]) // eslint-disable-line react-hooks/exhaustive-deps
  const dateTabs = useMemo(() => {
    const all = buildTabs(shown, now).filter(t => t.id !== 'upcoming')
    // Filter chips: what is on now and coming up first (in date order), then the past, most recent first.
    return [...all.filter(t => t.section !== 'then'), ...all.filter(t => t.section === 'then').reverse()]
  }, [shown, now])
  const phone = usePhone()
  const activeTab = phone && dateFilter ? dateTabs.find(t => t.id === dateFilter) : null
  const filtered = useMemo(() => (activeTab ? activeTab.items.map(i => shown[i]).filter(Boolean) : shown), [activeTab, shown])

  // A shared link (?focus=<id>) only applies to the first load; Refresh goes back to "now".
  const [focusId, setFocusId] = useState(() => params.get('focus'))
  // `quiet` refreshes in place (no skeleton) when the app comes back to the foreground; the swiper remounts and
  // opens on the next upcoming event again.
  const [epoch, setEpoch] = useState(0)
  const loadedAt = useRef(Date.now())
  const load = useCallback(async (focus = null, quiet = false) => {
    if (!quiet) { setLoading(true); setError('') }
    const r = await loadEvents({ focusId: focus })
    if (r.error) { if (!quiet) setError(r.error) }
    else if (r.redirect && !quiet) { navigate(r.redirect, { replace: true }); return }
    else { setEvents(r.events); setMemorials(r.memorials || []); if (r.focusId && r.focusId !== focus) setFocusId(r.focusId); if (quiet) setEpoch(n => n + 1) }
    loadedAt.current = Date.now()
    if (!quiet) setLoading(false)
  }, [])

  useEffect(() => { load(focusId) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { setFocusId(null); load() }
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
      <h1 className="sr-only">Events</h1>
      {!q && memorials.length > 0 && (
        <div className="px-4 pt-2">{memorials.map(g => <MemorialBanner key={g.id} group={g} />)}</div>
      )}
      {shown.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">No events match “{query.trim()}”.</p>
      ) : (
        <div className="min-h-0 flex-1">
          <EventSwiper key={`${epoch}:${q}:${activeTab ? activeTab.id : ''}`} events={filtered} focusId={q ? null : focusId} onEventChanged={onEventChanged}
            dateTabs={dateTabs} dateFilter={activeTab ? activeTab.id : null} onDateFilter={setDateFilter} filterOpen={filterOpen} setFilterOpen={setFilterOpen} />
        </div>
      )}
    </div>
  )
}
