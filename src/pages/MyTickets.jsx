import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getMine } from '../lib/rsvpApi'
import { ticketPath, perkText } from '../lib/rsvp'
import { formatDateRange, formatTimeRange } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { useAuth } from '../lib/auth'
import SignInPanel from '../components/SignInPanel'

// /tickets (My Tickets): the signed-in account's reservations, each opening its private ticket page with the QR code.
// The list comes from /api/rsvp/mine, which only returns reservations whose user_id is the caller.
export default function MyTickets() {
  const { ready, user } = useAuth()
  const [list, setList] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!user) return
    let live = true
    setList(null); setError('')
    getMine().then(r => { if (live) setList(r.reservations || []) }, e => { if (live) { setList([]); setError(e.message || 'Could not load your tickets') } })
    return () => { live = false }
  }, [user])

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
            <Link key={t.token} to={ticketPath(t.token)} className="card block p-4" data-testid="my-ticket">
              <div className="flex justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-bold break-words">{eventTitle(ev)}</h2>
                  {when && <p className="text-sm text-gray-400">{when}</p>}
                  {ev.venue && <p className="text-sm text-gray-400">{ev.venue}</p>}
                  <p className="mt-1 text-xs text-gray-400">{t.name} · {t.party_size === 1 ? '1 guest' : `${t.party_size} guests`}</p>
                  {perkText(ev.rsvp_perk) && <p className="text-xs text-muted-foreground">Reservation perk: {perkText(ev.rsvp_perk)}</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {t.checked_in_at && <span className="rounded-full bg-primary/15 px-2 py-1 text-xs font-semibold text-primary">Checked in</span>}
                  {off && <span className="rounded-full bg-red-500/15 px-2 py-1 text-xs font-semibold text-red-300">{ev.status}</span>}
                </div>
              </div>
              <p className="mt-2 text-xs text-brand">Open ticket with QR code ›</p>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
