import { CloseIcon } from './Icons'

// Gold-glass bottom sheet for the create flow's reading and error states (cancel while reading, friendly read / publish
// errors). Self-contained on purpose so the UI bot can restyle it in one place: it only takes props and renders.
// Look: the ticket / badge sheet's gold glass (see .badge-sheet in index.css), a grab handle, an ✕ at the top right,
// one gold primary button, and optional small icon buttons for the secondary actions.
export const GOLD_GLASS = {
  color: '#f6ecd0',
  background: 'linear-gradient(180deg, rgb(255 255 255 / 0.12), rgb(18 14 6 / 0.86) 30%, rgb(8 7 5 / 0.95))',
  border: '1px solid rgb(232 186 48 / 0.42)',
  borderBottom: 0,
  boxShadow: '0 -10px 34px rgb(0 0 0 / 0.5), inset 0 1px 0 rgb(255 255 255 / 0.18)',
  backdropFilter: 'blur(20px) saturate(1.45)',
  WebkitBackdropFilter: 'blur(20px) saturate(1.45)',
}

/**
 * icon: element shown above the text (a spinner, a warning glyph…)
 * text: one short line
 * primary: { label, icon?, onClick?, to? , node?}  the single gold button (node lets the caller pass a <Link>)
 * secondary: [{ label, icon, onClick }]  small round icon buttons under it, label is the accessible name
 * choices: [{ label, icon, onClick }]  two side-by-side buttons, each an icon with a short label next to it (the first is
 *          gold). Used by the read-failed / timed-out / offline sheet: "Upload" and "Enter details".
 * onClose: ✕ at the top right (and Escape)
 */
export default function CreateStatusSheet({ icon, text, primary, secondary = [], choices = [], onClose, closeLabel = 'Close', testId, kind }) {
  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label={typeof text === 'string' ? text : undefined}
      data-testid={testId}
      data-kind={kind}
      className="fixed inset-x-0 bottom-[var(--tabbar)] z-40 mx-auto w-full max-w-md animate-sheet-in rounded-t-3xl px-5 pb-5 pt-2.5 text-center"
      style={GOLD_GLASS}
    >
      <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
      {onClose && (
        <button type="button" onClick={onClose} aria-label={closeLabel} data-testid={testId ? `${testId}-close` : undefined}
          className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-[#f6ecd0]/80 hover:text-white">
          <CloseIcon width="18" height="18" />
        </button>
      )}
      {icon && <div className="mx-auto mt-1 flex h-11 w-11 items-center justify-center">{icon}</div>}
      {text && <p className="mx-auto mt-2 max-w-xs text-[15px] leading-snug">{text}</p>}
      {primary && (primary.node || (
        <button type="button" onClick={primary.onClick} disabled={primary.disabled}
          className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[rgb(232_186_48/0.92)] text-[15px] font-semibold text-[#17120a] shadow-[inset_0_1px_0_rgb(255_255_255/0.28)] disabled:opacity-60">
          {primary.icon}{primary.label}
        </button>
      ))}
      {choices.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          {choices.map((c, i) => (
            <button key={c.label} type="button" onClick={c.onClick} data-testid={testId ? `${testId}-choice-${i}` : undefined}
              className={`flex min-h-[48px] items-center justify-center gap-2 rounded-2xl px-3 text-[15px] font-semibold ${
                i === 0
                  ? 'bg-[rgb(232_186_48/0.92)] text-[#17120a] shadow-[inset_0_1px_0_rgb(255_255_255/0.28)]'
                  : 'bg-white/[0.07] text-[#f6ecd0] ring-1 ring-[rgb(232_186_48/0.35)]'
              }`}>
              {c.icon}<span>{c.label}</span>
            </button>
          ))}
        </div>
      )}
      {secondary.length > 0 && (
        <div className="mt-3 flex items-center justify-center gap-4">
          {secondary.map(s => (
            <button key={s.label} type="button" onClick={s.onClick} aria-label={s.label} title={s.label}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.07] text-[#f6ecd0] ring-1 ring-[rgb(232_186_48/0.35)]">
              {s.icon}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
