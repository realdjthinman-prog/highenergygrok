import { useEffect, useRef } from 'react'

const svg = (d) => (p) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="26" height="26" aria-hidden="true" {...p}>{d}</svg>)
const SendIcon = svg(<><path d="M21 3 10.5 13.5" /><path d="M21 3l-6.5 18-4-7.5L3 9.5 21 3Z" /></>)
const StoryIcon = svg(<><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="3.8" /><path d="M17.2 6.9h.01" strokeWidth="2.4" /></>)
const DownloadIcon = svg(<><path d="M12 4v11M8 11l4 4 4-4" /><path d="M5 19h14" /></>)
const LinkIcon = svg(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" /></>)

const circle = 'flex h-[52px] w-[52px] items-center justify-center rounded-full border border-white/20 bg-black/60 text-primary shadow-[0_10px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl backdrop-saturate-150 transition-transform active:scale-95'

// The four ways to send an event out, as icon-only frosted circles stacked in a column directly above the Share pill
// (replaces the old bottom sheet). Rendered inside the Share pill's wrapper so it is anchored to it; the first action
// (Send to a friend) is the one nearest the pill. The caller owns the dim layer behind it and the open state.
// Escape closes it and focus returns to the Share pill.
export default function ShareFloat({ hasFlyer, onFriend, onStory, onSave, onCopy, onClose, returnFocusRef }) {
  const first = useRef(null)
  useEffect(() => {
    first.current?.focus({ preventScroll: true })
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      returnFocusRef?.current?.focus?.({ preventScroll: true })
    }
  }, [onClose, returnFocusRef])

  const items = [
    { key: 'friend', label: 'Send to a friend', Icon: SendIcon, run: onFriend },
    hasFlyer && { key: 'story', label: 'Instagram Story', Icon: StoryIcon, run: onStory },
    hasFlyer && { key: 'save', label: 'Save to Photos', Icon: DownloadIcon, run: onSave },
    { key: 'copy', label: 'Copy link', Icon: LinkIcon, run: onCopy },
  ].filter(Boolean)

  return (
    <div id="share-float" role="group" aria-label="Share options" data-testid="share-float"
      className="pointer-events-auto absolute bottom-full left-1/2 z-10 mb-2.5 flex -translate-x-1/2 flex-col-reverse gap-2">
      {items.map((it, i) => (
        <button key={it.key} ref={i === 0 ? first : undefined} type="button" aria-label={it.label} title={it.label} data-testid={`float-${it.key}`}
          onClick={() => { it.run(); onClose() }} className={circle}>
          <it.Icon />
        </button>
      ))}
    </div>
  )
}
