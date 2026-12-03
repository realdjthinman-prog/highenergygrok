import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const DEMO_USER = '00000000-0000-0000-0000-000000000001'

export default function MyTickets() {
  const [slots, setSlots] = useState([])

  useEffect(() => {
    supabase
      .from('ticket_slots')
      .select('*, events(title, venue, event_date)')
      .eq('owner_id', DEMO_USER)
      .order('created_at', { ascending: false })
      .then(({ data }) => setSlots(data || []))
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
      <h1 className="text-3xl font-bold text-pink-500 mb-6">My Tickets</h1>
      {slots.length === 0 && <p className="text-gray-500">No tickets yet.</p>}
      <div className="space-y-4">
        {slots.map(slot => (
          <div key={slot.id} className="bg-zinc-900 rounded-2xl p-5 border border-zinc-800">
            <div className="flex justify-between">
              <div>
                <h2 className="font-bold">{slot.events?.title}</h2>
                <p className="text-sm text-gray-400">{slot.events?.venue}</p>
              </div>
              <span className="text-xs px-2 py-1 rounded-full bg-pink-900 text-pink-300">{slot.status}</span>
            </div>
            <div className="mt-4 text-center font-mono text-2xl tracking-widest bg-zinc-800 py-3 rounded-xl">
              {slot.entry_code || '------'}
            </div>
            {slot.status !== 'checked_in' && (
              <button onClick={() => checkIn(slot.id)} className="mt-3 w-full bg-pink-600 py-2 rounded-xl text-sm">
                Check In
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
