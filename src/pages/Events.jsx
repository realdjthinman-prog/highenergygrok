import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import FlyerImage from '../components/FlyerImage'

export default function Events() {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase
      .from('events')
      .select('*')
      .or('is_hidden.is.null,is_hidden.eq.false') // events.is_hidden is added by migration 20261203000000
      .order('event_date', { ascending: false })
      .limit(40)
      .then(({ data }) => {
        setEvents(data || [])
        setLoading(false)
      })
  }, [])

  if (loading) return <p className="text-gray-400">Loading events…</p>

  return (
    <div>
      <h1 className="text-3xl font-bold mb-6">Upcoming Events</h1>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
        {events.map(ev => (
          <div key={ev.id} className="bg-zinc-900 rounded-2xl overflow-hidden border border-zinc-800">
            <FlyerImage src={ev.flyer_url} alt={ev.title} className="w-full h-48 object-cover" />
            <div className="p-4">
              <h2 className="font-bold line-clamp-2">{ev.title}</h2>
              <p className="text-sm text-gray-400 mt-1">{ev.venue}</p>
              <p className="text-xs text-pink-400 mt-1">
                {ev.event_date ? new Date(ev.event_date).toLocaleDateString() : ''}
              </p>
              {ev.ticket_pricing_tiers?.length > 0 && (
                <p className="text-xs text-gray-500 mt-2">
                  {ev.ticket_pricing_tiers.length} ticket tier(s)
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
