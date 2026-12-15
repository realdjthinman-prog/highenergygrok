// Building blocks of Create > Review (round 2 design the user approved on Dec 11, 2026):
//   ReviewRow  - gold round icon + value, NO text label (aria-label carries the name); short fields edit in place; the amber ring + pencil
//                only when the flyer reading was unsure; a red ring when publishing found it empty
//   TallSheet  - the floating sheet (gold edge, inset) about 78% tall, with the top of the flyer pinned above it so it stays in view
//   Choice     - the compact RSVP / Tiers / Sell (or Link / Tiers / Sell) pills
import { useEffect, useRef, useState } from 'react'
import { pt } from '../lib/pointerCopy'
import { createPortal } from 'react-dom'
import { useExit } from './FloatSheet'
import { useSheetPresence } from '../lib/sheetPresence'
import { CardIcon, CheckIcon, ChevronRightIcon, CloseIcon, HandIcon, LinkIcon, PencilIcon, TicketIcon } from './Icons'

export const reviewInput = 'min-h-[48px] w-full rounded-2xl bg-white/[0.07] px-4 text-[16px] text-white placeholder:text-white/30 outline-none ring-1 ring-white/10 focus:ring-brand/70 [color-scheme:dark]'
export const round = 'flex shrink-0 items-center justify-center rounded-full'

const Mark = ({ label }) => (
  <span className={`${round} h-9 w-9 bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/60`} role="img" aria-label={`${label}: check this`} data-testid="row-mark"><PencilIcon width="17" height="17" /></span>
)

export function DoneButtons({ onDone, onCancel }) {
  return (
    <div className="mt-2.5 flex items-center justify-end gap-2.5">
      {onCancel && <button type="button" onClick={onCancel} aria-label="Cancel" data-testid="row-cancel" className={`${round} h-11 w-11 bg-white/10 text-white/80`}><CloseIcon width="18" height="18" /></button>}
      <button type="button" onClick={onDone} aria-label="Done" data-testid="row-done" className={`${round} h-11 w-11 bg-brand text-brand-fg`}><CheckIcon width="20" height="20" /></button>
    </div>
  )
}

