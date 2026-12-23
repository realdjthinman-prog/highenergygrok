import { beginCheckout as adBeginCheckout } from '../lib/adAttr'
import { useFocusTrap } from '../lib/focusTrap'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { accountPrefill, perkText, validateReserve, reserveErrorText, ticketPath, rsvpTiers, tierChip, initialTier, heldFor, payMode, payTotalCents, money } from '../lib/rsvp'
import { useMyTickets, myTicketsStore } from '../lib/myTicketsStore'
import { reserve, startCheckout } from '../lib/rsvpApi'
import { useMarketingOptIn } from '../lib/useMarketingOptIn'
import MarketingOptIn from './MarketingOptIn'
import { eventTitle } from '../lib/text'
import { formatDateRange, formatTimeRange } from '../lib/eventTime'
import { useSheetPresence } from '../lib/sheetPresence'
import { TicketIcon, UserIcon, CloseIcon, CheckIcon, PlusIcon, CardIcon, CalendarCheckIcon } from './Icons'
import { supabase } from '../lib/supabase'
import { saveOnReserve } from '../lib/reserveCalendar'
import { useSaved } from '../lib/savedStore'
import QrCode from './QrCode'
import SoldOutChip from './SoldOutChip'

const mine = (id) => `he-rsvp:${id}`

// "VIP · $25" (the price left out when there is none, or when the name already says it)
export function TierLabel({ t, className = '' }) {
  const { name, price } = tierChip(t, ev)
  return <span className={className}>{name}{name && price ? <span className="text-white/50"> · </span> : null}{price}</span>
}

