import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import RsvpScanner, { canScan } from './RsvpScanner'
import { getGuests, checkIn, getOrders, refundTicket } from '../lib/rsvpApi'
import { filterGuests, tokenFromScan, perkText, tierChip, payState, money } from '../lib/rsvp'
import { useAuth } from '../lib/auth'
import { Link } from 'react-router-dom'
import { DoorStaffButton } from './tix/DoorStaffSheet'
import { engineOn } from '../lib/ticketApi'
import { parseTicketQr } from '../lib/ticketEngine'
import { ScanIcon, UsersIcon, CheckIcon, CloseIcon, SearchIcon, ChevronRightIcon, CardIcon, TicketIcon, RefundIcon } from './Icons'

// 💳 paid by card / 🎟 free reservation, for the door (icons only; never the word "Free")
function PayMark({ state, size = 14 }) {
  if (state === 'paid') return <CardIcon width={size} height={size} className="shrink-0 text-primary" aria-label="Paid" role="img" data-testid="pay-mark-paid" />
  if (state === 'refunded') return <RefundIcon width={size} height={size} className="shrink-0 text-red-300" aria-label="Refunded" role="img" data-testid="pay-mark-refunded" />
  return <TicketIcon width={size} height={size} className="shrink-0 text-white/40" aria-label="Reservation" role="img" data-testid="pay-mark-rsvp" />
}

const input = 'min-h-[44px] w-full rounded-control bg-raised px-3 text-base'