// name: what the row is (screen readers); low: the flyer reading was unsure; problem: required and empty (red);
// editing + edit: the inline editor; sheet: tapping opens a sheet instead (chevron). onDone / onCancel close the inline editor.
export function ReviewRow({ icon: Icon, name, low = false, problem = '', editing = false, onOpen, onDone, onCancel, view, edit, sheet = false, testid }) {
  const warn = !editing && (problem || low)
  return (
    <div data-testid={testid} data-low={low ? 'true' : undefined} data-problem={problem ? 'true' : undefined}
      className={`flex items-center gap-3 px-3.5 py-2.5 ${problem ? 'bg-red-500/[0.06]' : low && !editing ? 'bg-amber-400/[0.04]' : ''}`}>
      <span className={`${round} h-10 w-10 ${editing ? 'bg-brand text-brand-fg' : 'bg-white/10 text-brand'} ${problem ? 'ring-2 ring-red-400' : low && !editing ? 'ring-1 ring-amber-400/70' : ''}`}>
        <Icon width="20" height="20" />
      </span>
      <div className="min-w-0 flex-1">
        {editing ? (
          <>
            {edit}
            {problem && <p className="mt-1 text-xs text-red-400" role="alert">{problem}</p>}
            <DoneButtons onDone={onDone} onCancel={onCancel} />
          </>
        ) : (
          <button type="button" onClick={onOpen} aria-label={pt(`${name}${problem ? ` (${problem})` : low ? ' (check this)' : ''}: tap to ${sheet ? 'open' : 'edit'}`)}
            aria-haspopup={sheet ? 'dialog' : undefined} className="block min-h-[40px] w-full text-left">{view}</button>
        )}
      </div>
      {warn && !problem && <Mark label={name} />}
      {!editing && sheet && <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/30" aria-hidden="true" />}
    </div>
  )
}

// Tall floating sheet. Closes with swipe-down on the handle, ✕, the gold ✓, Esc or the dim. Edits are live (Create's own state), so ✕
// and ✓ both just close it; nothing is saved to the server here.
export function TallSheet({ title, icon: Icon, onClose, children, peek, peekIsVideo = false, testid = 'tall-sheet' }) {
  const [closing, close] = useExit(onClose)
  const [drag, setDrag] = useState(0)
  const start = useRef(null)
  const panelRef = useRef(null)
  useSheetPresence()
  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }
    window.addEventListener('keydown', onKey, true)
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey, true) }
  }, [close])
  const onDown = (e) => { if (e.target.closest('button')) return; start.current = e.clientY; e.currentTarget.setPointerCapture?.(e.pointerId) }
  const onMove = (e) => { if (start.current != null) setDrag(Math.max(0, e.clientY - start.current)) }
  const onUp = () => { if (start.current == null) return; const d = drag; start.current = null; setDrag(0); if (d > 90) close() }
  return createPortal(
    <>
      {peek && (
        <div className={`fixed inset-x-0 top-0 z-[72] flex justify-center bg-black/90 pt-[env(safe-area-inset-top)] ${closing ? 'opacity-0 transition-opacity' : ''}`}
          style={{ height: '150px' }} aria-hidden="true" data-testid="flyer-peek" onClick={close}>
          {peekIsVideo
            ? <video src={peek} muted playsInline className="h-full w-full max-w-xl object-cover" style={{ objectPosition: 'center top' }} />
            : <img src={peek} alt="" className="h-full w-full max-w-xl object-cover" style={{ objectPosition: 'center top' }} />}
        </div>
      )}
      <div className={`float-sheet-dim ${closing ? 'is-closing' : ''}`} onClick={close} aria-hidden="true" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={title} data-testid={testid} tabIndex={-1}
        className={`float-sheet flex flex-col outline-none ${closing ? 'is-closing' : ''}`}
        style={{ height: 'min(78dvh, calc(100dvh - 160px))', transform: drag ? `translateY(${drag}px)` : undefined, transition: drag ? 'none' : undefined }}>
        <div className="relative mb-1 flex h-7 shrink-0 touch-none items-center justify-center" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} data-testid="sheet-handle">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={close} className="absolute -left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
          <button type="button" onClick={close} aria-label="Done" data-testid="sheet-done" className={`${round} absolute -right-2 top-1/2 h-10 w-10 -translate-y-1/2 bg-brand text-brand-fg`}><CheckIcon width="20" height="20" /></button>
        </div>
        <div className="mb-3 flex shrink-0 items-center gap-2.5">
          <span className={`${round} h-9 w-9 bg-white/10 text-brand`}><Icon width="19" height="19" /></span>
          <h2 className="m-0 font-display text-lg font-semibold text-white">{title}</h2>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">{children}</div>
      </div>
    </>,
    document.body,
  )
}

const CHOICE_ICON = { rsvp: HandIcon, link: LinkIcon, tiers: TicketIcon, sell: CardIcon }
const CHOICE_TEXT = { rsvp: 'RSVP', link: 'Link', tiers: 'Tiers', sell: 'Sell' }
// Three small pills, in line with the rest of the review. `off` pills are greyed and do nothing (Sell for non-admins).
export function Choice({ value, onChange, opts, off = [] }) {
  return (
    <div className="grid gap-1.5 rounded-full bg-white/[0.05] p-1 ring-1 ring-white/10" style={{ gridTemplateColumns: `repeat(${opts.length}, minmax(0, 1fr))` }}
      role="radiogroup" aria-label="How to book" data-testid="tix-choice">
      {opts.map(o => {
        const I = CHOICE_ICON[o]
        const on = value === o
        const dis = off.includes(o)
        return (
          <button key={o} type="button" role="radio" aria-checked={on} aria-disabled={dis || undefined} onClick={() => !dis && onChange(o)} data-testid={`choice-${o}`}
            className={`flex h-11 items-center justify-center gap-1.5 rounded-full text-[15px] font-semibold ${on ? 'bg-brand text-brand-fg' : 'text-white/80'} ${dis ? 'opacity-40' : ''}`}>
            <I width="17" height="17" />{CHOICE_TEXT[o]}
          </button>
        )
      })}
    </div>
  )
}
