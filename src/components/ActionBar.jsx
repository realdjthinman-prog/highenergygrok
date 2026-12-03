import { CheckIcon, PlusIcon, ShareIcon } from './Icons'

// Pinned above the tab bar on the current event. Share is the loud action; Follow is the quiet second one.
// Tickets are deliberately not here (a small text link lives in the event details, only when a link exists).
export default function ActionBar({ title, entertainers, followedCount, onShare, onToggleFollow }) {
  const n = entertainers.length
  const all = n > 0 && followedCount === n
  const label = all
    ? 'Following'
    : n === 1 ? 'Follow' : `Follow all ${n}`
  const aria = all
    ? `Following ${n === 1 ? entertainers[0].name : `${n} entertainers`}. Tap to unfollow`
    : `Follow ${n === 1 ? entertainers[0].name : `${n} entertainers`}`

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[var(--tabbar)] z-30 px-4 pb-3 pt-6 bg-gradient-to-t from-ink via-ink/85 to-transparent"
      data-testid="action-bar"
    >
      <div className="pointer-events-auto mx-auto flex max-w-md items-center gap-2.5">
        <button
          type="button"
          onClick={onShare}
          aria-label={`Share ${title}`}
          className="press flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-brand text-base font-semibold text-brand-fg shadow-[0_8px_28px_-6px_hsl(var(--brand)/0.55)]"
          data-testid="share-button"
        >
          <ShareIcon width="20" height="20" /> Share
        </button>
        {n > 0 && (
          <button
            type="button"
            onClick={onToggleFollow}
            aria-pressed={all}
            aria-label={aria}
            className={`press flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-full px-5 text-base font-medium ring-1 backdrop-blur-xl transition-colors ${
              all ? 'bg-brand/15 text-brand ring-brand/50' : 'bg-white/[0.07] text-white ring-white/20'
            }`}
            data-testid="follow-button"
          >
            {all ? <CheckIcon width="18" height="18" /> : <PlusIcon width="18" height="18" />} {label}
          </button>
        )}
      </div>
    </div>
  )
}
