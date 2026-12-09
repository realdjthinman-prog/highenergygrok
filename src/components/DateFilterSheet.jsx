import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useSheetPresence } from '../lib/sheetPresence'
import { CloseIcon } from './Icons'

// The date groups that used to be written above the flyer ("This Weekend", "Tonight", ...), as chips in a bottom sheet.
// Same groups and labels as the heading logic (buildTabs); "All" clears the filter. Picking a chip filters the swiper.
export default function DateFilterSheet({ tabs, active, onPick, onClose }) {
  const panelRef = useRef(null)
  useSheetPresence()
  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus())
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKey)
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey) }
  }, [onClose])
  const chip = (on) => `touch inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-[15px] font-semibold ring-1 transition active:scale-95 ${on ? 'bg-primary text-primary-foreground ring-primary' : 'bg-white/10 text-white ring-white/15'}`
  return createPortal(
    <>
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" data-testid="filter-dim" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Filter by date" tabIndex={-1} className="badge-sheet animate-sheet-in" style={{ maxHeight: '58dvh' }} data-testid="filter-sheet">
        <div className="relative mb-3 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onClose} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
        <div className="flex flex-wrap gap-2 pb-2" role="group" aria-label="Date">
          <button type="button" onClick={() => onPick(null)} aria-pressed={!active} className={chip(!active)} data-testid="filter-chip-all">All</button>
          {tabs.map(t => (
            <button key={t.id} type="button" onClick={() => onPick(t.id)} aria-pressed={active === t.id} className={chip(active === t.id)} data-testid={`filter-chip-${t.id}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
    </>,
    document.body,
  )
}
