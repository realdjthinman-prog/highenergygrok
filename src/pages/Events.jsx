import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { RefreshIcon } from '../components/Icons'
import { loadEvents, loadOlderEvents, mergeEvents } from '../lib/events'
import EventSwiper from '../components/EventSwiper'

export default function Events() {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [past, setPast] = useState({ loaded: 0, hasMore: false })
  const [params] = useSearchParams()

  // A shared link (?focus=<id>) only applies to the first load; Refresh goes back to "now".
  const [focusId, setFocusId] = useState(() => params.get('focus'))
  const load = useCallback(async (focus = null) => {
    setLoading(true)
    setError('')
    const r = await loadEvents({ focusId: focus })
    if (r.error) setError(r.error)
    else { setEvents(r.events); setPast({ loaded: r.pastLoaded, hasMore: r.hasMorePast }) }
    setLoading(false)
  }, [])

  // Older past series, a page at a time, when the swiper reaches its oldest slide.
  const loadOlder = useCallback(async () => {
    const r = await loadOlderEvents(past.loaded)
    if (r.error) { setPast(p => ({ ...p, hasMore: false })); return }
    setEvents(cur => mergeEvents(cur, r.events))
    setPast(p => ({ loaded: p.loaded + r.events.length, hasMore: r.hasMore }))
  }, [past.loaded])

  useEffect(() => { load(focusId) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { setFocusId(null); load() }

  // The swiper pans vertically-friendly but a pull-down at the top of the page would reload the browser tab
  // mid-swipe, so pull-to-refresh is switched off here only (other pages keep it). Refresh button replaces it.
  useEffect(() => {
    document.documentElement.classList.add('no-ptr')
    return () => document.documentElement.classList.remove('no-ptr')
  }, [])

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto" aria-busy="true" aria-label="Loading events">
        <div className="skeleton h-8 w-32 mb-2" />
        <div className="skeleton h-4 w-3/4 mb-5" />
        <div className="flex items-center justify-between mb-3">
          <div className="skeleton h-11 w-11 rounded-full" />
          <div className="skeleton h-8 w-28" />
          <div className="skeleton h-11 w-11 rounded-full" />
        </div>
        <div className="px-1">
          <div className="skeleton h-6 w-28 rounded-full mb-3" />
          <div className="skeleton h-8 w-4/5 mb-5" />
          <div className="grid grid-cols-[42%_minmax(0,1fr)] gap-4">
            <div className="skeleton aspect-[4/5] rounded-[1.75rem]" />
            <div className="space-y-3">
              <div className="skeleton h-8 w-4/5" /><div className="skeleton h-5 w-1/2" />
              <div className="skeleton h-5 w-full" /><div className="skeleton h-8 w-2/3 rounded-full" />
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="max-w-3xl mx-auto text-center py-16">
        <p className="text-red-400 mb-4">{error}</p>
        <button type="button" onClick={refresh} className="px-5 min-h-[44px] rounded-control bg-brand text-brand-fg font-semibold">Try again</button>
      </div>
    )
  }

  if (events.length === 0) {
    return (
      <div className="max-w-3xl mx-auto text-center py-16">
        <p className="text-xl mb-2">No events yet</p>
        <Link to="/create" className="text-brand underline inline-flex min-h-[44px] items-center">Upload a flyer to add the first one</Link>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight sm:text-3xl">Events</h1>
        <button type="button" onClick={refresh} className="touch shrink-0 rounded-full bg-white/[0.07] text-gray-300" aria-label="Refresh events">
          <RefreshIcon width="20" height="20" />
        </button>
      </div>
      <EventSwiper events={events} focusId={focusId} hasMorePast={past.hasMore} onLoadOlder={loadOlder} />
    </div>
  )
}
