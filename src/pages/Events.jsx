import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { loadEvents } from '../lib/events'
import EventSwiper from '../components/EventSwiper'

// The events screen is exactly one phone screen: viewport minus the slim header and the bottom bar (dvh follows the
// browser chrome as it collapses). The card inside scales its flyer to the space that is left.
const FIT = 'mx-auto h-[calc(100dvh-var(--topbar)-env(safe-area-inset-top)-var(--tabbar))] max-w-xl'

export default function Events() {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [params] = useSearchParams()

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
    else { setEvents(r.events); if (quiet) setEpoch(n => n + 1) }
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

  // The swiper pans vertically-friendly but a pull-down at the top of the page would reload the browser tab
  // mid-swipe, so pull-to-refresh is switched off here only (other pages keep it). Returning to the app reloads the list instead.
  useEffect(() => {
    document.documentElement.classList.add('no-ptr')
    return () => document.documentElement.classList.remove('no-ptr')
  }, [])

  if (loading) {
    return (
      <div className={`${FIT} px-3 pt-3`} aria-busy="true" aria-label="Loading events">
        <div className="skeleton mb-3 h-10 w-full" />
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
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <p className="text-red-400 mb-4">{error}</p>
        <button type="button" onClick={refresh} className="px-5 min-h-[44px] rounded-control bg-brand text-brand-fg font-semibold">Try again</button>
      </div>
    )
  }

  if (events.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <p className="text-xl mb-2">No events yet</p>
        <Link to="/create" className="text-brand underline inline-flex min-h-[44px] items-center">Upload a flyer to add the first one</Link>
      </div>
    )
  }

  return (
    <div className={FIT}>
      <h1 className="sr-only">Events</h1>
      <EventSwiper key={epoch} events={events} focusId={focusId} />
    </div>
  )
}
