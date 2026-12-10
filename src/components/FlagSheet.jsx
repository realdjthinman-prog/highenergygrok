import { useEffect } from 'react'
import { CloseIcon } from './Icons'

// Gold-glass bottom sheet for content flags (blocked / posted for review / paused / rules / report). Same look as the create
// flow's status sheet (grab handle, ✕, one gold primary button) but self-contained so it never collides with that branch.
export const GOLD_GLASS = {
  color: '#f6ecd0',
  background: 'linear-gradient(180deg, rgb(255 255 255 / 0.12), rgb(18 14 6 / 0.86) 30%, rgb(8 7 5 / 0.95))',
  border: '1px solid rgb(232 186 48 / 0.42)',
  borderBottom: 0,
  boxShadow: '0 -10px 34px rgb(0 0 0 / 0.5), inset 0 1px 0 rgb(255 255 255 / 0.18)',
  backdropFilter: 'blur(20px) saturate(1.45)',
  WebkitBackdropFilter: 'blur(20px) saturate(1.45)',
}
export const GOLD_BTN = 'flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[rgb(232_186_48/0.92)] text-[15px] font-semibold text-[#17120a] shadow-[inset_0_1px_0_rgb(255_255_255/0.28)] disabled:opacity-50'

const ib = { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
export const FlagIcon = (p) => (<svg {...ib} {...p}><path d="M5 21V4.5" /><path d="M5 4.5c4-2 7 2 11 0 1-.5 2-.6 3-.3v9.6c-1-.3-2-.2-3 .3-4 2-7-2-11 0" /></svg>)
export const ShieldAlertIcon = (p) => (<svg {...ib} {...p}><path d="M12 3 4.5 6v5.5c0 4.5 3.2 8.2 7.5 9.5 4.3-1.3 7.5-5 7.5-9.5V6L12 3Z" /><path d="M12 8v4.5M12 16h.01" strokeWidth="2.2" /></svg>)
export const HourglassIcon = (p) => (<svg {...ib} {...p}><path d="M7 3h10M7 21h10M8 3c0 4 4 5 4 9s-4 5-4 9M16 3c0 4-4 5-4 9s4 5 4 9" /></svg>)
export const PauseCircleIcon = (p) => (<svg {...ib} {...p}><circle cx="12" cy="12" r="8.5" /><path d="M10 9v6M14 9v6" /></svg>)

/**
 * icon, text (one short line), note (small, optional), children (extra content), primary {label, onClick, disabled, icon}
 * onClose: ✕ (and Escape). backdrop: dim the page behind (report sheet over the feed).
 */
export default function FlagSheet({ icon, text, note, children, primary, onClose, testId, kind, backdrop = false }) {
  useEffect(() => {
    if (!onClose) return undefined
    const k = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <>
      {backdrop && <button type="button" aria-label="Close" onClick={onClose} className="fixed inset-0 z-40 bg-black/40" tabIndex={-1} />}
      <div role="dialog" aria-live="polite" aria-label={typeof text === 'string' ? text : undefined} data-testid={testId} data-kind={kind}
        className="fixed inset-x-0 bottom-[var(--tabbar)] z-50 mx-auto w-full max-w-md animate-sheet-in rounded-t-3xl px-5 pb-5 pt-2.5 text-center"
        style={GOLD_GLASS}>
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close" data-testid={testId ? `${testId}-close` : undefined}
            className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-[#f6ecd0]/80 hover:text-white">
            <CloseIcon width="18" height="18" />
          </button>
        )}
        {icon && <div className="mx-auto mt-1 flex h-11 w-11 items-center justify-center text-[rgb(232_186_48)]">{icon}</div>}
        {text && <p className="mx-auto mt-2 max-w-xs text-[15px] font-semibold leading-snug">{text}</p>}
        {note && <p className="mx-auto mt-1 max-w-xs text-[12px] leading-snug text-[#f6ecd0]/65">{note}</p>}
        {children}
        {primary && (
          <button type="button" onClick={primary.onClick} disabled={primary.disabled} className={`mt-4 ${GOLD_BTN}`} data-testid={testId ? `${testId}-primary` : undefined}>
            {primary.icon}{primary.label}
          </button>
        )}
      </div>
    </>
  )
}

// "I agree to the content rules" (link to /terms#content-rules). Used on the access request form and the first upload.
export function RulesCheckbox({ checked, onChange, tone = 'gold' }) {
  return (
    <label className={`mx-auto flex min-h-[44px] max-w-xs cursor-pointer items-center justify-center gap-2.5 text-[13px] ${tone === 'gold' ? 'text-[#f6ecd0]' : 'text-foreground'}`} data-testid="rules-checkbox">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-[rgb(232_186_48)]" />
      <span>I agree to the <a href="/terms#content-rules" target="_blank" rel="noopener noreferrer" className="font-semibold text-[rgb(232_186_48)] underline underline-offset-2" onClick={e => e.stopPropagation()}>content rules</a></span>
    </label>
  )
}
