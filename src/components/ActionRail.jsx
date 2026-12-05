import { CalendarPlusIcon, CheckIcon, ShareIcon, StarIcon, StarOutlineIcon, TicketIcon, ZapIcon } from './Icons'
import SaveFlyerButton from './SaveFlyerButton'

// The original's 48px icon rail (h-9 w-9 rounded-md buttons, 16px icons, no visible labels), top to bottom:
// Info, Share, Save flyer (when the event has a flyer), Follow, Tickets (only with a ticket link), Calendar (upcoming only). Idle buttons are muted; an active
// one (open panel, followed, saved) takes the flyer's colour with a slight scale-up, exactly like the original.
// Deviation: the original's Media and Comments slots do not exist in this app; Follow and Tickets take their place.
const btn = (pressed) =>
  `group relative flex h-9 w-9 items-center justify-center rounded-md transition-all duration-150 active:scale-90 disabled:opacity-40 ${
    pressed ? 'scale-105 bg-[hsl(var(--accent))] text-white shadow-md' : 'bg-muted/30 text-foreground/60 hover:bg-muted/50'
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
  ev, title, infoOpen, onInfo, canFollow, followAll, followSome, followLabel, shareDone, shareBurst, cue, calDone, calBurst, followBurst, upcoming,
  ticketUrl, ticketPrice, onShare, onFollow, onCalendar,
}) {
  const ticketLabel = ticketPrice ? `Tickets, ${ticketPrice}` : 'Tickets'
  const i = { width: 16, height: 16 }
  return (
    <div className="flex w-12 flex-shrink-0 flex-col items-center justify-center" role="group" aria-label={`Actions for ${title}`}>
      <div className="flex flex-col items-center gap-1.5 py-1">
        <RailButton label={infoOpen ? 'Hide details' : 'Show details'} onClick={onInfo} pressed={infoOpen} testid="rail-info">
          <ZapIcon {...i} />
        </RailButton>
        <RailButton label={shareDone ? 'Shared' : `Share ${title}`} onClick={onShare} pressed={shareDone} burst={shareBurst} cue={cue} testid="rail-share">
          {shareDone ? <CheckIcon {...i} /> : <ShareIcon {...i} />}
        </RailButton>
        {ev?.flyer_url && <SaveFlyerButton ev={ev} variant="rail" />}
        {canFollow && (
          <RailButton label={followLabel} onClick={onFollow} pressed={followAll} burst={followBurst} pop={followBurst > 0 && followAll} testid="rail-follow">
            {followAll ? <StarIcon {...i} /> : followSome ? <StarIcon {...i} className="opacity-50" /> : <StarOutlineIcon {...i} />}
          </RailButton>
        )}
        {ticketUrl && upcoming && (
          <RailButton label={ticketLabel} href={ticketUrl} testid="rail-tickets">
            <TicketIcon {...i} />
          </RailButton>
        )}
        {upcoming && (
          <RailButton label={calDone ? 'Calendar file ready' : 'Add to calendar'} onClick={onCalendar} pressed={calDone} burst={calBurst} testid="rail-calendar">
            {calDone ? <CheckIcon {...i} /> : <CalendarPlusIcon {...i} />}
          </RailButton>
        )}
      </div>
    </div>
  )
}
