import { CheckIcon, TicketIcon } from './Icons'

// The one place the main action of a form lives, on Create and on Edit: a round gold check at the bottom right, floating over the page.
// `back` (optional) is a round glass icon button at the bottom left (Create's step back). `aboveTabbar` lifts it above the phone tab bar (Create is a page, Edit is a sheet). Icon-first: the words are the aria-label.
// `blocked`: the check is locked (dimmed, with a small red ticket badge); tapping it still calls onClick, which should show the user what is missing.
export default function FloatingActions({ label, onClick, type = 'button', busy = false, disabled = false, testid, back, aboveTabbar = false, blocked = false }) {
  return (
    <div className={`pointer-events-none fixed inset-x-0 z-[60] mx-auto flex max-w-md items-center px-4 ${aboveTabbar ? 'bottom-[var(--tabbar)] pb-4' : 'bottom-0 pb-[calc(1rem+env(safe-area-inset-bottom))]'} ${back ? 'justify-between' : 'justify-end'}`}>
      {back && (
        <button type="button" onClick={back.onClick} aria-label={back.label} data-testid={back.testid}
          className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#1c1c20]/90 text-white shadow-[0_10px_30px_rgb(0_0_0/0.55)] ring-1 ring-white/20 backdrop-blur-xl">
          <back.icon width="24" height="24" />
        </button>
      )}
      {blocked ? (
        <button type="button" onClick={onClick} aria-disabled="true" aria-label={label} title={label} data-testid={testid}
          className="pointer-events-auto relative flex h-16 w-16 items-center justify-center rounded-full bg-white/[0.14] text-white/45 shadow-[0_10px_30px_rgb(0_0_0/0.55)] ring-1 ring-white/20">
          <CheckIcon width="30" height="30" />
          <span className="absolute -right-0.5 -top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-red-400 text-black ring-2 ring-[#0a0a0a]"><TicketIcon width="14" height="14" /></span>
        </button>
      ) : <button type={type} onClick={onClick} disabled={disabled || busy} aria-label={label} title={label} data-testid={testid}
        className="pointer-events-auto flex h-16 w-16 animate-sheet-in items-center justify-center rounded-full bg-brand text-brand-fg shadow-[0_10px_30px_rgb(0_0_0/0.55),0_0_0_1px_rgb(255_255_255/0.25)_inset] disabled:opacity-70">
        {busy ? <span className="inline-block h-6 w-6 animate-spin rounded-full border-[3px] border-black/20 border-t-black" aria-label="Working" /> : <CheckIcon width="30" height="30" />}
      </button>}
    </div>
  )
}
