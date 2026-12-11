import { eventStatus } from '../lib/eventTime'
import { ticketAction } from '../lib/ticketAction'
import { ShareIcon, CalendarIcon, TicketIcon, ClapperboardIcon } from './Icons'

// The card's bottom row (phones: Calendar, Share, Tickets/Reserve or Recap; desktop keeps Share, Calendar, ... ) Tickets/Reserve or Recap) as a picture only, for the cards next to the one on screen:
// while you swipe, the incoming card already shows its buttons in the same place and size. Hidden from screen readers and not
// focusable; the card on screen gets the live buttons from EventSwiper. Same text rule as the live pill: the perk or the printed
// price, else the ticket icon alone (never "Free").
export default function CardActionsStatic({ ev, now }) {
  const upcoming = eventStatus(ev, now) !== 'past'
  const t = upcoming ? ticketAction(ev, typeof window !== 'undefined' ? window.location.origin : '') : null
  const pill = 'flex h-9 min-w-0 flex-1 sm:h-12 items-center justify-center rounded-2xl border shadow-[0_6px_16px_rgb(0_0_0/0.35)]'
  const solid = 'border-white/15 bg-[#1f1f23] text-white'
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2" aria-hidden="true" data-testid="card-actions-static">
      <span className={`order-2 sm:order-none ${pill} border-brand bg-brand text-brand-fg`}><ShareIcon width="24" height="24" /></span>
      <span className={`order-1 sm:order-none ${pill} ${solid}`}><CalendarIcon width="24" height="24" /></span>
      {!upcoming ? (
        <span className={`order-3 sm:order-none ${pill} ${solid}`}><ClapperboardIcon width="26" height="26" /></span>
      ) : t?.show ? (
        <span className={`order-3 sm:order-none ${pill} ${solid} px-1.5`}>
          {t.pillText ? <span className="min-w-0 break-words text-center text-base font-semibold leading-tight tracking-tight">{t.pillText}</span> : <TicketIcon width={26} height={26} />}
        </span>
      ) : null}
    </div>
  )
}
