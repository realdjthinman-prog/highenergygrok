import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

const I = { width: 18, height: 18 }
const svg = (d) => (p) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...I} {...p}>{d}</svg>)
const SendIcon = svg(<><path d="M21 3 10.5 13.5" /><path d="M21 3l-6.5 18-4-7.5L3 9.5 21 3Z" /></>)
const StoryIcon = svg(<><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="3.8" /><path d="M17.2 6.9h.01" strokeWidth="2.4" /></>)
const DownloadIcon = svg(<><path d="M12 4v11M8 11l4 4 4-4" /><path d="M5 19h14" /></>)
const LinkIcon = svg(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" /></>)

// Everything for sending this event out: Send to a friend, Instagram Story, Save to Photos (the original file), Copy link.
// A bottom sheet (thumb reach); tap outside, Cancel or Escape closes it. (Calendar / Recap and Tickets float above the tab bar.)
export default function ShareSheet({ title, sub, thumb, hasFlyer, onFriend, onStory, onSave, onCopy, onClose }) {
  const first = useRef(null)
  useEffect(() => {
    const prev = document.activeElement
    first.current?.focus()
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true); prev?.focus?.() }
  }, [onClose])

  const rows = [
    { key: 'friend', icon: <SendIcon />, label: 'Send to a friend', hint: 'Messages, WhatsApp or any app', run: onFriend },
    hasFlyer && { key: 'story', icon: <StoryIcon />, label: 'Instagram Story', hint: 'A ready-to-post picture of the flyer', run: onStory },
    hasFlyer && { key: 'save', icon: <DownloadIcon />, label: 'Save to Photos', hint: 'The original flyer file', run: onSave },
    { key: 'copy', icon: <LinkIcon />, label: 'Copy link', hint: 'Paste it anywhere', run: onCopy },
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
