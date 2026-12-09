import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { tierPriceText } from '../lib/tiers'

// A compact gold-glass popover above the Tickets pill. Same material as the share arc
// (frosted gold rim, soft shadow) and the same rule: no full-screen blur, just an
// invisible dismiss layer. Lists each printed tier as printed (label only if the
// flyer had one) and a "Get tickets" action when there is a link.
export default function TicketSheet({ tiers, link, rsvpPath = '', onClose, returnFocusRef }) {
  const panelRef = useRef(null)

  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus())
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('keydown', onKey)
      returnFocusRef?.current?.focus?.()
    }
  }, [onClose, returnFocusRef])

  const hasLink = link?.kind === 'internal' || link?.kind === 'external'
  const rows = Array.isArray(tiers) ? tiers : []

  return (
    <>
      <div className="share-hit" onClick={onClose} aria-hidden="true" data-testid="ticket-dim" />
      <div
        id="ticket-sheet"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Tickets"
        tabIndex={-1}
        data-testid="ticket-sheet"
        className="ticket-sheet animate-sheet-in"
      >
        {rows.length > 0 && (
          <ul className="flex flex-col gap-0.5" data-testid="ticket-tiers">
            {rows.map((t, i) => {
              const name = String(t?.name ?? t?.label ?? '').trim()
              return (
                <li key={i} className="flex items-baseline justify-between gap-3 py-1.5" data-testid="ticket-tier">
                  {name ? <span className="min-w-0 truncate text-[13px] font-medium text-white/90">{name}</span> : <span className="min-w-0" />}
                  <span className="shrink-0 text-[13px] font-semibold tabular-nums tracking-tight text-primary">{tierPriceText(t)}</span>
                </li>
              )
            })}
          </ul>
        )}
        {hasLink && (
          link.kind === 'internal' ? (
            <Link to={link.path} onClick={onClose} className="ticket-sheet-get" data-testid="ticket-get">Get tickets</Link>
          ) : (
            <a href={link.href} target="_blank" rel="noopener noreferrer" onClick={onClose} className="ticket-sheet-get" data-testid="ticket-get">Get tickets</a>
          )
        )}
        {rsvpPath && !hasLink && (
          <Link to={rsvpPath} onClick={onClose} className="ticket-sheet-get" data-testid="ticket-reserve">Reserve</Link>
        )}
      </div>
    </>
  )
}
