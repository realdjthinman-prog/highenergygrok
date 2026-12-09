// Small shared pieces of the ticket screens (tix-01..19): chips, the gold / ghost buttons, the round icon button, the stepper, the
// perforation, the flyer band at the top of a ticket. Same gold-glass look as FloatSheet / the reserve sheet.
import { Link } from 'react-router-dom'
import { formatShortDate, formatTimeShort } from '../../lib/eventTime'
import { flyerSrc } from '../../lib/flyer'
import { MinusIcon, PlusIcon } from '../Icons'

export const evWhen = (ev) => [formatShortDate(ev?.event_date)?.replace(',', ''), formatTimeShort(ev?.start_time)].filter(Boolean).join(' · ')
// "Dec 9, 2026 2:14 PM EST" in the event's zone, with the zone label
export function whenPaid(iso, tz = 'America/Detroit') {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(+d)) return ''
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/Detroit', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
      .format(d).replace(/, (\d{4}),/, ', $1')
  } catch { return d.toISOString() }
}

// "10:42 PM EST" in the event's zone
export function timeIn(iso, tz = 'America/Detroit') {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(+d)) return ''
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/Detroit', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(d) } catch { return '' }
}

const TONE = {
  gold: 'bg-brand/15 text-brand ring-brand/35', green: 'bg-emerald-400/15 text-emerald-300 ring-emerald-400/35',
  amber: 'bg-amber-400/15 text-amber-300 ring-amber-400/40', red: 'bg-red-500/15 text-red-300 ring-red-400/40', grey: 'bg-white/10 text-white/70 ring-white/15',
}
export function Chip({ tone = 'gold', icon: Icon, children, testid }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[12px] font-semibold ring-1 ${TONE[tone] || TONE.grey}`} data-testid={testid}>
      {Icon && <Icon width="13" height="13" />}{children}
    </span>
  )
}

export function GoldButton({ icon: Icon, children, className = '', busy = false, ...p }) {
  return (
    <button type="button" {...p} disabled={busy || p.disabled}
      className={`flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-brand text-[17px] font-bold text-brand-fg shadow-[0_6px_24px_rgb(232_186_48/0.25)] transition active:scale-[0.98] disabled:opacity-55 ${className}`}>
      {busy ? <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-black/25 border-t-black" aria-hidden="true" /> : Icon && <Icon width="22" height="22" />}
      {children}
    </button>
  )
}
export function GhostButton({ icon: Icon, children, className = '', tone = 'gold', ...p }) {
  const t = tone === 'red' ? 'text-red-300 ring-red-400/50 bg-red-500/10' : 'text-brand ring-brand/55 bg-brand/[0.06]'
  return (
    <button type="button" {...p} className={`flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl text-[17px] font-bold ring-1 transition active:scale-[0.98] disabled:opacity-50 ${t} ${className}`}>
      {Icon && <Icon width="22" height="22" />}{children}
    </button>
  )
}
// A round glass icon button (top bars). `to` makes it a Link.
export function RoundBtn({ icon: Icon, label, to, onClick, className = '', disabled, testid }) {
  const cls = `flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/90 backdrop-blur disabled:opacity-40 ${className}`
  if (to) return <Link to={to} aria-label={label} className={cls} data-testid={testid}><Icon width="20" height="20" /></Link>
  return <button type="button" onClick={onClick} aria-label={label} disabled={disabled} className={cls} data-testid={testid}><Icon width="20" height="20" /></button>
}
// An icon-first action under a ticket: a circle with a small word under it (Send · Event · Calendar).
export function ActionDot({ icon: Icon, label, onClick, active = false, disabled = false, testid }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} data-testid={testid} className="flex w-16 flex-col items-center gap-1 disabled:opacity-35">
      <span className={`flex h-11 w-11 items-center justify-center rounded-full ${active ? 'bg-brand text-brand-fg' : 'bg-white/10 text-white/85'}`}><Icon width="21" height="21" /></span>
      <span className={`text-[11px] ${active ? 'font-semibold text-brand' : 'text-white/55'}`}>{label}</span>
    </button>
  )
}
export function Stepper({ value, onChange, min = 0, max = 10, label }) {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={`Fewer ${label || ''}`.trim()}
        className={`flex h-9 w-9 items-center justify-center rounded-full ${value > min ? 'bg-white/[0.12] text-white' : 'bg-white/5 text-white/30'}`}><MinusIcon width="18" height="18" /></button>
      <span className={`w-7 text-center font-display text-[20px] font-bold tabular-nums ${value > 0 ? 'text-white' : 'text-white/35'}`} aria-live="polite">{value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={`More ${label || ''}`.trim()}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-brand text-brand-fg disabled:opacity-40"><PlusIcon width="18" height="18" /></button>
    </div>
  )
}
// The ticket's dashed tear line with two notches.
export function Perforation() {
  return (
    <div className="relative my-1 border-t border-dashed border-white/20" aria-hidden="true">
      <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full bg-ink" /><span className="absolute -right-3 -top-3 h-6 w-6 rounded-full bg-ink" />
    </div>
  )
}
// The flyer band at the top of a ticket card, with the title over it.
export function FlyerBand({ ev, dim = false }) {
  return (
    <div className={`relative h-[84px] overflow-hidden`}>
      {ev?.flyer_url && <img src={flyerSrc(ev.flyer_url, { w: 480 })} alt="" className={`absolute inset-0 h-full w-full object-cover object-[50%_20%] ${dim ? 'opacity-80 grayscale' : ''}`} />}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, rgb(0 0 0 / .1), rgb(0 0 0 / .78))' }} />
      <div className="absolute inset-x-3.5 bottom-2">
        <p className="truncate font-display text-[17px] font-semibold uppercase leading-tight tracking-wide">{ev?.title || ''}</p>
        <p className="truncate text-[12px] text-white/70">{[evWhen(ev), ev?.venue].filter(Boolean).join(' · ')}</p>
      </div>
    </div>
  )
}
export const Spinner = ({ className = 'h-5 w-5' }) => <span className={`inline-block animate-spin rounded-full border-2 border-white/20 border-t-brand ${className}`} role="status" aria-label="Loading" />
export function Empty({ title, children }) {
  return (
    <div className="mx-auto max-w-sm py-14 text-center">
      <p className="font-display text-xl font-semibold">{title}</p>
      {children && <div className="mt-2 text-sm text-white/55">{children}</div>}
    </div>
  )
}
