import { useEffect, useRef } from 'react'
import { useFocusTrap } from '../lib/focusTrap'
import { createPortal } from 'react-dom'
import { useSheetPresence } from '../lib/sheetPresence'
import RsvpTicket from './RsvpTicket'
import { CloseIcon } from './Icons'

// My Tickets: tapping a ticket opens its QR in a gold-glass bottom sheet (same content as /ticket/:token).
export default function TicketQrSheet({ ticket, onClose }) {
  useSheetPresence()   // body data-sheet-open / --sheet-top while this sheet is up (shared signal, src/lib/sheetPresence.js)
  const panelRef = useRef(null)
  useFocusTrap(panelRef)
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
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" data-testid="qr-sheet-dim" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Ticket" tabIndex={-1} className="badge-sheet animate-sheet-in" data-testid="qr-sheet">
        <div className="relative mb-1 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onClose} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
        <RsvpTicket ticket={ticket} compact />
      </div>
    </>,
    document.body,
  )
}
