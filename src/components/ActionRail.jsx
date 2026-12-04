import { CalendarPlusIcon, CheckIcon, ShareIcon, StarIcon, StarOutlineIcon, TicketIcon } from './Icons'

// A minimal rail of icon buttons (44px targets): Share, Follow, Tickets (or the price when there is no link),
// and Add to calendar. Idle buttons stay plain; the flyer's colour only shows once a button is active.
const btn = (pressed) =>
  `group relative flex h-11 w-11 items-center justify-center rounded-xl transition-[transform,background-color,color,box-shadow] duration-200 active:scale-90 disabled:opacity-40 ${
    pressed ? 'bg-[hsl(var(--accent))] text-[var(--accent-fg)]' : 'bg-white/[0.06] text-gray-200 hover:bg-white/[0.1]'
  }`

function RailButton({ label, onClick, href, pressed, burst, pop, cue, disabled, children, testid }) {
  const className = `${btn(pressed)} ${pop ? 'anim-pop' : ''} ${cue ? 'anim-share-cue' : ''}`
  const inner = (
    <>
      {children}
      {burst > 0 && (
        <span key={burst} aria-hidden="true">
          <span className="burst-ring" />
          {[0, 60, 120, 180, 240, 300].map(a => <span key={a} className="burst-dot" style={{ '--a': `${a}deg` }} />)}
        </span>
      )}
      <span className="pointer-events-none absolute right-full mr-2 hidden whitespace-nowrap rounded-md bg-black/85 px-2 py-1 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:hover)]:block" aria-hidden="true">{label}</span>
    </>
  )
  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" title={label} aria-label={label} data-testid={testid} className={className}>
        {inner}
      </a>
    )
  }
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} data-testid={testid} className={className}>
      {inner}
    </button>
  )
}

export default function ActionRail({
  title, canFollow, followAll, followSome, followLabel, shareDone, shareBurst, cue, calDone, calBurst, followBurst, upcoming,
  ticketUrl, ticketPrice, onShare, onFollow, onCalendar,
}) {
  const ticketLabel = ticketUrl
    ? (ticketPrice ? `Tickets, ${ticketPrice}` : 'Tickets')
    : ticketPrice
  return (
    <div className="flex w-12 shrink-0 flex-col items-center justify-center gap-2" role="group" aria-label={`Actions for ${title}`}>
      <RailButton label={shareDone ? 'Shared' : `Share ${title}`} onClick={onShare} pressed={shareDone} burst={shareBurst} cue={cue} testid="rail-share">
        {shareDone ? <CheckIcon width="20" height="20" /> : <ShareIcon width="20" height="20" />}
      </RailButton>
      {canFollow && (
        <RailButton label={followLabel} onClick={onFollow} pressed={followAll} burst={followBurst} pop={followBurst > 0 && followAll} testid="rail-follow">
          {followAll ? <StarIcon width="20" height="20" /> : followSome ? <StarIcon width="20" height="20" className="opacity-50" /> : <StarOutlineIcon width="20" height="20" />}
        </RailButton>
      )}
      {ticketUrl && (
        <RailButton label={ticketLabel} href={ticketUrl} testid="rail-tickets">
          <TicketIcon width="20" height="20" />
        </RailButton>
      )}
      {!ticketUrl && ticketPrice && (
        <div className="flex h-11 w-11 items-center justify-center text-center text-[11px] font-semibold leading-tight text-gray-200" aria-label={ticketPrice} data-testid="rail-price">{ticketPrice}</div>
      )}
      {upcoming && (
        <RailButton label={calDone ? 'Calendar file ready' : 'Add to calendar'} onClick={onCalendar} pressed={calDone} burst={calBurst} testid="rail-calendar">
          {calDone ? <CheckIcon width="20" height="20" /> : <CalendarPlusIcon width="20" height="20" />}
        </RailButton>
      )}
    </div>
  )
}
