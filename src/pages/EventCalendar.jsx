import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFocusTrap } from '../lib/focusTrap'
import { loadCalendarEvents } from '../lib/events'
import { todayKey } from '../lib/eventTime'
import { dayHeadingLabel } from '../lib/timelineTabs'
import { holidaysBetween, holidaysOn, addDaysKey } from '../lib/holidays'
import { monthOf, monthsBetween, shiftMonth, monthLabel } from '../lib/calendarMonth'
import { eventsByDay, filterOptions, applyFilters, FILTER_KINDS } from '../lib/calendarData'
import { useSaved } from '../lib/savedStore'
import { useAuth } from '../lib/auth'
import MonthCarousel from '../components/calendar/MonthCarousel'
import MonthGrid from '../components/calendar/MonthGrid'
import CalEventRow from '../components/calendar/CalEventRow'
import { useSaveToggle } from '../components/calendar/useSaveToggle'
import { CloseIcon, SearchIcon } from '../components/Icons'
import { loadFeatured } from '../lib/featuredApi'
import { calendarFeatured } from '../lib/featured'

const LONG = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })
// Today / Tomorrow / Yesterday only (the feed's words); other days already read as a date.
export const relDay = (day, today) => { const r = dayHeadingLabel(day, today); return ['Today', 'Tomorrow', 'Yesterday'].includes(r) ? r : '' }
export const longDay = (k) => { const [y, m, d] = k.split('-').map(Number); return LONG.format(new Date(Date.UTC(y, m - 1, d))) }

// Holidays for a set of months, as a fast day lookup.
export function useHolidayDays(months) {
  return useMemo(() => {
    if (!months.length) return () => false
    const set = new Set()
    for (const h of holidaysBetween(`${months[0]}-01`, `${months[months.length - 1]}-31`)) {
      for (let d = h.start, n = 0; d <= h.end && n < 40; d = addDaysKey(d, 1), n++) set.add(d)
    }
    return (day) => set.has(day)
  }, [months])
}

function FilterSheet({ kind, label, options, value, onPick, onClose }) {
  const [q, setQ] = useState('')
  const input = useRef(null)
  const panel = useRef(null)
  useFocusTrap(panel)
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const list = q ? options.filter(o => o.name.toLowerCase().includes(q.toLowerCase())) : options
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 md:items-center md:p-6" onClick={onClose} role="dialog" aria-modal="true" aria-label={`Filter by ${label}`}>
      <div ref={panel} tabIndex={-1} className="cal-sheet w-full max-w-md animate-sheet-in outline-none pb-[calc(env(safe-area-inset-bottom)+0.75rem)]" onClick={(e) => e.stopPropagation()} data-testid={`filter-sheet-${kind}`}>
        <div className="mx-auto mb-2 mt-2 h-1 w-10 rounded-full bg-white/20" />
        <div className="flex items-center gap-2 px-3">
          <label className="flex min-h-[44px] flex-1 items-center gap-2 rounded-control bg-white/5 px-3 ring-1 ring-white/10">
            <SearchIcon width="18" height="18" className="text-muted-foreground" />
            <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find a ${label.toLowerCase()}`} className="w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" aria-label={`Find a ${label.toLowerCase()}`} />
          </label>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-11 w-11 items-center justify-center text-muted-foreground"><CloseIcon width="18" height="18" /></button>
        </div>
        <ul className="mt-2 max-h-[55dvh] overflow-y-auto overscroll-contain px-2">
          {value && <li><button type="button" onClick={() => onPick(null)} className="flex min-h-[44px] w-full items-center rounded-xl px-3 text-left text-[15px] text-primary">Any {label.toLowerCase()}</button></li>}
          {list.map(o => (
            <li key={o.key}>
              <button type="button" onClick={() => onPick(o.key)} aria-pressed={value === o.key}
                className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-[15px] ${value === o.key ? 'bg-primary/15 text-primary' : 'text-white/90'}`}>
                <span className="truncate">{o.name}</span>
                <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{o.count}</span>
              </button>
            </li>
          ))}
          {!list.length && <li className="px-3 py-4 text-sm text-muted-foreground">No matches</li>}
        </ul>
      </div>
    </div>
  )
}

