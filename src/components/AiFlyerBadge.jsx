// The small "AI flyer" tag on event cards and the flyer viewer (src/lib/aiFlyer.js). Renders nothing for a flyer without the tag,
// so it is invisible until an event carries one.
import { aiFlyerOf, aiBadgeTitle, AI_BADGE_LABEL } from '../lib/aiFlyer'

export default function AiFlyerBadge({ ev, className = '' }) {
  const mark = aiFlyerOf(ev)
  if (!mark) return null
  return (
    <span data-testid="ai-flyer-badge" data-source={mark.source} title={aiBadgeTitle(mark)} aria-label={aiBadgeTitle(mark)}
      className={'pointer-events-none inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/85 ring-1 ring-white/15 backdrop-blur ' + className}>
      <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z" /></svg>
      {AI_BADGE_LABEL}
    </span>
  )
}