// The door screen for one event (owner / admin; the API re-checks): a big Scan button, the live count (checked in / guests), and the
// guest list one tap away in a bottom sheet (search, a check-in / undo circle per guest). Where the browser has no camera the code box
// takes the Scan button's place. Door staff see the reservation perk on every scan.
// Paid tickets (Sell tickets on): every scan and guest row carries 💳 (paid) or 🎟 (free reservation); a refunded ticket is refused.
// Admins also see the gross card sales for the event (to pay promoters) and can refund a paid ticket.
export default function RsvpGuests({ ev }) {
  const { isAdmin } = useAuth()
  const [orders, setOrders] = useState(null)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [code, setCode] = useState('')
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState('')
  const [listOpen, setListOpen] = useState(false)
  const [result, setResult] = useState(null)   // { tone: 'ok'|'warn'|'bad', text, perk }

  const load = useCallback(async () => {
    try { setData(await getGuests(ev.id)); setError('') } catch (e) { setError(e.status === 403 ? 'Only the event’s owner or an admin can see the guest list.' : e.message || 'Could not load the guest list') }
  }, [ev.id])
  useEffect(() => { load() }, [load])
  const loadOrders = useCallback(() => { if (isAdmin) getOrders(ev.id).then(setOrders, () => setOrders(null)) }, [ev.id, isAdmin])
  useEffect(() => { loadOrders() }, [loadOrders])
  const sells = !!data?.event?.sell_tickets || Number(data?.totals?.paid) > 0
  const amountOf = useMemo(() => Object.fromEntries((orders?.orders || []).map(o => [o.token, o.amount_total])), [orders])

  const refund = useCallback(async (g) => {
    const amt = amountOf[g.token]
    if (!window.confirm(`Refund ${amt ? money(amt) : 'this ticket'} to ${g.name}?`)) return
    setBusy(g.token)
    try {
      const out = await refundTicket(g.token)
      setData(d => d && ({ ...d, guests: d.guests.map(x => (x.token === g.token ? { ...x, pay_status: out.pay_status } : x)) }))
      setResult({ tone: 'warn', text: out.pay_status === 'refunded' ? `Refunded: ${g.name}` : `Refund started: ${g.name}`, perk: '' })
      load(); loadOrders()
    } catch (e) { setResult({ tone: 'bad', text: e.message || 'Could not refund', perk: '' }) }
    setBusy('')
  }, [amountOf, load, loadOrders])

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
      const who = [out.name, tierChip(out).name, out.party_size === 1 ? '1 guest' : `${out.party_size} guests`].filter(Boolean).join(' · ')
      const pay = payState(out)
      if (out.status === 'already_checked_in') setResult({ tone: 'warn', text: `Already checked in: ${who}`, perk: perkText(out.rsvp_perk), notes: out.tier_notes || '', pay })
      else if (out.status === 'undone') setResult({ tone: 'warn', text: `Check-in undone: ${who}`, perk: '' })
      else setResult({ tone: 'ok', text: `Checked in: ${who}`, perk: perkText(out.rsvp_perk), notes: out.tier_notes || '', pay })
    } catch (e) {
      setResult({ tone: 'bad', text: e.status === 404 ? 'No reservation with that code' : e.message || 'Could not check in', perk: '', pay: e.code === 'refunded' ? 'refunded' : '' })
    }
    setBusy('')
  }, [ev.id])

  const onScan = useCallback((text) => {
    const t = tokenFromScan(text)
    if (t) run(t)
    // a new live-code ticket (/t/<view_id>#c=...): the Door screen scans those (ticket engine)
    else if (parseTicketQr(text)?.kind === 'seat') setResult({ tone: 'warn', text: engineOn() ? 'New ticket: scan it on the Door screen' : 'New-style ticket: not live yet', perk: '' })
    else setResult({ tone: 'bad', text: 'That is not a ticket code', perk: '' })
  }, [run])

  const shown = useMemo(() => filterGuests(data?.guests, q), [data, q])
  const tone = { ok: 'bg-primary/15 text-primary', warn: 'bg-raised text-foreground', bad: 'bg-red-500/15 text-red-300' }
  const checked = Number(data?.totals?.checked_in) || 0
  const total = Number(data?.totals?.guests) || 0

  if (error) return <p className="p-4 text-sm text-red-400" role="alert">{error}</p>
  if (!data) return <p className="p-4 text-sm text-gray-400" role="status">Loading…</p>
  const submitCode = (e) => { e.preventDefault(); const t = tokenFromScan(code); if (t) { run(t); setCode('') } else setResult({ tone: 'bad', text: 'Not a ticket code', perk: '' }) }
  return (
    <div className="space-y-4 p-4" data-testid="rsvp-guests">
      <div className="text-center" aria-live="polite">
        <p className="font-display text-5xl font-bold tabular-nums tracking-tight" data-testid="rsvp-totals" aria-label={`${checked} of ${total} guests checked in`}>
          <span className="text-primary">{checked}</span><span className="text-white/40"> / </span>{total}
        </p>
        <div className="mx-auto mt-2 h-1 w-40 overflow-hidden rounded-full bg-white/10" aria-hidden="true"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${total ? Math.round((checked / total) * 100) : 0}%` }} /></div>
        {sells && (
          <p className="mt-2 flex items-center justify-center gap-4 text-sm tabular-nums text-white/75" data-testid="rsvp-pay-split" aria-label={`${Number(data.totals.paid) || 0} paid, ${Number(data.totals.free) || 0} reserved`}>
            <span className="inline-flex items-center gap-1.5"><PayMark state="paid" size={16} />{Number(data.totals.paid) || 0}</span>
            <span className="inline-flex items-center gap-1.5"><PayMark state="free" size={16} />{Number(data.totals.free) || 0}</span>
          </p>
        )}
        {isAdmin && orders?.totals && (Number(orders.totals.gross) > 0 || sells) && (
          <p className="mt-1 text-xs tabular-nums text-white/55" data-testid="rsvp-gross">
            <span className="font-semibold text-primary">{money(orders.totals.gross)}</span> gross · {orders.totals.orders} order{Number(orders.totals.orders) === 1 ? '' : 's'}
            {Number(orders.totals.refunded) > 0 && <span className="text-red-300"> · −{money(orders.totals.refunded)}</span>}
          </p>
        )}
        {Array.isArray(data.totals?.by_tier) && data.totals.by_tier.length > 0 && (
          <p className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs tabular-nums text-white/60" data-testid="rsvp-by-tier">
            {data.totals.by_tier.map(b => <span key={b.tier_name}>{b.tier_name} <span className="text-primary">{b.checked_in}</span>/{b.guests}</span>)}
          </p>
        )}
      </div>

      {engineOn() && (
        <Link to={`/door/${encodeURIComponent(ev.id)}`} data-testid="rsvp-door" className="flex min-h-[56px] w-full items-center justify-center gap-3 rounded-2xl bg-brand/15 font-display text-lg font-bold text-brand ring-1 ring-brand/40">
          <ScanIcon width="26" height="26" /> Door
        </Link>
      )}
      {engineOn() && <DoorStaffButton ctx={{ eventId: ev.id }} title={ev.title || ''} />}
      {scanning
        ? <RsvpScanner onCode={onScan} onClose={() => setScanning(false)} />
        : canScan()
          ? (
            <button type="button" onClick={() => setScanning(true)} aria-label="Scan a ticket" data-testid="rsvp-scan"
              className="flex h-20 w-full items-center justify-center gap-3 rounded-2xl bg-brand font-display text-xl font-bold text-brand-fg shadow-lg shadow-black/30 active:scale-[0.98]">
              <ScanIcon width="34" height="34" /> Scan
            </button>
          )
          : (
            <form onSubmit={submitCode} className="flex gap-2">
              <input value={code} onChange={e => setCode(e.target.value)} placeholder="Ticket code" aria-label="Ticket code or link" className={input} data-testid="rsvp-code" autoCapitalize="none" autoCorrect="off" />
              <button type="submit" aria-label="Check in" className="touch shrink-0 rounded-control bg-brand px-4 font-bold text-brand-fg"><CheckIcon width="20" height="20" /></button>
            </form>
          )}

      {result && (
        <p className={`rounded-control p-3 text-center text-sm font-medium ${tone[result.tone]}`} role="status" data-testid="rsvp-result">
          {result.pay && (sells || result.pay !== 'free') && <span className="mb-1 flex justify-center" data-testid="rsvp-result-pay"><PayMark state={result.pay} size={22} /></span>}
          {result.text}
          {result.perk && <span className="mt-1 block text-xs font-semibold" data-testid="rsvp-result-perk">{result.perk}</span>}
          {result.notes && <span className="mt-1 block text-xs opacity-70" data-testid="rsvp-result-fineprint">{result.notes}</span>}
        </p>
      )}

      <button type="button" onClick={() => setListOpen(true)} aria-haspopup="dialog" data-testid="rsvp-open-list"
        className="flex min-h-[56px] w-full items-center gap-3 rounded-control bg-raised px-4 text-left ring-1 ring-white/10 active:scale-[0.99]">
        <UsersIcon width="22" height="22" className="shrink-0 text-white/70" />
        <span className="flex-1 font-medium">Guests</span>
        <ChevronRightIcon width="18" height="18" className="text-gray-400" />
      </button>

      {listOpen && createPortal(
        <>
          <div className="badge-sheet-dim" onClick={() => setListOpen(false)} aria-hidden="true" />
          <div role="dialog" aria-modal="true" aria-label="Guests" className="badge-sheet animate-sheet-in" data-testid="rsvp-list-sheet" style={{ height: '82dvh' }}>
            <div className="relative mb-2 flex h-6 items-center justify-center">
              <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
              <button type="button" onClick={() => setListOpen(false)} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
            </div>
            <div className="mb-2 flex items-center gap-3">
              <p className="font-display text-2xl font-bold tabular-nums"><span className="text-primary">{checked}</span><span className="text-white/40"> / </span>{total}</p>
              <label className="relative ml-auto block min-w-0 flex-1">
                <span className="sr-only">Search guests</span>
                <SearchIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/50" />
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" className="min-h-[44px] w-full rounded-full bg-white/10 pl-9 pr-3 text-base text-white placeholder:text-white/40 outline-none ring-1 ring-white/10 focus:ring-primary/60" />
              </label>
            </div>
            {data.guests.length === 0 && <p className="py-6 text-center text-sm text-gray-400">No guests yet</p>}
            <ul className="divide-y divide-white/10" data-testid="rsvp-list">
              {shown.map(g => (
                <li key={g.token} className="flex items-center gap-3 py-2" data-testid="rsvp-guest" data-pay={payState(g)}>
                  {sells && <PayMark state={payState(g)} size={16} />}
                  <p className={`min-w-0 flex-1 truncate font-medium ${payState(g) === 'refunded' ? 'text-white/40 line-through' : ''}`}>{g.name}{g.tier_name && <span className="ml-2 text-xs font-normal text-white/55" data-testid="rsvp-guest-tier">{g.tier_name}</span>}</p>
                  <span className="inline-flex shrink-0 items-center gap-1 text-sm tabular-nums text-white/60"><UsersIcon width="14" height="14" />{g.party_size}</span>
                  {isAdmin && payState(g) === 'paid' && (
                    <button type="button" disabled={busy === g.token} onClick={() => refund(g)} aria-label={`Refund ${g.name}`} data-testid="rsvp-refund"
                      className="touch flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/45 disabled:opacity-50">
                      <RefundIcon width="18" height="18" />
                    </button>
                  )}
                  <button type="button" disabled={busy === g.token || (payState(g) === 'refunded' && !g.checked_in_at)} onClick={() => run(g.token, !!g.checked_in_at)} aria-pressed={!!g.checked_in_at}
                    aria-label={g.checked_in_at ? `Undo check-in for ${g.name}` : `Check in ${g.name}`}
                    className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition before:absolute before:-inset-1 before:content-[''] disabled:opacity-50 ${g.checked_in_at ? 'bg-primary text-primary-foreground' : 'bg-white/10 text-white/30 ring-1 ring-white/15'}`}>
                    <CheckIcon width="18" height="18" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>,
        document.body,
      )}
    </div>
  )
}
