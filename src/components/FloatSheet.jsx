import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusTrap } from '../lib/focusTrap'
import { createPortal } from 'react-dom'
import { useSheetPresence } from '../lib/sheetPresence'
import { CloseIcon } from './Icons'

export const EXIT_MS = 170
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// Close with a short exit animation, then tell the owner. Reduced motion: immediately.
export function useExit(onClosed, ms = EXIT_MS) {
  const [closing, setClosing] = useState(false)
  const timer = useRef(0)
  const done = useRef(false)
  useEffect(() => () => clearTimeout(timer.current), [])
  const close = useCallback(() => {
    if (done.current) return
    done.current = true
    if (reducedMotion()) { onClosed(); return }
    setClosing(true)
    timer.current = setTimeout(onClosed, ms)
  }, [onClosed, ms])
  return [closing, close]
}

// A bottom sheet that FLOATS over the screen: inset from the edges, rounded on all corners, a dim behind it, floats UP into place
// (and back down on close). It never moves or resizes anything behind it; the flyer stays exactly where it is.
// Mounted in a portal on <body>, so nothing in the carousel re-renders or restyles when it opens.
// tall: a full-height sheet (the Birthday Package form: scrolling body + pinned footer); hideClose: the view draws its own close button in its header.
export default function FloatSheet({ label, onClose, children, testid = 'float-sheet', dimTestid, returnFocusRef, scroll = true, tall = false, hideClose = false }) {
  const panelRef = useRef(null)
  useFocusTrap(panelRef)
  const [closing, close] = useExit(onClose)
  useSheetPresence()
  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }
    window.addEventListener('keydown', onKey, true)
    const ret = returnFocusRef
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey, true); ret?.current?.focus?.({ preventScroll: true }) }
  }, [close, returnFocusRef])
  return createPortal(
    <>
      <div className={`float-sheet-dim ${closing ? 'is-closing' : ''}`} onClick={close} aria-hidden="true" data-testid={dimTestid || `${testid}-dim`} />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} data-testid={testid}
        className={`float-sheet ${closing ? 'is-closing' : ''} ${scroll ? 'float-sheet-scroll' : ''} ${tall ? 'float-sheet-tall' : ''}`}>
        <div className="relative mb-1.5 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          {!hideClose && <button type="button" onClick={close} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>}
        </div>
        {typeof children === 'function' ? children(close) : children}
      </div>
    </>,
    document.body,
  )
}
