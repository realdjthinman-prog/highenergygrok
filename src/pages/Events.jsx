import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { loadEvents } from '../lib/events'
import EventSwiper from '../components/EventSwiper'
import { SearchIcon, CloseIcon } from '../components/Icons'
import { eventTitle } from '../lib/text'
import { entertainersOf } from '../lib/follow'
import { organizersOf } from '../lib/organizer'

// The original's page shell: fixed inset-0 with 64px (+ notch) above for the header and the bottom tab bar below,
// overflow hidden, a flex column of [compact search | tab strip + scrolling card]. (Deviation: the bottom reserve is
// the tab bar's real height including the home-indicator inset, not a bare 56px.)
const SHELL = 'fixed inset-0 z-30 flex flex-col overflow-hidden pt-[calc(4rem+env(safe-area-inset-top))] pb-[var(--tabbar)]'

// Compact search, as in the original (event-search-bar.tsx compact variant): h-8 input in a 49px blurred bar.
function SearchBar({ value, onChange }) {
  return (
    <div className="border-b border-border bg-ink/95 backdrop-blur-sm">
      <div className="mx-auto w-full max-w-xl px-4 py-2">
        <div className="relative">
          <SearchIcon className="absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" width="16" height="16" />
          <input
            type="search"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Search events, venues, performers..."
            aria-label="Search events, venues, performers"
            className="h-8 w-full rounded-md border border-input bg-transparent pl-8 pr-8 text-sm placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none"
          />
          {value && (
            <button type="button" onClick={() => onChange('')} aria-label="Clear search" className="absolute right-1 top-0 flex h-8 w-8 items-center justify-center text-muted-foreground">
              <CloseIcon width="14" height="14" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

const matches = (ev, q) => {
  const hay = [eventTitle(ev), ev.venue, ev.venue_address, ev.city, ...organizersOf(ev), ev.description, ...entertainersOf(ev).map(e => e.name)].filter(Boolean).join(' ').toLowerCase()
  return q.split(/\s+/).every(w => hay.includes(w))
}

export default function Events() {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [params] = useSearchParams()
  const [query, setQuery] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setQ(query.trim().toLowerCase()), 200); return () => clearTimeout(t) }, [query])
  const shown = useMemo(() => (q ? events.filter(e => matches(e, q)) : events), [events, q])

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
    else { setEvents(r.events); if (r.focusId && r.focusId !== focus) setFocusId(r.focusId); if (quiet) setEpoch(n => n + 1) }
    loadedAt.current = Date.now()
    if (!quiet) setLoading(false)
  }, [])

  useEffect(() => { load(focusId) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { setFocusId(null); load() }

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
        <p className="text-xl mb-2">No events yet</p>
        <Link to="/create" className="text-brand underline inline-flex min-h-[44px] items-center">Upload a flyer to add the first one</Link>
      </div>
    )
  }

  return (
    <div className={SHELL}>
      <h1 className="sr-only">Events</h1>
      <SearchBar value={query} onChange={setQuery} />
      {shown.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">No events match “{query.trim()}”.</p>
      ) : (
        <div className="min-h-0 flex-1">
          <EventSwiper key={`${epoch}:${q}`} events={shown} focusId={q ? null : focusId} />
        </div>
      )}
    </div>
  )
}