// /calendar : every event in the app on a month grid (public, works signed out). Holidays / seasons are soft gold
// bands; tap a day for its flyers; tap a flyer to open it in the swipe feed.
export default function EventCalendar() {
  const today = useMemo(() => todayKey('America/Detroit'), [])
  const { user } = useAuth()
  const { ids: savedIds } = useSaved()
  const toggleSave = useSaveToggle(!!user, '/calendar')
  const [all, setAll] = useState(null)
  const [error, setError] = useState('')
  const [filters, setFilters] = useState({})
  const [sheet, setSheet] = useState(null)
  const [selected, setSelected] = useState(today)
  // Featured events: a small pill + gold border on at most 3 rows a day (rotating per visit). Nothing else on the calendar changes.
  const [featured, setFeatured] = useState(() => new Set())
  const [seed] = useState(() => Math.random())
  useEffect(() => {
    let live = true
    loadCalendarEvents().then(r => { if (!live) return; setAll(r.events); setError(r.error) })
    loadFeatured().then(f => { if (live) setFeatured(f.ids) })
    return () => { live = false }
  }, [])

  const options = useMemo(() => filterOptions(all || []), [all])
  const events = useMemo(() => applyFilters(all || [], filters), [all, filters])
  const byDay = useMemo(() => eventsByDay(events), [events])
  const months = useMemo(() => {
    const first = all?.length ? monthOf(all[0].event_date) : monthOf(today)
    const last = all?.length ? monthOf(all[all.length - 1].event_date) : monthOf(today)
    const end = shiftMonth(monthOf(today), 12)
    return monthsBetween(first < monthOf(today) ? first : monthOf(today), last > end ? last : end)
  }, [all, today])
  const isHoliday = useHolidayDays(months)
  const thisYear = today.slice(0, 4)
  const label = useCallback((ym) => monthLabel(ym, thisYear), [thisYear])
  const dayMark = useCallback((day) => { const n = byDay.get(day)?.length || 0; return n ? { dots: n, tone: 'event', label: `${n} event${n > 1 ? 's' : ''}` } : null }, [byDay])
  // Swiping to another month selects today (this month) or that month's first event day.
  const onMonth = useCallback((ym) => {
    setSelected(s => {
      if (monthOf(s) === ym) return s
      if (ym === monthOf(today)) return today
      const first = [...byDay.keys()].filter(d => monthOf(d) === ym).sort()[0]
      return first || `${ym}-01`
    })
  }, [byDay, today])

  const dayEvents = byDay.get(selected) || []
  const dayFeatured = useMemo(() => calendarFeatured(dayEvents, featured, { seed }), [dayEvents, featured, seed])
  const dayHolidays = holidaysOn(selected)
  const rel = relDay(selected, today)
  const active = FILTER_KINDS.filter(k => filters[k.kind])

  return (
    <div className="mx-auto max-w-xl space-y-3" data-testid="event-calendar">
      <h1 className="sr-only">Event calendar</h1>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 scrollbar-hide" role="group" aria-label="Filters">
        {FILTER_KINDS.map(({ kind, label: l }) => {
          const on = filters[kind]
          const name = on ? options[kind]?.find(o => o.key === on)?.name : ''
          return (
            <span key={kind} className={`flex min-h-[40px] shrink-0 items-center rounded-full border text-[13px] font-semibold ${on ? 'border-primary/50 bg-primary/20 text-primary' : 'border-white/15 bg-white/5 text-white/85'}`}>
              <button type="button" onClick={() => setSheet(kind)} className="flex min-h-[44px] items-center gap-1 pl-3.5 pr-3" aria-haspopup="dialog" data-testid={`filter-${kind}`}>
                <span className="max-w-[10rem] truncate">{name || l}</span>
                {!on && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>}
              </button>
              {on && <button type="button" onClick={() => setFilters(f => ({ ...f, [kind]: null }))} aria-label={`Clear ${l} filter`} className="-ml-2 flex h-11 w-9 items-center justify-center"><CloseIcon width="14" height="14" /></button>}
            </span>
          )
        })}
        {active.length > 1 && <button type="button" onClick={() => setFilters({})} className="min-h-[44px] shrink-0 px-2 text-[13px] text-muted-foreground">Clear all</button>}
      </div>

      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      {all === null ? <div className="skeleton h-[350px]" aria-label="Loading" /> : (
        <MonthCarousel months={months} initial={monthOf(today)} onChange={onMonth} label={label}
          renderMonth={(ym) => <MonthGrid ym={ym} today={today} selected={selected} onSelect={setSelected} isHoliday={isHoliday} dayMark={dayMark} labelFor={label} />} />
      )}
      <div className="flex items-center justify-center gap-4 text-[11px] text-muted-foreground" aria-hidden="true">
        <span className="flex items-center gap-1.5"><i className="block h-[5px] w-[5px] rounded-full bg-primary/75" /> Events</span>
        <span className="flex items-center gap-1.5"><i className="block h-2.5 w-5 rounded-full bg-primary/15 ring-1 ring-primary/20" /> Holidays &amp; seasons</span>
      </div>

      <section aria-live="polite" aria-label={longDay(selected)} data-testid="day-panel">
        <div className="mb-2 mt-1 px-1">
          <h2 className="font-display text-[17px] font-bold">{longDay(selected)}{rel ? <span className="ml-2 text-[13px] font-semibold text-primary">{rel}</span> : null}</h2>
          {dayHolidays.length > 0 && <p className="text-[13px] text-primary/80" data-testid="day-holidays">{dayHolidays.map(h => h.name).join(' · ')}</p>}
        </div>
        {dayEvents.length ? (
          <ul className="space-y-2">
            {dayEvents.map(ev => <CalEventRow key={ev.id} ev={ev} day={selected} saved={savedIds.has(ev.id)} onToggleSave={toggleSave} featured={dayFeatured.has(ev.id)} />)}
          </ul>
        ) : all !== null && <p className="px-1 py-3 text-sm text-muted-foreground">{active.length ? 'No matching events this day.' : 'No events this day.'}</p>}
      </section>

      {sheet && <FilterSheet kind={sheet} label={FILTER_KINDS.find(k => k.kind === sheet).label} options={options[sheet] || []} value={filters[sheet] || null}
        onPick={(key) => { setFilters(f => ({ ...f, [sheet]: key })); setSheet(null) }} onClose={() => setSheet(null)} />}
    </div>
  )
}
