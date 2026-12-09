import QrCode from './QrCode'
import { ticketUrl, perkText, tierChip, payState, money } from '../lib/rsvp'
import { formatDateRange, formatTimeRange } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { TicketIcon, UserIcon, CheckIcon, CardIcon, RefundIcon, CloseIcon } from './Icons'

// The private ticket, minimal: QR, event name, date, tier (name · price as typed / printed, a snapshot from reserving), perk, guest count,
// the tier's fine print. Used by /ticket/:token and My Tickets. A ticket paid by card (Stripe) gets a small "Paid" mark; a refunded one
// shows its QR crossed out (the door refuses it); an unpaid checkout (expired) shows no QR at all.
export default function RsvpTicket({ ticket, fresh = false, compact = false }) {
  const ev = ticket.event || {}
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const url = ticketUrl(origin, ticket.token)
  const when = [formatDateRange(ev), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' · ')
  const off = ev.status === 'cancelled' || ev.status === 'postponed'
  const perk = perkText(ev.rsvp_perk)
  const n = Number(ticket.party_size) || 1
  const tier = tierChip(ticket)
  const pay = payState(ticket)
  const voided = pay === 'refunded' || pay === 'expired'
  return (
    <section className={`mx-auto flex max-w-sm flex-col items-center text-center ${compact ? 'pb-2' : 'py-6'}`} data-testid="rsvp-ticket">
      {fresh && <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-primary text-[#17120a]" role="status" aria-label="You’re on the list" data-testid="rsvp-fresh"><CheckIcon width="22" height="22" /></span>}
      <div className={`flex w-full flex-col items-center ${compact ? '' : 'card p-5'}`}>
        <div className="relative">
          {pay !== 'expired' && <QrCode text={url} label={`Ticket for ${ticket.name}`} className={`${compact ? 'h-48 w-48' : 'h-56 w-56'} ${voided ? 'opacity-15 blur-[2px]' : ''}`} />}
          {pay === 'expired' && <div className={`${compact ? 'h-48 w-48' : 'h-56 w-56'} rounded-xl bg-white/5`} aria-hidden="true" />}
          {voided && (
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-red-300" role="status" data-testid={pay === 'refunded' ? 'ticket-refunded' : 'ticket-unpaid'}
              aria-label={pay === 'refunded' ? 'Refunded. This ticket is void' : 'Not paid'}>
              {pay === 'refunded' ? <RefundIcon width="44" height="44" /> : <CloseIcon width="44" height="44" />}
              <span className="text-sm font-bold uppercase tracking-wide">{pay === 'refunded' ? 'Refunded' : 'Not paid'}</span>
            </span>
          )}
        </div>
        <h1 className="mt-5 font-display text-xl font-bold uppercase tracking-wide break-words">{eventTitle(ev)}</h1>
        {when && <p className="mt-1 text-sm text-primary">{when}</p>}
        {off && <p className="mt-2 text-sm font-semibold text-red-300" role="status">This event has been {ev.status}.</p>}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {tier.name && <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-sm font-semibold" data-testid="rsvp-tier"><TicketIcon width="16" height="16" />{tier.name}{tier.price && <span className="text-white/50"> · </span>}{tier.price}</span>}
          {perk && <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/15 px-3 py-1 text-sm font-semibold text-primary" data-testid="rsvp-perk"><TicketIcon width="16" height="16" />{perk}</span>}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm font-semibold text-white/90" data-testid="rsvp-guests" aria-label={n === 1 ? '1 guest' : `${n} guests`}><UserIcon width="16" height="16" />{n}</span>
          {pay === 'paid' && <span className="booked-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold" data-testid="rsvp-paid"
            aria-label={ticket.amount_total ? `Paid ${money(ticket.amount_total)}` : 'Paid'}><CardIcon width="16" height="16" />Paid</span>}
          {ticket.checked_in_at && <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-3 py-1 text-sm font-semibold text-primary" data-testid="rsvp-checked-in"><CheckIcon width="14" height="14" />Checked in</span>}
        </div>
        {ticket.tier_notes && <p className="mt-3 max-w-[18rem] text-xs leading-snug text-white/55" data-testid="rsvp-fineprint">{ticket.tier_notes}</p>}
      </div>
    </section>
  )
}