// The compact reserve sheet, docked to the bottom in the gold-glass material of the badge sheet.
//   form:         the perk (as typed), the ticket tiers when the event has any (name · price; the picked tier's fine print under them,
//                 one tier is preselected), a guests stepper (− n +), the name prefilled from the account, ONE Confirm.
//                 The email is the account's, so there is no email field (it only appears if the account has none).
//                 Already holding tickets for this event: a ✓ n chip (to My Tickets); the form still adds another one.
//                 Paid tier (an admin switched Sell tickets on and the tier has a price): the button reads "Pay $30" (price x guests) and
//                 opens Stripe's own checkout page; Stripe sends the guest back to /ticket/:token, which waits for the payment.
//   confirmation: QR, event name, date, tier, perk, guest count, fine print. Same content as /ticket/:token. + adds another ticket.
export default function ReserveSheet({ ev, onClose, initialDone = null }) {
  const inCal = useSaved().ids.has(ev?.id)
  useSheetPresence()   // body data-sheet-open / --sheet-top while this sheet is up (shared signal, src/lib/sheetPresence.js)
  const { user } = useAuth()
  const tickets = useMyTickets(user?.id)
  const opt = useMarketingOptIn(user, 'rsvp')   // unchecked by default; separate from the booking
  const held = heldFor(tickets.list, ev?.id)
  const tiers = rsvpTiers(ev)
  const [tierKey, setTierKey] = useState(() => initialTier(tiers))
  const tier = tiers.find(t => t.key === tierKey) || null
  const prefill = accountPrefill(user)
  const [name, setName] = useState(prefill.name)
  const [email, setEmail] = useState(prefill.email)
  const [party, setParty] = useState(1)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(initialDone)   // { token, name, party_size } after confirming
  const panelRef = useRef(null)
  useFocusTrap(panelRef)

  useEffect(() => { setName(n => n || prefill.name); setEmail(m => m || prefill.email) }, [prefill.name, prefill.email])

  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus())
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  async function submit(e) {
    e.preventDefault()
    const form = { name, email, party_size: party }
    const problems = validateReserve(form)
    setErrors(problems)
    if (Object.keys(problems).length) return
    if (tiers.length && !tier) { setError('Pick a ticket'); return }
    setBusy(true); setError('')
    if (pay) {
      try {
        const attr = adBeginCheckout({ eventId: ev.id, title: ev.title, value: (Number(tier.price) || 0) * party, count: party, kind: 'ticket' })   // no-op unless the Pixel is configured
        const out = await startCheckout({ event_id: ev.id, name: name.trim(), email: email.trim(), party_size: party, website: '', tier_id: tier.key, ...(attr ? { attr } : {}) })
        try { localStorage.setItem(mine(ev.id), out.token) } catch { /* private mode */ }
        await Promise.race([opt.record(email.trim(), 'checkout'), new Promise((r) => setTimeout(r, 1500))])   // saved before we leave for Stripe (never longer than 1.5 s)
        window.location.assign(out.url)   // Stripe's hosted page; the spinner stays until the browser leaves
      } catch (err) { setError(reserveErrorText(err.code, err.message)); setBusy(false) }
      return
    }
    try {
      adBeginCheckout({ eventId: ev.id, title: ev.title, count: party, kind: 'reserve' })   // free reservation: no value; no-op unless the Pixel is configured
      const out = await reserve({ event_id: ev.id, name: name.trim(), email: email.trim(), party_size: party, website: '', ...(tier ? { tier_id: tier.key } : {}) })
      try { localStorage.setItem(mine(ev.id), out.token) } catch { /* private mode */ }
      opt.record(email.trim(), 'rsvp')   // only if the box is ticked; never blocks or fails the reservation
      // the ticket as the server stored it (the tier snapshot); an older server returns no tier fields, then show what was picked
      const snap = out.tier_name != null || out.tier_id != null
        ? { tier_id: out.tier_id, tier_name: out.tier_name, tier_price: out.tier_price, tier_notes: out.tier_notes }
        : tier ? { tier_id: tier.key, tier_name: tier.name, tier_price: tier.price, tier_notes: tier.notes } : {}
      const row = { token: out.token, name: out.name || name.trim(), party_size: out.party_size || party, ...snap, created_at: new Date().toISOString(), checked_in_at: null,
        event: { id: ev.id, title: ev.title, event_date: ev.event_date, end_date: ev.end_date, start_time: ev.start_time, end_time: ev.end_time, venue: ev.venue, status: ev.status, rsvp_perk: ev.rsvp_perk } }
      myTicketsStore.add(row)
      saveOnReserve(supabase, ev.id)   // into My Calendar by default (user, 2026-12-11); a failure here never blocks the reservation
      setDone(row)
    } catch (err) {
      setError(reserveErrorText(err.code, err.message))
    } finally {
      setBusy(false)
    }
  }

  const perk = perkText(ev?.rsvp_perk)
  const pay = payMode(ev, tier)
  const when = ev ? [formatDateRange(ev), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' · ') : ''
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const step = 'flex h-11 w-11 items-center justify-center rounded-full border border-primary/40 bg-white/5 text-2xl leading-none text-primary disabled:opacity-30'

  return createPortal(
    <>
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" data-testid="reserve-dim" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={done ? 'Reserved' : 'Reserve'} tabIndex={-1}
        className="badge-sheet animate-sheet-in" data-testid={done ? 'reserve-confirmed' : 'reserve-sheet'}>
        <div className="relative mb-2 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onClose} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>

        {done ? (
          <div className="flex flex-col items-center pb-2 pt-1 text-center">
            <span className="mb-3 flex h-9 w-9 items-center justify-center rounded-full bg-primary text-[#17120a]" aria-hidden="true"><CheckIcon width="20" height="20" /></span>
            <QrCode text={`${origin}${ticketPath(done.token)}`} label="Ticket QR code" className="h-44 w-44" />
            <h2 className="mt-4 font-display text-lg font-bold uppercase tracking-wide break-words text-white">{eventTitle(ev)}</h2>
            {when && <p className="mt-0.5 text-sm text-primary">{when}</p>}
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {done.tier_name && <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-sm font-semibold text-white" data-testid="confirmed-tier"><TicketIcon width="16" height="16" /><TierLabel t={done} /></span>}
              {perk && <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/15 px-3 py-1 text-sm font-semibold text-primary" data-testid="confirmed-perk"><TicketIcon width="16" height="16" />{perk}</span>}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm font-semibold text-white/90" data-testid="confirmed-guests" aria-label={done.party_size === 1 ? '1 guest' : `${done.party_size} guests`}><UserIcon width="16" height="16" />{done.party_size}</span>
              {/* Reserving put it in My Calendar on its own (no button, user 2026-12-11): this chip just says so. */}
              {inCal && <span className="inline-flex items-center gap-1.5 rounded-full border border-[#7be0b4]/40 bg-[#7be0b4]/10 px-3 py-1 text-sm font-semibold text-[#7be0b4]" aria-label="Saved to My Calendar" data-testid="confirmed-calendar"><CalendarCheckIcon width="16" height="16" /><CheckIcon width="14" height="14" /></span>}
            </div>
            {done.tier_notes && <p className="mt-2 max-w-[18rem] text-xs leading-snug text-white/55" data-testid="confirmed-fineprint">{done.tier_notes}</p>}
            <button type="button" onClick={() => { setDone(null); setError('') }} aria-label="Add another ticket" data-testid="reserve-another"
              className="mt-4 inline-flex h-11 items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-4 text-white/90 active:scale-[0.97]">
              <PlusIcon width="18" height="18" /><TicketIcon width="20" height="20" />
            </button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate data-testid="reserve-form" className="pb-1">
            {perk && (
              <p className="flex items-center justify-center gap-2 px-8 text-center font-display text-xl font-bold text-primary break-words" data-testid="reserve-perk">
                <TicketIcon width="22" height="22" className="shrink-0" />{perk}
              </p>
            )}
            {held > 0 && (
              <p className="mt-3 text-center text-sm">
                <Link to="/tickets" onClick={onClose} aria-label={held === 1 ? 'You hold 1 ticket. My Tickets' : `You hold ${held} tickets. My Tickets`} data-testid="reserve-existing"
                  className="booked-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold"><CheckIcon width="15" height="15" /><TicketIcon width="16" height="16" />{held > 1 ? held : null}</Link>
              </p>
            )}
            {tiers.length > 0 && (
              <div className="mt-4">
                <ul className="flex flex-col gap-2" role="radiogroup" aria-label="Ticket" data-testid="reserve-tiers">
                  {tiers.map(t => {
                    const on = t.key === tierKey
                    const { name, price } = tierChip(t, ev)
                    return (
                      <li key={t.key}>
                        <button type="button" role="radio" aria-checked={on} disabled={!!t.sold_out} onClick={() => { setTierKey(t.key); setError('') }} data-testid="reserve-tier"
                          className={`flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border px-4 text-left transition-colors disabled:opacity-55 ${on ? 'border-primary bg-primary/15' : 'border-white/12 bg-white/5'}`}>
                          <span className="flex min-w-0 items-center gap-2"><span className="break-words text-[15px] font-semibold text-white">{name || price}</span>{t.sold_out && <SoldOutChip />}</span>
                          <span className="flex shrink-0 items-center gap-2">
                            {name && price && <span className="text-[15px] font-bold tabular-nums tracking-tight text-primary">{price}</span>}
                            <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${on ? 'border-primary bg-primary text-[#17120a]' : 'border-white/30'}`} aria-hidden="true">{on && <CheckIcon width="13" height="13" />}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {tier?.notes && <p className="mt-2 px-1 text-xs leading-snug text-white/55" data-testid="reserve-fineprint" aria-live="polite">{tier.notes}</p>}
              </div>
            )}
            <div className="mt-5 flex items-center justify-center gap-6" role="group" aria-label="Guests">
              <button type="button" onClick={() => setParty(p => Math.max(1, p - 1))} disabled={party <= 1} className={step} aria-label="Fewer guests">−</button>
              <span className="flex min-w-[3.5rem] items-center justify-center gap-1.5 text-2xl font-semibold tabular-nums text-white" data-testid="reserve-guests" aria-live="polite">
                <UserIcon width="20" height="20" className="text-white/60" />{party}
              </span>
              <button type="button" onClick={() => setParty(p => Math.min(10, p + 1))} disabled={party >= 10} className={step} aria-label="More guests">+</button>
            </div>
            <label className="mt-5 block">
              <span className="sr-only">Name</span>
              <span className="relative block">
                <UserIcon width="18" height="18" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/50" />
                <input value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={120} placeholder="Name"
                  className={`min-h-[48px] w-full rounded-control bg-white/10 pl-10 pr-3 text-base text-white placeholder:text-white/40 outline-none ring-1 ${errors.name ? 'ring-red-400' : 'ring-white/10 focus:ring-primary/60'}`}
                  aria-invalid={errors.name ? 'true' : undefined} data-testid="reserve-name" />
              </span>
              {errors.name && <span className="mt-1 block text-xs text-red-400" role="alert">{errors.name}</span>}
            </label>
            {!prefill.email && (
              <label className="mt-3 block">
                <span className="sr-only">Email</span>
                <input type="email" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" maxLength={254} placeholder="Email"
                  className={`min-h-[48px] w-full rounded-control bg-white/10 px-3.5 text-base text-white placeholder:text-white/40 outline-none ring-1 ${errors.email ? 'ring-red-400' : 'ring-white/10 focus:ring-primary/60'}`}
                  aria-invalid={errors.email ? 'true' : undefined} />
                {errors.email && <span className="mt-1 block text-xs text-red-400" role="alert">{errors.email}</span>}
              </label>
            )}
            <MarketingOptIn opt={opt} tone="sheet" className="mt-3" />
            {error && <p className="mt-3 text-center text-sm text-red-400" role="alert" data-testid="reserve-error">{error}</p>}
            <button type="submit" disabled={busy || (tiers.length > 0 && !tier)} className="ticket-sheet-get !mt-4 !min-h-[3rem] disabled:opacity-60" data-testid="reserve-confirm">
              {busy ? <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-[#17120a]/30 border-t-[#17120a]" aria-label={pay ? 'Opening checkout' : 'Confirming'} />
                : pay ? <span className="inline-flex items-center gap-2" data-testid="reserve-pay"><CardIcon width="20" height="20" />Pay {money(payTotalCents(tier, party))}</span> : 'Confirm'}
            </button>
          </form>
        )}
      </div>
    </>,
    document.body,
  )
}
