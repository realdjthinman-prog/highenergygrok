import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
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

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto animate-pulse" aria-busy="true">
        <div className="h-10 bg-zinc-900 rounded-full mb-3" />
        <div className="h-[28rem] bg-zinc-900 rounded-2xl" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="max-w-3xl mx-auto text-center py-16">
        <p className="text-red-400 mb-4">{error}</p>
        <button type="button" onClick={load} className="px-5 py-2.5 rounded-xl bg-pink-600 font-semibold">Try again</button>
      </div>
    )
  }

  if (events.length === 0) {
    return (
      <div className="max-w-3xl mx-auto text-center py-16">
        <p className="text-xl mb-2">No events yet</p>
        <Link to="/create" className="text-pink-400 underline">Upload a flyer to add the first one</Link>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto">
      <h1 className="text-2xl sm:text-3xl font-bold mb-1">Events</h1>
      <p className="text-gray-400 text-sm mb-4">Swipe through the scene in date order: past, happening now, and upcoming.</p>
      <EventSwiper events={events} focusId={params.get('focus')} />
    </div>
  )
}
