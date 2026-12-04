import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const DEMO_USER = '00000000-0000-0000-0000-000000000001'

export default function MyTickets() {
  const [slots, setSlots] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase
      .from('ticket_slots')
      .select('*, events(title, venue, event_date)')
      .eq('owner_id', DEMO_USER)
      .order('created_at', { ascending: false })
      .then(({ data }) => { setSlots(data || []); setLoading(false) })
  }, [])

  async function checkIn(id) {
    await supabase.from('ticket_slots').update({
      status: 'checked_in',
      checked_in_at: new Date().toISOString()
    }).eq('id', id)
    setSlots(slots.map(s => s.id === id ? { ...s, status: 'checked_in' } : s))
  }

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="text-2xl sm:text-3xl font-bold text-brand mb-5">My Tickets</h1>
      {loading && (
        <div className="space-y-4" aria-busy="true" aria-label="Loading tickets">
          {[0, 1].map(i => <div key={i} className="skeleton h-44" />)}
        </div>
      )}
      {!loading && slots.length === 0 && <p className="text-gray-400">No tickets yet.</p>}
      <div className="space-y-4">
        {slots.map(slot => (
          <div key={slot.id} className="card p-5">
            <div className="flex justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-bold break-words">{slot.events?.title}</h2>
                <p className="text-sm text-gray-400">{slot.events?.venue}</p>
              </div>
              <span className="h-fit shrink-0 text-xs px-2 py-1 rounded-full bg-brand/20 text-brand">{slot.status}</span>
            </div>
            <div className="mt-4 text-center font-mono text-2xl tracking-widest bg-raised py-3 rounded-control">
              {slot.entry_code || '------'}
            </div>
            {slot.status !== 'checked_in' && (
              <button onClick={() => checkIn(slot.id)} className="mt-3 w-full min-h-[44px] bg-brand text-brand-fg font-bold rounded-control text-sm">
                Check In
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
