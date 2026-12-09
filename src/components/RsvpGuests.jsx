import { useCallback, useEffect, useMemo, useState } from 'react'
import RsvpScanner, { canScan } from './RsvpScanner'
import { getGuests, checkIn } from '../lib/rsvpApi'
import { filterGuests, totalsLine, capacityLine, tokenFromScan, perkText } from '../lib/rsvp'

const input = 'min-h-[44px] w-full rounded-control bg-raised px-3 text-base'

// The guest list for one event (owner / admin; the API re-checks): counts, who has checked in, a check-in / undo button per guest,
// a camera scan where the browser supports it and a code box everywhere. Door staff see the reservation perk on every scan.
export default function RsvpGuests({ ev }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [code, setCode] = useState('')
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState(null)   // { tone: 'ok'|'warn'|'bad', text, perk }

  const load = useCallback(async () => {
    try { setData(await getGuests(ev.id)); setError('') } catch (e) { setError(e.status === 403 ? 'Only the event’s owner or an admin can see the guest list.' : e.message || 'Could not load the guest list') }
  }, [ev.id])
  useEffect(() => { load() }, [load])

  const apply = (out) => setData(d => {
    if (!d) return d
    const guests = d.guests.map(g => (g.token === out.token ? { ...g, checked_in_at: out.checked_in_at } : g))
    const sum = (list) => list.reduce((n, g) => n + g.party_size, 0)
    return { ...d, guests, totals: { ...d.totals, checked_in: sum(guests.filter(g => g.checked_in_at)) } }
  })

  const run = useCallback(async (token, undo = false) => {
    setBusy(token)
    try {
      const out = await checkIn(token, { undo, eventId: ev.id })
      apply(out)
      const who = `${out.name} · ${out.party_size === 1 ? '1 guest' : `${out.party_size} guests`}`
      if (out.status === 'already_checked_in') setResult({ tone: 'warn', text: `Already checked in: ${who}`, perk: perkText(out.rsvp_perk) })
      else if (out.status === 'undone') setResult({ tone: 'warn', text: `Check-in undone: ${who}`, perk: '' })
      else setResult({ tone: 'ok', text: `Checked in: ${who}`, perk: perkText(out.rsvp_perk) })
    } catch (e) {
      setResult({ tone: 'bad', text: e.status === 404 ? 'No reservation with that code' : e.message || 'Could not check in', perk: '' })
    }
    setBusy('')
  }, [ev.id])

  const onScan = useCallback((text) => {
    const t = tokenFromScan(text)
    if (t) run(t); else setResult({ tone: 'bad', text: 'That is not a ticket code', perk: '' })
  }, [run])

  const shown = useMemo(() => filterGuests(data?.guests, q), [data, q])
  const perk = perkText(data?.event?.rsvp_perk ?? ev.rsvp_perk)
  const tone = { ok: 'bg-primary/15 text-primary', warn: 'bg-raised text-foreground', bad: 'bg-red-500/15 text-red-300' }

  if (error) return <p className="p-4 text-sm text-red-400" role="alert">{error}</p>
  if (!data) return <p className="p-4 text-sm text-gray-400" role="status">Loading…</p>
  return (
    <div className="space-y-3 p-4" data-testid="rsvp-guests">
      <div>
        <p className="text-sm font-semibold" data-testid="rsvp-totals">{totalsLine(data.totals)}</p>
        {capacityLine(data.event.rsvp_capacity, data.totals.guests) && <p className="text-xs text-gray-400">{capacityLine(data.event.rsvp_capacity, data.totals.guests)}</p>}
        {perk && <p className="text-xs text-gray-400">Perk: {perk}</p>}
      </div>

      {result && (
        <p className={`rounded-control p-3 text-sm ${tone[result.tone]}`} role="status" data-testid="rsvp-result">
          {result.text}
          {result.perk && <span className="mt-1 block text-xs font-semibold" data-testid="rsvp-result-perk">Perk: {result.perk}</span>}
        </p>
      )}

      {scanning
        ? <RsvpScanner onCode={onScan} onClose={() => setScanning(false)} />
        : canScan() && <button type="button" onClick={() => setScanning(true)} className="touch w-full rounded-control bg-brand px-3 font-semibold text-brand-fg" data-testid="rsvp-scan">Scan a ticket</button>}

      <form onSubmit={e => { e.preventDefault(); const t = tokenFromScan(code); if (t) { run(t); setCode('') } else setResult({ tone: 'bad', text: 'Paste the 32-character code or the ticket link', perk: '' }) }} className="flex gap-2">
        <input value={code} onChange={e => setCode(e.target.value)} placeholder="Ticket code or link" aria-label="Ticket code or link" className={input} data-testid="rsvp-code" autoCapitalize="none" autoCorrect="off" />
        <button type="submit" className="touch shrink-0 rounded-control bg-raised px-4 text-sm font-semibold">Check in</button>
      </form>

      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name or email" aria-label="Search guests" className={input} />
      {data.guests.length === 0 && <p className="text-sm text-gray-400">No reservations yet.</p>}
      <ul className="divide-y divide-white/10" data-testid="rsvp-list">
        {shown.map(g => (
          <li key={g.token} className="flex items-center gap-3 py-2" data-testid="rsvp-guest">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{g.name} <span className="text-gray-400">· {g.party_size === 1 ? '1' : g.party_size}</span></p>
              <p className="truncate text-xs text-gray-400">{g.email}</p>
              {g.checked_in_at && <p className="text-xs font-semibold text-primary">Checked in</p>}
            </div>
            {g.checked_in_at
              ? <button type="button" disabled={busy === g.token} onClick={() => run(g.token, true)} className="touch shrink-0 rounded-control bg-raised px-3 text-xs">Undo</button>
              : <button type="button" disabled={busy === g.token} onClick={() => run(g.token)} className="touch shrink-0 rounded-control bg-brand px-3 text-sm font-semibold text-brand-fg">Check in</button>}
          </li>
        ))}
      </ul>
    </div>
  )
}
