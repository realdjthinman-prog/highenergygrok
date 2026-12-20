import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { splitDoorEvents } from '../../lib/doorHome'
import { formatDateRange } from '../../lib/eventTime'
import { eventTitle } from '../../lib/text'
import { ScanIcon } from '../../components/Icons'
import { DoorStaffButton } from '../../components/tix/DoorStaffSheet'

// /door: the Door hub (main menu -> Door). Lists the events whose door this account can open, one tap into /door/<id> (scanner, counts,
// guest list). Admins see every event (admin_list_events); everyone else their own (my_events). Coming up soonest first, then earlier
// events from the last 30 days.
function Row({ ev, past = false }) {
  const title = eventTitle(ev)
  return (
    <li className="overflow-hidden rounded-2xl bg-white/[0.05] ring-1 ring-white/10 hover:ring-brand/50">
      <Link to={'/door/' + encodeURIComponent(ev.id)} data-testid="door-home-event" data-event-id={ev.id}
        className="flex min-h-[60px] items-center gap-3 px-4 py-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${past ? 'bg-white/[0.06] text-white/60' : 'bg-brand/15 text-brand'}`} aria-hidden="true"><ScanIcon width="20" height="20" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{title}</span>
          <span className="block truncate text-[13px] text-white/55">{[formatDateRange(ev), ev.venue].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="shrink-0 text-[13px] font-semibold text-brand">Door</span>
      </Link>
      {/* Same "Door staff" sheet as the key button on /door/<id>: the door link (copy / share / QR), e-mail a code to a staffer, phones. */}
      <DoorStaffButton ctx={{ eventId: ev.id }} title={title} variant="hub" />
    </li>
  )
}

export default function DoorHome() {
  const { user, isAdmin } = useAuth()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    ;(async () => {
      setError('')
      try {
        if (isAdmin) {
          const { data, error: err } = await supabase.rpc('admin_list_events', { p_query: null, p_day: null, p_filter: 'all', p_limit: 100, p_offset: 0 })
          if (!err) { if (live) setRows(Array.isArray(data?.rows) ? data.rows : []); return }
          // admin list unavailable: fall back to the admin's own events
          const mine = await supabase.rpc('my_events')
          if (mine.error) throw err
          if (live) setRows(Array.isArray(mine.data) ? mine.data : [])
        } else {
          const { data, error: err } = await supabase.rpc('my_events')
          if (err) throw err
          if (live) setRows(Array.isArray(data) ? data : [])
        }
      } catch (e) {
        if (live) { setError('Could not load your events. Please try again.'); setRows([]) }
      }
    })()
    return () => { live = false }
  }, [isAdmin, user?.id])
  const { upcoming, earlier } = splitDoorEvents(rows || [])
  return (
    <div className="mx-auto max-w-md space-y-5 pb-6" data-testid="door-home">
      <div>
        <h1 className="flex items-center gap-2 font-display text-[26px] font-semibold"><ScanIcon width="24" height="24" className="text-brand" /> Door</h1>
        <p className="mt-1 text-sm text-white/55">Pick an event to open its door: the scanner, the paid and reserved counts, and the guest list. Share the staff link and e-mail staff their code from each event.</p>
      </div>
      {rows === null ? (
        <p className="text-sm text-white/50" role="status">Loading…</p>
      ) : error ? (
        <p className="text-sm text-red-300" role="alert">{error}</p>
      ) : upcoming.length + earlier.length === 0 ? (
        <div className="rounded-2xl bg-white/[0.05] p-4 text-sm text-white/65 ring-1 ring-white/10" data-testid="door-home-empty">
          No events to open the door for yet. <Link to="/me/events" className="text-brand underline">My events</Link>
        </div>
      ) : (
        <>
          {upcoming.length > 0 && (
            <section aria-labelledby="door-upcoming">
              <h2 id="door-upcoming" className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-white/45">Coming up</h2>
              <ul className="space-y-2">{upcoming.map(ev => <Row key={ev.id} ev={ev} />)}</ul>
            </section>
          )}
          {earlier.length > 0 && (
            <section aria-labelledby="door-earlier">
              <h2 id="door-earlier" className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-white/45">Earlier</h2>
              <ul className="space-y-2">{earlier.map(ev => <Row key={ev.id} ev={ev} past />)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}
