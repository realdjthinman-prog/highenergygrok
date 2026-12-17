import { CloseIcon } from './Icons'

// Category chips for the feed (phone search drop-down and the desktop grid header). Tap = filter, tap again = clear.
// Renders nothing when there are no options (categories SQL not applied yet, or nothing tagged).
export default function CategoryChips({ options, onToggle, className = '' }) {
  if (!options?.length) return null
  return (
    <div role="group" aria-label="Filter by category" data-testid="category-chips" className={'flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ' + className}>
      {options.map(o => (
        <button key={o.key + ':' + o.slug} type="button" onClick={() => onToggle(o.key, o.slug)} aria-pressed={o.on} data-testid={'fchip-' + o.key + '-' + o.slug}
          className={'inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold transition active:scale-95 ' + (o.on ? 'bg-brand text-brand-fg' : o.key === 'o' ? 'bg-brand/15 text-brand ring-1 ring-brand/40 hover:bg-brand/25' : 'bg-white/10 text-white/85 ring-1 ring-white/15 hover:bg-white/15')}>
          {o.label}
          {o.count > 0 && <span className={'text-[11px] font-medium ' + (o.on ? 'text-brand-fg/70' : 'text-white/45')}>{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

// Phones: the filter stays visible (and clearable) after the search drop-down closes.
export function ActiveFilterPill({ label, onClear }) {
  if (!label) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+56px)] z-40 flex justify-center md:hidden">
      <button type="button" onClick={onClear} data-testid="category-filter-active" aria-label={'Clear filter: ' + label}
        className="pointer-events-auto inline-flex min-h-[36px] max-w-[60vw] items-center gap-1.5 rounded-full bg-brand px-3.5 text-[13px] font-bold text-brand-fg shadow-[0_6px_20px_rgb(0_0_0/0.45)]">
        <span className="truncate">{label}</span><CloseIcon width="14" height="14" className="shrink-0" />
      </button>
    </div>
  )
}
