import EntertainerChip from './EntertainerChip'
import { StarIcon, StarOutlineIcon } from './Icons'

// An event's lineup (tap a name to follow, the star follows them all) and its description exactly as the flyer / organizer
// wrote it. Shown in the "…" sheet that floats over the flyer. Nothing is added, summarised or reworded.
export default function EventDetails({ entertainers, follows, verified, onToggleFollow, onToggleAll, allFollowed, followedN, followLabel, description, details }) {
  return (
    <>
      {entertainers.length > 0 && (
        <div data-testid="entertainers">
          <div className="mb-2 flex items-center gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-white/60">Entertainers</p>
            <button type="button" onClick={onToggleAll} aria-label={followLabel} title={followLabel} aria-pressed={allFollowed} data-testid="rail-follow"
              className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md before:absolute before:-inset-2 before:content-[''] active:scale-95 ${allFollowed ? 'text-primary' : 'text-white/60'}`}>
              {allFollowed ? <StarIcon width="15" height="15" /> : followedN > 0 ? <StarIcon width="15" height="15" className="opacity-50" /> : <StarOutlineIcon width="15" height="15" />}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {entertainers.map(e => (
              <EntertainerChip key={e.key} name={e.name} verified={!!(e.id && verified?.people?.has(e.id))} following={follows.has(e.key)} onToggle={() => onToggleFollow(e)} socials={e.socials} />
            ))}
          </div>
        </div>
      )}
      {(description || details) && (
        <div className={`space-y-2 text-sm leading-relaxed text-white/80 ${entertainers.length > 0 ? 'mt-4' : ''}`} data-testid="slide-description">
          {description && <p className="whitespace-pre-line">{description}</p>}
          {details && <p className="whitespace-pre-line">{details}</p>}
        </div>
      )}
    </>
  )
}
