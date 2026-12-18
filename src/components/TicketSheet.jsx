import { useEffect, useRef, useState } from 'react'
import { useFocusTrap } from '../lib/focusTrap'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useSheetPresence } from '../lib/sheetPresence'
import { tierPriceText, tierDisplayName } from '../lib/tiers'
import SoldOutChip from './SoldOutChip'
import { CloseIcon, CheckIcon } from './Icons'
import TicketCodeChip from './TicketCodeChip'

// Printed tier, as printed: the label (name / label) and the price. When the label already carries the price
// ("FREE BEFORE 10PM", "$10 AFTER") the price is not repeated beside it.
export function tierRowParts(t) {
  const label = String(tierDisplayName(t?.name ?? t?.label) ?? '').trim()
  const price = tierPriceText(t)
  const norm = (s) => s.toLowerCase().replace(/\s+/g, '')
  const dup = label && (norm(label).includes(norm(price)) || (price === 'Free' && /\bfree\b/i.test(label)))
  return { label, price: dup ? '' : price }
}

// The tiers sheet: a gold-glass bottom sheet (same as the reserve sheet). Each printed tier (2+) is a tap-to-pick row;
// one action under them: "Get tickets" (link) or the RSVP sheet.
export default function TicketSheet({ tiers, link, rsvpPath = '', onReserve = null, onClose, returnFocusRef, codeChip = '', onGet = null }) {
  useSheetPresence()   // body data-sheet-open / --sheet-top while this sheet is up (shared signal, src/lib/sheetPresence.js)
  const panelRef = useRef(null)
  useFocusTrap(panelRef)
  const [picked, setPicked] = useState(null)

  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus())
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
      returnFocusRef?.current?.focus?.()
    }
  }, [onClose, returnFocusRef])

  const hasLink = link?.kind === 'internal' || link?.kind === 'external'
  const rows = Array.isArray(tiers) ? tiers : []

  // Rendered in a portal, but React still bubbles its clicks up to the action row, whose capture handler closes the
  // tiers sheet on any click outside [data-ticket-wrap]; stop them here so picking a tier keeps the sheet open.
  return createPortal(
    <div data-ticket-wrap="" onClick={(e) => e.stopPropagation()} className="contents">
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" data-testid="ticket-dim" />
      <div id="ticket-sheet" ref={panelRef} role="dialog" aria-modal="true" aria-label="Tickets" tabIndex={-1} data-testid="ticket-sheet" className="badge-sheet animate-sheet-in">
        <div className="relative mb-2 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onClose} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
        {rows.length > 0 && (
          <ul className="flex flex-col gap-2" role="radiogroup" aria-label="Ticket tiers" data-testid="ticket-tiers">
            {rows.map((t, i) => {
              const { label, price } = tierRowParts(t)
              const on = picked === i
              return (
                <li key={i}>
                  <button type="button" role="radio" aria-checked={on} disabled={t.sold_out === true} onClick={() => setPicked(i)} data-testid="ticket-tier"
                    className={`flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border px-4 text-left transition-colors disabled:opacity-55 ${on ? 'border-primary bg-primary/15' : 'border-white/12 bg-white/5'}`}>
                    {label ? <span className="flex min-w-0 items-center gap-2"><span className="break-words text-[15px] font-semibold text-white">{label}</span>{t.sold_out === true && <SoldOutChip />}</span> : <span className="min-w-0" />}
                    <span className="flex shrink-0 items-center gap-2">
                      {price && <span className="text-[15px] font-bold tabular-nums tracking-tight text-primary">{price}</span>}
                      <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${on ? 'border-primary bg-primary text-[#17120a]' : 'border-white/30'}`} aria-hidden="true">{on && <CheckIcon width="13" height="13" />}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {picked !== null && typeof rows[picked]?.notes === 'string' && rows[picked].notes.trim() && (
          <p className="mt-2 px-1 text-xs leading-snug text-white/55" data-testid="ticket-fineprint" aria-live="polite">{rows[picked].notes.trim().slice(0, 200)}</p>
        )}
        {hasLink && (
          link.kind === 'internal' ? (
            <Link to={link.path} onClick={() => { onGet?.(); onClose() }} className="ticket-sheet-get !mt-4" data-testid="ticket-get">Get tickets</Link>
          ) : (
            <a href={link.href} target="_blank" rel="noopener noreferrer" onClick={() => { onGet?.(); onClose() }} className="ticket-sheet-get !mt-4" data-testid="ticket-get">Get tickets</a>
          )
        )}
        {codeChip && hasLink && link.kind !== 'internal' && <div className="mt-2 flex justify-center"><TicketCodeChip code={codeChip} /></div>}
        {rsvpPath && !hasLink && (
          onReserve
            ? <button type="button" onClick={() => { onClose(); onReserve() }} className="ticket-sheet-get !mt-4" data-testid="ticket-reserve">Reserve</button>
            : <Link to={rsvpPath} onClick={() => { onGet?.(); onClose() }} className="ticket-sheet-get !mt-4" data-testid="ticket-reserve">Reserve</Link>
        )}
      </div>
    </div>,
    document.body,
  )
}
