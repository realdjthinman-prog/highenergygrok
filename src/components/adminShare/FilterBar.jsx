// Multi-select, combinable filters: venues, promoters, DJs, cities (OR within one, AND across), a date range and quick
// weekend chips. Active filters show as removable chips. Options and counts come from social_filter_options.
import { useMemo, useState } from 'react'
import { DIMENSIONS, PRESETS, activeChips, cityLabel, removeChip, toggleId, weekendRange, quickChipActive, normalizeFilter, EMPTY_FILTER } from '../../lib/adminShareFilters'
import { Pill } from './bits'
import { formatDay } from '../../lib/eventTime'

function Chevron({ open }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
}

function OptionList({ dim, options, selected, onToggle }) {
  const [q, setQ] = useState('')
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (options || []).filter(o => !s || String(o.name).toLowerCase().includes(s))
  }, [options, q])
  return (
    <div className="mt-2 rounded-control bg-black/30 p-2 ring-1 ring-white/10" data-testid={`as-options-${dim.facet}`}>
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${dim.label === 'DJs' ? 'DJs' : dim.label.toLowerCase()}`} aria-label={`Search ${dim.label}`}
        className="mb-1.5 h-11 w-full rounded-control bg-raised px-3 text-base text-white placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-brand/60 sm:text-sm" />
      {!options ? <p className="px-2 py-3 text-sm text-gray-400">Loading…</p>
        : !shown.length ? <p className="px-2 py-3 text-sm text-gray-400">{q ? 'No match.' : `No ${dim.label.toLowerCase()} for these filters.`}</p>
        : (
          <ul className="max-h-64 overflow-y-auto overscroll-contain" role="group" aria-label={dim.label}>
            {shown.map(o => {
              const on = selected.includes(o.id)
              return (
                <li key={o.id}>
                  <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-white/5">
                    <input type="checkbox" checked={on} onChange={() => onToggle(o.id)} className="h-5 w-5 shrink-0 accent-[hsl(var(--brand))]" />
                    <span className="min-w-0 flex-1 truncate text-sm">{o.name}</span>
                    <span className="shrink-0 rounded-full bg-white/[0.06] px-2 py-0.5 text-xs tabular-nums text-gray-400">{o.count}</span>
                  </label>
                </li>
              )
            })}
          </ul>
        )}
    </div>
  )
}

export default function FilterBar({ filter, onChange, options, today, nameMap, dateError, mode = 'custom', onPreset }) {
  const [open, setOpen] = useState('')
  const f = normalizeFilter(filter)
  const chips = activeChips(f, nameMap, { today })
  const quick = (which) => {
    const on = quickChipActive(f, today, which)
    onChange(on ? { ...f, date_from: '', date_to: '' } : { ...f, ...weekendRange(today, which) })
  }
  return (
    <div className="space-y-2" data-testid="as-filter-bar">
      <div className="grid grid-cols-4 gap-1 rounded-control bg-white/[0.04] p-1 ring-1 ring-white/10" role="group" aria-label="Quick filters" data-testid="as-presets">
        {PRESETS.map(p => (
          <button key={p.key} type="button" aria-pressed={mode === p.key} onClick={() => onPreset?.(p.key)} data-testid={`as-preset-${p.key}`}
            className={`press touch rounded-[0.7rem] px-1 text-[13px] sm:text-sm ${mode === p.key ? 'bg-brand font-bold text-brand-fg' : 'text-gray-300'}`}>{p.label}</button>
        ))}
      </div>
      {mode !== 'custom' && (
        <p className="px-1 text-xs text-gray-400" data-testid="as-preset-range">
          {f.date_from === f.date_to ? formatDay(f.date_from) : `${formatDay(f.date_from)} – ${formatDay(f.date_to)}`}{mode === 'month' ? ' (the next 30 days)' : ''}. Pick Custom to filter by venue, promoter, DJ, city or your own dates.
        </p>
      )}
      {mode === 'custom' && <>
      <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label="Filters">
        <Pill active={quickChipActive(f, today, 'this')} onClick={() => quick('this')}>This weekend</Pill>
        <Pill active={quickChipActive(f, today, 'next')} onClick={() => quick('next')}>Next weekend</Pill>
        <Pill active={open === 'dates' || ((f.date_from || f.date_to) && !quickChipActive(f, today, 'this') && !quickChipActive(f, today, 'next'))} onClick={() => setOpen(o => (o === 'dates' ? '' : 'dates'))} aria-expanded={open === 'dates'}>Dates <Chevron open={open === 'dates'} /></Pill>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {DIMENSIONS.map(d => {
          const n = f[d.key].length
          return (
            <button key={d.key} type="button" onClick={() => setOpen(o => (o === d.key ? '' : d.key))} aria-expanded={open === d.key}
              className={`press touch min-w-0 gap-1 rounded-control px-1.5 text-sm ${n ? 'bg-brand/15 font-semibold text-brand ring-1 ring-brand/50' : open === d.key ? 'bg-white/10 ring-1 ring-white/20' : 'bg-white/[0.06] ring-1 ring-white/10'}`}>
              <span className="whitespace-nowrap">{d.label}</span>{n > 0 && <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-brand px-1 text-[11px] font-bold tabular-nums text-brand-fg">{n}</span>}<Chevron open={open === d.key} />
            </button>
          )
        })}
      </div>
      {open === 'dates' && (
        <div className="rounded-control bg-black/30 p-3 ring-1 ring-white/10">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-gray-400">From
              <input type="date" value={f.date_from} onChange={e => onChange({ ...f, date_from: e.target.value })} className="mt-1 h-11 w-full rounded-control bg-raised px-2 text-base text-white [color-scheme:dark] sm:text-sm" />
            </label>
            <label className="text-xs text-gray-400">To
              <input type="date" value={f.date_to} min={f.date_from || undefined} onChange={e => onChange({ ...f, date_to: e.target.value })} className="mt-1 h-11 w-full rounded-control bg-raised px-2 text-base text-white [color-scheme:dark] sm:text-sm" />
            </label>
          </div>
          <p className="mt-2 text-xs text-gray-500">Detroit dates, inclusive. With no start date, results start today.</p>
          {dateError && <p className="mt-1 text-xs text-red-300" role="alert">{dateError}</p>}
        </div>
      )}
      {DIMENSIONS.map(d => open === d.key && (
        <OptionList key={d.key} dim={d} options={options?.[d.facet]} selected={f[d.key]} onToggle={(id) => onChange(toggleId(f, d.key, id))} />
      ))}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters" data-testid="as-active-chips">
          {chips.map(c => (
            <button key={`${c.key}:${c.id || ''}`} type="button" onClick={() => onChange(removeChip(f, c))} aria-label={`Remove ${c.group} filter ${c.label}`}
              className="press inline-flex min-h-[36px] max-w-full items-center gap-1.5 rounded-full bg-brand/15 py-1 pl-3 pr-2 text-xs font-medium text-brand ring-1 ring-brand/40">
              <span className="text-brand/60">{c.group === 'Dates' ? '' : `${c.group === 'Cities' ? 'City' : c.group.replace(/s$/, '')}:`}</span><span className="truncate">{c.label}</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          ))}
          <button type="button" onClick={() => onChange({ ...EMPTY_FILTER })} className="min-h-[36px] px-2 text-xs text-gray-400 underline-offset-2 hover:underline">Clear all</button>
        </div>
      )}
      </>}
      {mode !== 'custom' && (
        <div data-testid="as-preset-cities">
          {DIMENSIONS.filter(d => d.key === 'cities').map(d => (
            <div key={d.key}>
              <button type="button" onClick={() => setOpen(o => (o === d.key ? '' : d.key))} aria-expanded={open === d.key}
                className={'press touch gap-1 rounded-control px-3 text-sm ' + (f.cities.length ? 'bg-brand/15 font-semibold text-brand ring-1 ring-brand/50' : open === d.key ? 'bg-white/10 ring-1 ring-white/20' : 'bg-white/[0.06] ring-1 ring-white/10')}>
                <span className="truncate">{d.label}: {f.cities.length ? cityLabel(f, nameMap) : 'All cities'}</span><Chevron open={open === d.key} />
              </button>
              {open === d.key && (
                <OptionList dim={d} options={options?.[d.facet]} selected={f[d.key]} onToggle={(id) => onChange(toggleId(f, d.key, id))} />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
