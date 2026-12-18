import { eventStatus } from '../lib/eventTime'
import { ticketAction } from '../lib/ticketAction'
import { ShareIcon, CalendarIcon, TicketIcon, ClapperboardIcon, CheckIcon, CardIcon, ScanIcon } from './Icons'

// The card's bottom row (phones: Calendar, Share, Tickets/Reserve or Recap; desktop keeps Share, Calendar, ... ) Tickets/Reserve or Recap) as a picture only, for the cards next to the one on screen:
// while you swipe, the incoming card already shows its buttons in the same place and size. Hidden from screen readers and not
// focusable; the card on screen gets the live buttons from EventSwiper. Same text rule as the live pill: the perk or the printed
// price, else the ticket icon alone (never "Free").
// It must match the live row pixel for pixel, or the buttons jump when the card lands and the live row replaces it: the same
// equal-column grid, the same pills (booked check, the host's Door pill), all from data already on hand (no fetch here).
export default function CardActionsStatic({ ev, now, booked = 0, paid = false, door = false }) {
  const upcoming = eventStatus(ev, now) !== 'past'
  const t = upcoming ? ticketAction(ev, typeof window !== 'undefined' ? window.location.origin : '') : null
  const pill = 'relative flex h-11 min-w-0 flex-1 sm:h-12 items-center justify-center rounded-2xl'
  const solid = 'chrome text-white'
  return (
    <div className="grid min-w-0 flex-1 grid-flow-col auto-cols-fr items-center gap-2" aria-hidden="true" data-testid="card-actions-static">
      <span className={`order-2 sm:order-none ${pill} gold text-brand-fg`}><ShareIcon width="24" height="24" /></span>
      <span className={`order-1 sm:order-none ${pill} ${solid}`}><CalendarIcon width="24" height="24" /></span>
      {door && <span className={`order-1 sm:order-none ${pill} border border-brand/60 bg-brand/15 text-brand`}><ScanIcon width="24" height="24" /></span>}
      {!upcoming ? (
        <span className={`order-3 sm:order-none ${pill} ${solid}`}><ClapperboardIcon width="26" height="26" /></span>
      ) : t?.show && t.mode === 'rsvp' && booked > 0 ? (
        <span className={`order-3 sm:order-none ${pill} ${solid} fill-pill-booked px-1.5`}>
          <span className="booked-check"><CheckIcon width="20" height="20" /></span>
          {booked > 1 && <span className="ml-1.5 text-base font-semibold tabular-nums">{booked}</span>}
          {paid && <span className="booked-paid ml-1.5"><CardIcon width="16" height="16" /></span>}
        </span>
      ) : t?.show ? (
        <span className={`order-3 sm:order-none ${pill} ${solid} px-1.5`}>
          {t.pillText ? <span className="min-w-0 break-words text-center text-base font-semibold leading-tight tracking-tight">{t.pillText}</span> : t.mode === 'rsvp' ? <><TicketIcon width={18} height={18} className="mr-1.5 shrink-0" /><span className="min-w-0 break-words text-center text-base font-semibold leading-tight tracking-tight">Reserve</span></> : <TicketIcon width={26} height={26} />}
        </span>
      ) : null}
    </div>
  )
}
