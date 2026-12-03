import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { RefreshIcon } from '../components/Icons'
import { supabase } from '../lib/supabase'
import { sortChronological, todayKey, addDays } from '../lib/eventTime'
import EventSwiper from '../components/EventSwiper'

const PAST_LIMIT = 60
const UPCOMING_LIMIT = 150

export default function Events() {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [params] = useSearchParams()

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    // Pivot one day back so an event that started last night and runs past midnight is still fetched.
    const pivot = addDays(todayKey('America/Detroit'), -1)
    const [recent, past] = await Promise.all([
      supabase.from('events').select('*').gte('event_date', pivot).order('event_date', { ascending: true }).limit(UPCOMING_LIMIT),
      supabase.from('events').select('*').lt('event_date', pivot).order('event_date', { ascending: false }).limit(PAST_LIMIT),
    ])
    const err = recent.error || past.error
    if (err) setError(err.message || 'Could not load events')
    else setEvents(sortChronological([...(past.data || []), ...(recent.data || [])]))
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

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
        <div className="card p-3 sm:p-5">
          <div className="skeleton h-6 w-28 rounded-full mb-3" />
          <div className="skeleton h-7 w-4/5 mb-4" />
          <div className="grid grid-cols-[42%_minmax(0,1fr)] gap-3">
            <div className="skeleton aspect-[4/5] rounded-control" />
            <div className="space-y-3">
              <div className="skeleton h-8 w-4/5" /><div className="skeleton h-5 w-1/2" />
              <div className="skeleton h-5 w-full" /><div className="skeleton h-5 w-2/3" />
              <div className="skeleton h-8 w-full" />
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
        <button type="button" onClick={load} className="px-5 min-h-[44px] rounded-control bg-brand text-brand-fg font-semibold">Try again</button>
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
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold mb-1">Events</h1>
          <p className="text-gray-400 text-sm">Swipe through the scene in date order: past, happening now, and upcoming.</p>
        </div>
        <button type="button" onClick={load} className="touch shrink-0 rounded-full bg-raised text-gray-300" aria-label="Refresh events">
          <RefreshIcon width="20" height="20" />
        </button>
      </div>
      <EventSwiper events={events} focusId={params.get('focus')} />
    </div>
  )
}
