import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { eventTitle } from '../lib/text'
import { withPrimaryMedia } from '../lib/primaryMedia'
import EventEditForm from './EventEditForm'
import { FORM_WIDE } from '../lib/formLayout'
import RsvpGuests from './RsvpGuests'
import { PromoFlyersEditor } from './OwnerMedia'
import EditFlyerDesigner from './EditFlyerDesigner'
import EditAnimateFlyer from './EditAnimateFlyer'
import { isMotionEnabled } from '../lib/motionPlan'
import { eventMedia } from '../lib/flyerMedia'
import { ImageIcon, UsersIcon, GiftIcon, LinkIcon, ListIcon as StatsIcon } from './Icons'
import { showToast } from '../lib/toast'
import { useAuth } from '../lib/auth'
import { Link } from 'react-router-dom'
import { ListIcon } from './Icons'

// The owner / admin editor on the event page, as a full screen of its own (an app screen, not a form in a sheet): a flyer header and one
// row per thing to edit (EventEditForm); "Flyers" (add another flyer, and which picture the card leads with) and "Guests" are two more
// rows that open their own sheet. Only opened for someone who may edit; the database re-checks every save. onChanged(nextEvent) keeps the
// card behind the screen up to date without reloading the feed (so the swiper stays on this event).
export default function EventEditSheet({ ev, initialRow = '', onClose, onChanged }) {
  const { isAdmin } = useAuth()
  // the screen covers the card: lock the page behind it
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])
  const extras = [
    { id: 'flyers', icon: ImageIcon, label: 'Flyers', value: ev.media_count > 1 ? `${ev.media_count} flyers` : 'Cover and extra flyers',
      render: () => <PromoFlyersEditor ev={ev} onCoverChange={(row) => onChanged?.({ ...withPrimaryMedia(ev, row), primary_media_id: row ? row.id : null })} onAdded={() => onChanged?.({ ...ev, media_count: (ev.media_count || 0) + 1 })} /> },
    // Animate flyer (Edit must match Create: only for static image flyers)
    ...(eventMedia(ev).type === 'image' ? [{ id: 'animate-flyer', icon: ImageIcon, label: 'Animate flyer', value: isMotionEnabled(ev) ? 'On · Custom motion active' : 'Custom motion for this flyer', render: () => <EditAnimateFlyer ev={ev} onChanged={onChanged} /> }] : []),
    // the same AI designer as Create from details (Edit must match Create)
    { id: 'ai-flyer', icon: ImageIcon, label: 'Design a flyer with AI', value: 'A new main flyer from the event details', render: () => <EditFlyerDesigner ev={ev} onChanged={onChanged} /> },
    ...(isAdmin ? [{ id: 'listings', icon: ListIcon, label: 'Listing kit', value: 'Copy for outside event calendars', render: () => (
      <div className="space-y-3 p-4" data-testid="listing-kit-panel">
        <p className="text-sm text-gray-300">Ready-to-paste copy, flyer sizes and a Posted checklist for Facebook Events, AllEvents, Metro Times, 313.events and more. Admins only.</p>
        <Link to={'/admin/events/' + encodeURIComponent(ev.id) + '/listings'} onClick={onClose} className="touch inline-flex items-center rounded-control bg-brand px-4 font-bold text-brand-fg" data-testid="listing-kit-link">Open the Listing kit</Link>
      </div>
    ) }] : []),
    // pass links: one shareable link with N spots and a locked price (highenergy.app/<name>), on every event that takes RSVPs or sells tickets
    ...(ev.rsvp_enabled || ev.sell_tickets ? [{ id: 'passes', icon: GiftIcon, label: 'Pass links', value: 'Share a link · see claims', render: () => (
      <div className="flex gap-2 p-4" data-testid="pass-links-panel">
        <Link to={'/me/events/' + encodeURIComponent(ev.id) + '/passes/new'} onClick={onClose} aria-label="New pass link" className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-brand font-bold text-brand-fg" data-testid="pass-links-new"><LinkIcon width="20" height="20" />New</Link>
        <Link to={'/me/events/' + encodeURIComponent(ev.id) + '/passes'} onClick={onClose} aria-label="Pass links and claims" className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-white/[0.07] font-semibold ring-1 ring-white/10" data-testid="pass-links-open"><StatsIcon width="20" height="20" />Links</Link>
      </div>
    ) }] : []),
    ...(ev.rsvp_enabled ? [{ id: 'guests', icon: UsersIcon, label: 'Guests', value: 'Door list and check-in', render: () => <RsvpGuests ev={ev} /> }] : []),
  ]
  return createPortal(
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-ink animate-page-in" role="dialog" aria-modal="true" aria-label={`Edit ${eventTitle(ev)}`} data-testid="event-edit-sheet">
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 h-64 bg-[radial-gradient(60%_100%_at_50%_0%,hsl(var(--brand)/0.16),transparent)]" />
      <div className={`relative mx-auto min-h-full w-full max-w-md ${FORM_WIDE} pt-[env(safe-area-inset-top)]`}>
        <EventEditForm ev={ev} extras={extras} initialRow={initialRow} onCancel={onClose} onPatched={(next) => onChanged?.(next)} onSaved={(next) => { onChanged?.(next); showToast({ text: 'Event updated' }); onClose() }} />
      </div>
    </div>,
    document.body,
  )
}
