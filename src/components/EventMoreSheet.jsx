import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import EntertainerChip from './EntertainerChip'
import { useSheetPresence } from '../lib/sheetPresence'
import { StarIcon, StarOutlineIcon, CloseIcon } from './Icons'

// "More" for one event: the full lineup (tap a name to follow, the star follows them all), then the description exactly as the
// flyer / organizer wrote it. Docked to the bottom in the gold-glass material of the badge sheet. The card itself keeps only
// title, venue, date and the action buttons, so nothing floats over this text any more.
export default function EventMoreSheet({ title, entertainers, follows, verified, onToggleFollow, onToggleAll, allFollowed, followedN, followLabel, description, details, footer = null, onClose }) {
  const panelRef = useRef(null)
  useSheetPresence()
  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus())
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  return createPortal(
    <>
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" data-testid="more-dim" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={`More about ${title}`} tabIndex={-1} className="badge-sheet animate-sheet-in" data-testid="more-sheet">
        <div className="relative mb-2 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onClose} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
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
                <EntertainerChip key={e.key} name={e.name} verified={!!(e.id && verified?.people?.has(e.id))} following={follows.has(e.key)} onToggle={() => onToggleFollow(e)} />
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
        {footer && <div className="mt-3 flex justify-end">{footer}</div>}
      </div>
    </>,
    document.body,
  )
}
