import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useSheetPresence } from '../lib/sheetPresence'
import { PlusIcon, CalendarCheckIcon, ChevronRightIcon, CloseIcon } from './Icons'

// The small menu (☰, top-right of the events screen, for everyone). Two rows: Post an event and My calendar.
// "Post an event" goes to /create, which already decides: signed out -> sign in (and returns to /create), signed in without the
// posting role -> the request / upgrade screen, with the role -> the create flow.
export default function EventsMenuSheet({ onClose }) {
  const panelRef = useRef(null)
  useSheetPresence()
  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus())
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKey)
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey) }
  }, [onClose])
  const row = 'flex min-h-[60px] items-center gap-3.5 border-t border-white/10 px-2 text-white first:border-t-0 active:bg-white/5'
  const ico = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-primary'
  return createPortal(
    <>
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" data-testid="menu-dim" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Menu" tabIndex={-1} className="badge-sheet animate-sheet-in" data-testid="menu-sheet">
        <div className="relative mb-1 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onClose} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
        <nav aria-label="Menu">
          <Link to="/create" className={row} data-testid="menu-post" onClick={onClose}>
            <span className={ico}><PlusIcon width="20" height="20" /></span>
            <span className="flex-1 text-[16px] font-semibold">Post an event</span>
            <ChevronRightIcon width="18" height="18" className="text-white/40" />
          </Link>
          <Link to="/me/calendar" className={row} data-testid="menu-my-calendar" onClick={onClose}>
            <span className={ico}><CalendarCheckIcon width="20" height="20" /></span>
            <span className="flex-1 text-[16px] font-semibold">My calendar</span>
            <ChevronRightIcon width="18" height="18" className="text-white/40" />
          </Link>
        </nav>
      </div>
    </>,
    document.body,
  )
}
