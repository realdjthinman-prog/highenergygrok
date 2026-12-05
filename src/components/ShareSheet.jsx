import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { ShareIcon, CalendarPlusIcon } from './Icons'

const I = { width: 18, height: 18 }
const DownloadIcon = (p) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...I} {...p}><path d="M12 4v11M8 11l4 4 4-4" /><path d="M5 19h14" /></svg>)
const LinkIcon = (p) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...I} {...p}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" /></svg>)

// One menu for everything you can do with an event: Share, Save image, Copy link, Add to calendar.
// A bottom sheet (thumb reach); tap outside, Cancel or Escape closes it.
export default function ShareSheet({ title, sub, thumb, canSave, canCalendar, onShare, onSave, onCopy, onCalendar, onClose }) {
  const first = useRef(null)
  useEffect(() => {
    const prev = document.activeElement
    first.current?.focus()
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true); prev?.focus?.() }
  }, [onClose])

  const rows = [
    { key: 'share', icon: <ShareIcon {...I} />, label: 'Share…', hint: 'Messages, WhatsApp, Instagram, contacts', run: onShare },
    canSave && { key: 'save', icon: <DownloadIcon />, label: 'Save image', hint: 'The flyer to Photos or Files', run: onSave },
    { key: 'copy', icon: <LinkIcon />, label: 'Copy link', hint: 'Paste it anywhere', run: onCopy },
    canCalendar && { key: 'cal', icon: <CalendarPlusIcon {...I} />, label: 'Add to calendar', hint: 'Downloads a calendar file', run: onCalendar },
  ].filter(Boolean)

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={onClose} role="dialog" aria-modal="true" aria-label={`Share ${title}`} data-testid="share-sheet">
      <div className="w-full max-w-md animate-sheet-in rounded-t-2xl border-t border-border bg-surface px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" aria-hidden="true" />
        <div className="mb-2 flex items-center gap-3">
          {thumb && <img src={thumb} alt="" className="h-[50px] w-10 shrink-0 rounded object-cover" />}
          <div className="min-w-0">
            <p className="truncate font-display text-base font-bold uppercase tracking-wide">{title}</p>
            {sub && <p className="truncate text-xs text-muted-foreground">{sub}</p>}
          </div>
        </div>
        {rows.map((r, i) => (
          <button key={r.key} ref={i === 0 ? first : undefined} type="button" onClick={() => { r.run(); onClose() }} data-testid={`sheet-${r.key}`}
            className="flex min-h-[56px] w-full items-center gap-3 border-t border-border/70 py-2 text-left">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-primary">{r.icon}</span>
            <span className="min-w-0"><span className="block text-[15px] font-semibold">{r.label}</span><span className="block truncate text-xs text-muted-foreground">{r.hint}</span></span>
          </button>
        ))}
        <button type="button" onClick={onClose} className="mt-2 h-11 w-full rounded-lg border border-border text-sm font-semibold text-muted-foreground">Cancel</button>
      </div>
    </div>,
    document.body,
  )
}
