import { createContext, useContext, useId } from 'react'
import { ChevronDownIcon, ChevronRightIcon, CloseIcon, MinusIcon, PlusIcon } from './Icons'

// Small building blocks of the app-like Edit screen (iOS-settings style). Dark, glass, gold accent: the same tokens as the card.

export const fieldCls = 'min-h-[48px] w-full rounded-2xl bg-white/[0.07] px-4 text-base text-white placeholder:text-white/30 outline-none ring-1 ring-white/10 focus:ring-brand/70'
export const bad = 'ring-2 ring-red-400/80'

// One row of the overview: round icon, a short label, the current value, a chevron (or a trailing control instead of it).
export function Row({ icon: Icon, label, value, onClick, problem = false, muted = false, trailing, testid, badge, check = false, hint }) {
  const body = (
    <>
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-brand ${check ? 'ring-1 ring-amber-400/70' : ''}`}><Icon width="20" height="20" /></span>
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-white/45">{label}{check && <CheckMark />}{badge}</span>
        <span className={`block truncate text-[15px] ${muted ? 'text-white/35' : 'text-white'}`} data-testid={testid ? `${testid}-value` : undefined}>{value}</span>
        {check && hint ? <span className="block truncate text-[11px] text-amber-300/80">{hint}</span> : null}
      </span>
      {trailing || <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/30" />}
      {problem && <span className="absolute right-9 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-red-400" aria-hidden="true" />}
    </>
  )
  const cls = `relative flex min-h-[64px] w-full items-center gap-3 px-3.5 py-2 ${problem ? 'bg-red-400/[0.07]' : ''}`
  return onClick
    ? <button type="button" onClick={onClick} data-testid={testid} aria-label={`${label}: ${value}${check ? ' (check this)' : ''}`} data-check={check ? 'true' : undefined} className={`${cls} active:bg-white/[0.06]`}>{body}</button>
    : <div data-testid={testid} className={cls}>{body}</div>
}

// A rounded group of rows with hairlines between them.
export const Group = ({ children, testid }) => (
  <div className="divide-y divide-white/[0.07] overflow-hidden rounded-[1.4rem] bg-white/[0.045] ring-1 ring-white/10 backdrop-blur-xl" data-testid={testid}>{children}</div>
)

// iOS-style switch. A real checkbox underneath (keyboard, screen readers, tests).
export function Switch({ checked, onChange, disabled = false, label, testid }) {
  return (
    <label className={`relative inline-flex h-8 w-14 shrink-0 items-center ${disabled ? 'opacity-45' : ''}`} aria-label={label}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} data-testid={testid} className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
      <span className="absolute inset-0 rounded-full bg-white/15 transition-colors peer-checked:bg-brand" aria-hidden="true" />
      <span className="absolute left-1 h-6 w-6 rounded-full bg-white shadow transition-transform peer-checked:translate-x-6" aria-hidden="true" />
    </label>
  )
}

// A sheet's title line: the row's icon and label.
// Inside a section (typed straight into the field) the section header already says it, so the sheet's own title line is left out.
export const InlineContext = createContext(false)
export const SheetHead = ({ icon: Icon, children }) => (
  useContext(InlineContext) ? null : <div className="mb-3 flex items-center gap-2.5 px-0.5 text-white">
    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-brand"><Icon width="19" height="19" /></span>
    <h2 className="m-0 font-display text-lg font-semibold">{children}</h2>
  </div>
)

export const ErrorText = ({ children }) => (children ? <p className="mt-1.5 px-1 text-xs text-red-400" role="alert">{children}</p> : null)

// A tappable tile that shows a value and hides a native date / time input over itself, so the phone's own picker opens on tap.
export function PickTile({ icon: Icon, type, value, shown, ariaLabel, onChange, onClear, invalid = false, wide = false, label }) {
  const id = useId()
  return (
    <div className={`relative ${wide ? 'col-span-2' : ''}`}>
      <label htmlFor={id} className={`relative flex min-h-[64px] items-center gap-3 overflow-hidden rounded-2xl bg-white/[0.07] px-4 ring-1 ${invalid ? 'ring-2 ring-red-400/80' : 'ring-white/10'}`}>
        <Icon width="20" height="20" className="shrink-0 text-brand" />
        <span className="min-w-0 flex-1">
          {label && <span className="block text-[10px] font-medium uppercase tracking-wide text-white/45">{label}</span>}
          <span className={`block truncate ${wide ? 'text-lg font-semibold' : 'text-base'} ${value ? 'text-white' : 'text-white/35'}`}>{value ? shown : '—'}</span>
        </span>
        <input id={id} type={type} value={value} aria-label={ariaLabel} onChange={e => onChange(e.target.value)} onClick={e => { try { e.currentTarget.showPicker?.() } catch { /* not allowed here */ } }}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </label>
      {onClear && value ? (
        <button type="button" onClick={onClear} aria-label={`Clear ${label || ariaLabel}`} className="absolute right-2 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white/70"><CloseIcon width="16" height="16" /></button>
      ) : null}
    </div>
  )
}

export function Stepper({ value, onChange, min = 1, ariaLabel, testid, invalid }) {
  const n = value === '' || value == null ? null : Number(value)
  const step = n !== null && n < 10 ? 1 : 5
  const dec = () => { if (n === null) return; onChange(String(Math.max(min, n - step))) }
  const inc = () => onChange(String(n === null ? 50 : n + step))
  const round = 'flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-30'
  return (
    <div className="flex items-center gap-3">
      <button type="button" onClick={dec} disabled={n === null || n <= min} aria-label="Fewer" className={round}><MinusIcon width="20" height="20" /></button>
      <input type="number" inputMode="numeric" min={min} step="1" value={value} onChange={e => onChange(e.target.value)} placeholder="∞" aria-label={ariaLabel} data-testid={testid} aria-invalid={invalid ? 'true' : undefined}
        className={`h-14 min-w-0 flex-1 rounded-2xl bg-white/[0.07] text-center font-display text-2xl font-bold text-white outline-none ring-1 placeholder:text-white/40 focus:ring-brand/70 ${invalid ? 'ring-2 ring-red-400/80' : 'ring-white/10'}`} />
      <button type="button" onClick={inc} aria-label="More" className={round}><PlusIcon width="20" height="20" /></button>
    </div>
  )
}

export const Chip = ({ active, onClick, children, label }) => (
  <button type="button" onClick={onClick} aria-pressed={active} aria-label={label}
    className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-4 text-sm ${active ? 'bg-brand font-semibold text-brand-fg' : 'bg-white/10 text-white/85'}`}>{children}</button>
)

