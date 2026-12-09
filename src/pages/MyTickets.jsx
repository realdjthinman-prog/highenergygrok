import { useEffect, useState } from 'react'
import { getMine } from '../lib/rsvpApi'

import { formatDateRange, formatTimeRange } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { useAuth } from '../lib/auth'
import SignInPanel from '../components/SignInPanel'
import TicketQrSheet from '../components/TicketQrSheet'
import FlyerImage from '../components/FlyerImage'
import { supabase } from '../lib/supabase'

// /tickets (My Tickets): the signed-in account's reservations, each opening its private ticket page with the QR code.
// The list comes from /api/rsvp/mine, which only returns reservations whose user_id is the caller.
export default function MyTickets() {
  const { ready, user } = useAuth()
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)          // the ticket whose QR sheet is open
  const [flyers, setFlyers] = useState({})        // event_id -> flyer_url (the ticket API doesn't return flyers)

  useEffect(() => {
    if (!user) return
    let live = true
    setList(null); setError('')
    getMine().then(r => { if (live) setList(r.reservations || []) }, e => { if (live) { setList([]); setError(e.message || 'Could not load your tickets') } })
    return () => { live = false }
  }, [user])

  useEffect(() => {
    const ids = [...new Set((list || []).map(t => t.event?.id).filter(Boolean))]
    if (!ids.length) return
    let live = true
    supabase.from('events').select('id, flyer_url').in('id', ids).then(({ data }) => {
      if (live && Array.isArray(data)) setFlyers(Object.fromEntries(data.map(e => [e.id, e.flyer_url])))
    }, () => {})
    return () => { live = false }
  }, [list])

  if (!ready) return <p className="p-6 text-sm text-gray-400" role="status">Checking sign-in…</p>
  if (!user) return <div className="mx-auto max-w-xl"><SignInPanel next="/tickets" title="Sign in to see your tickets" blurb="Your reservations are saved to your account." /></div>

  return (
    <div className="mx-auto max-w-2xl" data-testid="my-tickets">
      <h1 className="mb-5 text-2xl font-bold text-brand sm:text-3xl">My Tickets</h1>
      {list === null && <div className="space-y-4" aria-busy="true" aria-label="Loading tickets">{[0, 1].map(i => <div key={i} className="skeleton h-28" />)}</div>}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      {list && !error && list.length === 0 && <p className="text-gray-400">No tickets yet. Open an event with RSVP and tap Reserve.</p>}
      <div className="space-y-3">
        {(list || []).map(t => {
          const ev = t.event || {}
          const when = [formatDateRange(ev), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' · ')
          const off = ev.status === 'cancelled' || ev.status === 'postponed'
          return (
            <button key={t.token} type="button" onClick={() => setOpen(t)} className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-2.5 text-left" data-testid="my-ticket">
              <span className="block h-[84px] w-[68px] shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                <FlyerImage src={flyers[ev.id] || ev.flyer_url} alt="" className="h-full w-full object-cover" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-display text-base font-bold uppercase tracking-wide break-words">{eventTitle(ev)}</span>
                {when && <span className="mt-0.5 block text-sm text-primary">{when}</span>}
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                {t.checked_in_at && <span className="rounded-full bg-primary/15 px-2 py-1 text-xs font-semibold text-primary">Checked in</span>}
                {off && <span className="rounded-full bg-red-500/15 px-2 py-1 text-xs font-semibold text-red-300">{ev.status}</span>}
              </span>
            </button>
          )
        })}
      </div>
      {open && <TicketQrSheet ticket={open} onClose={() => setOpen(null)} onPayPref={(token, k) => setList(l => (l || []).map(t => (t.token === token ? { ...t, pay_pref: k } : t)))} />}
    </div>
  )
}
