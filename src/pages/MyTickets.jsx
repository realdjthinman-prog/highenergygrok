import { useEffect, useState } from 'react'
import { pt } from '../lib/pointerCopy'
import { getMine } from '../lib/rsvpApi'
import { tierChip, payState } from '../lib/rsvp'
import { myTicketsStore } from '../lib/myTicketsStore'
import { TicketIcon, UserIcon, CardIcon, RefundIcon } from '../components/Icons'

import { formatDateRange, formatTimeRange } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { useAuth } from '../lib/auth'
import SignInPanel from '../components/SignInPanel'
import TicketQrSheet from '../components/TicketQrSheet'
import FlyerImage from '../components/FlyerImage'
import { supabase } from '../lib/supabase'
import { engineOn } from '../lib/ticketApi'
import MySeats from '../components/tix/MySeats'

// /tickets (My Tickets): the signed-in account's reservations, each opening its private ticket page with the QR code.
// The list comes from /api/rsvp/mine, which only returns reservations whose user_id is the caller. Several tickets for one event are
// each their own row (own QR); the tier name and guest count tell them apart.
// On the ticket engine (VITE_TICKET_ENGINE=1, or the dev stub) My Tickets lists seats (MySeats); otherwise the legacy reservation list.
export default function MyTickets() {
  const { ready, user } = useAuth()
  if (engineOn() && ready && user) return <MySeats />
  return <LegacyMyTickets />
}

function LegacyMyTickets() {
  const { ready, user } = useAuth()
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)          // the ticket whose QR sheet is open
  const [flyers, setFlyers] = useState({})        // event_id -> flyer_url (the ticket API doesn't return flyers)

  useEffect(() => {
    if (!user) return
    let live = true
    setList(null); setError('')
    getMine().then(r => { if (live) { setList(r.reservations || []); myTicketsStore.attach(user.id) } }, e => { if (live) { setList([]); setError(e.message || 'Could not load your tickets') } })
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
    <div className="page-content mx-auto" data-testid="my-tickets">
      <h1 className="mb-5 text-2xl font-bold text-brand sm:text-3xl">My Tickets</h1>
      {list === null && <div className="space-y-4" aria-busy="true" aria-label="Loading tickets">{[0, 1].map(i => <div key={i} className="skeleton h-28" />)}</div>}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      {list && !error && list.length === 0 && <p className="text-gray-400">{pt("No tickets yet. Open an event with RSVP and tap Reserve.")}</p>}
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
                <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/75">
                  {tierChip(t).name && <span className="inline-flex min-w-0 items-center gap-1" data-testid="my-ticket-tier"><TicketIcon width="14" height="14" className="shrink-0 text-white/50" /><span className="break-words">{tierChip(t).name}{tierChip(t).price ? ` · ${tierChip(t).price}` : ''}</span></span>}
                  <span className="inline-flex items-center gap-1 tabular-nums" aria-label={Number(t.party_size) === 1 ? '1 guest' : `${t.party_size} guests`}><UserIcon width="14" height="14" className="text-white/50" />{t.party_size || 1}</span>
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                {payState(t) === 'paid' && <span className="booked-chip inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold" data-testid="my-ticket-paid" aria-label="Paid"><CardIcon width="14" height="14" />Paid</span>}
                {payState(t) === 'refunded' && <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-1 text-xs font-semibold text-red-300" data-testid="my-ticket-refunded" aria-label="Refunded"><RefundIcon width="14" height="14" />Refunded</span>}
                {payState(t) === 'pending' && <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-primary/25 border-t-primary" role="status" aria-label="Confirming payment" data-testid="my-ticket-pending" />}
                {t.checked_in_at && <span className="rounded-full bg-primary/15 px-2 py-1 text-xs font-semibold text-primary">Checked in</span>}
                {off && <span className="rounded-full bg-red-500/15 px-2 py-1 text-xs font-semibold text-red-300">{ev.status}</span>}
              </span>
            </button>
          )
        })}
      </div>
      {open && <TicketQrSheet ticket={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
