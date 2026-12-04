import { CalendarPlusIcon, CheckIcon, ShareIcon, StarIcon, StarOutlineIcon } from './Icons'

// A minimal rail of icon buttons (44px targets): Share, Follow (when there is a lineup) and Add to calendar.
// Idle buttons are plain and neutral; the flyer's colour (CSS vars --accent / --accent-fg set on the card) only
// shows once a button is active, with a press-scale and a short burst + check when an action succeeds. Every button has an aria-label and a tooltip.
function RailButton({ label, onClick, pressed, burst, pop, cue, disabled, children, testid }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      data-testid={testid}
      className={`group relative flex h-11 w-11 items-center justify-center rounded-xl transition-[transform,background-color,color,box-shadow] duration-200 active:scale-90 disabled:opacity-40 ${
        pressed
          ? 'bg-[hsl(var(--accent))] text-[var(--accent-fg)]'
          : 'bg-white/[0.06] text-gray-200 hover:bg-white/[0.1]'
      } ${pop ? 'anim-pop' : ''} ${cue ? 'anim-share-cue' : ''}`}
    >
      {children}
      {burst > 0 && (
        <span key={burst} aria-hidden="true">
          <span className="burst-ring" />
          {[0, 60, 120, 180, 240, 300].map(a => <span key={a} className="burst-dot" style={{ '--a': `${a}deg` }} />)}
        </span>
      )}
      <span className="pointer-events-none absolute right-full mr-2 hidden whitespace-nowrap rounded-md bg-black/85 px-2 py-1 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:hover)]:block" aria-hidden="true">{label}</span>
    </button>
  )
}

export default function ActionRail({
  title, canFollow, followAll, followSome, followLabel, shareDone, shareBurst, cue, calDone, calBurst, followBurst, upcoming,
  onShare, onFollow, onCalendar,
}) {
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
      {upcoming && (
        <RailButton label={calDone ? 'Calendar file ready' : 'Add to calendar'} onClick={onCalendar} pressed={calDone} burst={calBurst} testid="rail-calendar">
          {calDone ? <CheckIcon width="20" height="20" /> : <CalendarPlusIcon width="20" height="20" />}
        </RailButton>
      )}
    </div>
  )
}
