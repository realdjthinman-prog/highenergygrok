import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { eventTitle } from '../lib/text'
import { withPrimaryMedia } from '../lib/primaryMedia'
import EventEditForm from './EventEditForm'
import RsvpGuests from './RsvpGuests'
import { PromoFlyersEditor } from './OwnerMedia'
import { CloseIcon } from './Icons'
import { showToast } from '../lib/toast'

// The owner / admin sheet on the event page: "Details" (every field, pre-filled) and "Flyers" (add another flyer, and which picture the card
// leads with). Only opened for someone who may edit; the database re-checks every save. onChanged(nextEvent) keeps the card
// behind the sheet up to date without reloading the feed (so the swiper stays on this event).
export default function EventEditSheet({ ev, onClose, onChanged }) {
  const [tab, setTab] = useState('details')
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const tabs = [['details', 'Details'], ['cover', 'Flyers'], ...(ev.rsvp_enabled ? [['guests', 'Guests']] : [])]
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={onClose} role="dialog" aria-modal="true" aria-label={`Edit ${eventTitle(ev)}`} data-testid="event-edit-sheet">
      <div className="relative max-h-[92dvh] w-full max-w-md animate-sheet-in overflow-y-auto rounded-t-2xl bg-surface pb-[env(safe-area-inset-bottom)]" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center gap-2 bg-surface/95 p-3 backdrop-blur-xl">
          <div className="flex min-w-0 flex-1 gap-2 text-sm" role="tablist" aria-label="What to edit">
            {tabs.map(([v, l]) => (
              <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)}
                className={`touch flex-1 rounded-control px-3 ${tab === v ? 'bg-brand text-brand-fg font-semibold' : 'bg-raised'}`}>{l}</button>
            ))}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-11 w-11 shrink-0 items-center justify-center text-muted-foreground"><CloseIcon width="18" height="18" /></button>
        </div>
        {tab === 'guests' ? <RsvpGuests ev={ev} /> : tab === 'details'
          ? <EventEditForm ev={ev} onCancel={onClose} onPatched={(next) => onChanged?.(next)} onSaved={(next) => { onChanged?.(next); showToast({ text: 'Event updated' }); onClose() }} />
          : <PromoFlyersEditor ev={ev} onCoverChange={(row) => onChanged?.({ ...withPrimaryMedia(ev, row), primary_media_id: row ? row.id : null })} onAdded={() => onChanged?.({ ...ev, media_count: (ev.media_count || 0) + 1 })} />}
      </div>
    </div>,
    document.body,
  )
}