// The subtle "check this" mark: a small amber dot (the flyer reading was unsure about this field).
export const CheckMark = ({ className = '' }) => <span className={`inline-block h-2 w-2 shrink-0 rounded-full bg-amber-400 shadow-[0_0_6px_rgb(251_191_36/0.7)] ${className}`} role="img" aria-label="Check this" data-testid="check-mark" />

// One accordion section of the Edit screen: icon chip, title, a one-line summary while it is closed, a chevron. `marked` = something
// inside is worth a second look (amber dot, so it shows even while closed).
export function Section({ id, icon: Icon, title, summary, summaryIcon: SIcon, open, onToggle, marked = false, problem = false, children }) {
  const uid = useId()
  return (
    <section className={`overflow-hidden rounded-[1.4rem] bg-white/[0.045] ring-1 backdrop-blur-xl ${problem ? 'ring-red-400/60' : 'ring-white/10'}`} data-testid={`section-${id}`} data-open={open ? 'true' : 'false'}>
      <h3 className="m-0">
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={`${uid}-body`} className="flex min-h-[68px] w-full items-center gap-3 px-3.5 py-2 text-left active:bg-white/[0.04]">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${open ? 'bg-brand text-brand-fg' : 'bg-white/10 text-brand'}`}><Icon width="22" height="22" /></span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 font-display text-[17px] font-semibold text-white">{title}{marked && <CheckMark />}</span>
            {!open && <span className="mt-0.5 flex items-center gap-1.5 text-[13px] text-white/55" data-testid={`section-${id}-summary`}>{SIcon && <SIcon width="14" height="14" className="shrink-0 text-brand/80" />}<span className="min-w-0 truncate">{summary}</span></span>}
          </span>
          <ChevronDownIcon width="20" height="20" className={`shrink-0 text-white/40 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {open && <div id={`${uid}-body`} role="region" aria-label={title} className="divide-y divide-white/[0.07] border-t border-white/[0.07]">{children}</div>}
    </section>
  )
}

// "How are tickets sold?": icon-first segments. `suggested` = a soft gold ring (no link was read from the flyer, so these two are suggested).
export function ModeTabs({ value, onChange, options, disabled = false }) {
  return (
    <div className={`grid gap-2 ${options.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`} role="radiogroup" aria-label="How are tickets sold?">
      {options.map(o => {
        const on = value === o.id
        return (
          <button key={o.id} type="button" role="radio" aria-checked={on} aria-label={o.label} disabled={disabled || o.disabled} onClick={() => onChange(o.id)} data-testid={`mode-${o.id}`}
            className={`relative flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl text-xs disabled:opacity-40 ${on ? 'bg-brand font-semibold text-brand-fg' : `bg-white/[0.07] text-white/80 ${o.suggested ? 'ring-1 ring-brand/50' : 'ring-1 ring-white/10'}`}`}>
            <o.icon width="26" height="26" />{o.label}
            {o.busy && <span className="absolute right-2 top-2 inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-black/20 border-t-black" aria-label="Saving" />}
          </button>
        )
      })}
    </div>
  )
}
