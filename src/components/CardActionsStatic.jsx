import { eventStatus } from '../lib/eventTime'
import { ticketAction } from '../lib/ticketAction'
import { ShareIcon, TicketIcon, ClapperboardIcon } from './Icons'

// The card's Share + Tickets/Reserve (or Recap) buttons as a picture only, for the cards next to the one on screen: while you swipe,
// the incoming card already shows its buttons in the same place and size. Inert (not focusable, hidden from screen readers); the
// card on screen gets the live buttons from EventSwiper instead. Same text rule as the live pill: the perk or the printed price,
// else the ticket icon alone (never "Free").
export default function CardActionsStatic({ ev, now }) {
  const upcoming = eventStatus(ev, now) !== 'past'
  const t = upcoming ? ticketAction(ev, typeof window !== 'undefined' ? window.location.origin : '') : null
  const pill = 'fill-pill flex h-12 min-w-0 items-center justify-center rounded-2xl border'
  return (
    <div className="flex min-w-0 flex-1 items-center justify-end gap-2" style={{ '--fill': 1 }} aria-hidden="true" data-testid="card-actions-static">
      <span className={`${pill} fill-pill-gold w-14 shrink-0`}><ShareIcon width="24" height="24" /></span>
      {!upcoming ? (
        <span className={`${pill} w-14 shrink-0`}><ClapperboardIcon width="26" height="26" /></span>
      ) : t?.show ? (
        <span className={`${pill} min-w-[88px] max-w-[200px] flex-1 px-1.5`}>
          {t.pillText ? <span className="min-w-0 break-words text-center text-base font-semibold leading-tight tracking-tight">{t.pillText}</span> : <TicketIcon width={26} height={26} />}
        </span>
      ) : null}
    </div>
  )
}
