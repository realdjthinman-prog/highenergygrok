import { useEffect, useRef } from 'react'
import { useFocusTrap } from '../lib/focusTrap'
import { createPortal } from 'react-dom'
import { useSheetPresence } from '../lib/sheetPresence'
import SignInPanel from './SignInPanel'
import { CloseIcon } from './Icons'

// Sign-in as a compact bottom sheet over the event card (signed-out tap on the deal pill, or on Save). No blurb: the
// panel's own heading, email, password and one button. When the session appears the caller closes it and continues
// (deal pill -> reserve sheet).
export default function SignInSheet({ onClose, title = 'Sign in' }) {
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
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" data-testid="signin-dim" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="badge-sheet animate-sheet-in signin-sheet" data-testid="signin-sheet">
        <div className="relative mb-1 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onClose} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
        <SignInPanel title={title} blurb="" />
      </div>
    </>,
    document.body,
  )
}
