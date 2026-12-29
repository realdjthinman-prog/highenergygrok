import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSelectedCity } from '../lib/useSelectedCity'
import { useMedia } from '../lib/useMedia'
import { availableCities, cityResolver, matchesCity } from '../lib/categoryLanding'
import CityPicker from '../components/CityPicker'
import { useNavigate } from 'react-router-dom'
import { useFocusTrap } from '../lib/focusTrap'
import { loadCalendarEvents } from '../lib/events'
import { todayKey } from '../lib/eventTime'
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
import { relDay, longDay } from '../lib/calendarLabels'
import { weekOf, weekStart, shortRange, presets as makePresets, groupByDay, countIn, pickRangeDay, calendarScope, firstUpcomingDay, daysBetweenMonths, weekStartsBetweenMonths, dow } from '../lib/calendarRange'
import PeriodCarousel from '../components/calendar/PeriodCarousel'
import { CalToolbar, WeekStrip, RangeChips, RangeBar, DayGroups, EmptyRange } from '../components/calendar/CalRange'

export { relDay, longDay }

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

// /calendar : every event in the app (public, works signed out). Month / Week / Day views, a start-to-end range picker, and filters (venue / DJ /
// promoter) that list ALL their matching events from today on, grouped by date. Holidays / seasons are soft gold bands; tap a flyer to open it
// in the swipe feed.
const smooth = () => (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')

export default function EventCalendar() {
  const today = useMemo(() => todayKey('America/Detroit'), [])
  const { user } = useAuth()
  const { ids: savedIds } = useSaved()
  const toggleSave = useSaveToggle(!!user, '/calendar')
  const [all, setAll] = useState(null)
  const [city] = useSelectedCity()
  const wide = useMedia('(min-width: 768px)')
  const [citySlot, setCitySlot] = useState(null)
  useLayoutEffect(() => {
    setCitySlot(wide ? null : document.getElementById('calendar-city-phone'))
  }, [wide])
  const [error, setError] = useState('')
  const [filters, setFilters] = useState({})
  const [sheet, setSheet] = useState(null)
  const [selected, setSelected] = useState(today)
  const [view, setView] = useState('month')            // 'month' | 'week' | 'day'
  const [range, setRange] = useState(null)             // { start, end|null } while a range is chosen (end null = upcoming)
  const [picking, setPicking] = useState(false)        // the range picker is open (Month grid in range mode + quick chips)
  const [pickingEnd, setPickingEnd] = useState(false)  // the start day is tapped, waiting for the end day
  // Featured events: a small pill + gold border on at most 3 rows a day (rotating per visit). Nothing else on the calendar changes.
  const [featured, setFeatured] = useState(() => new Set())
  const [seed] = useState(() => Math.random())
  useEffect(() => {
    let live = true
    loadCalendarEvents().then(r => { if (!live) return; setAll(r.events); setError(r.error) })
    loadFeatured().then(f => { if (live) setFeatured(f.ids) })
    return () => { live = false }
  }, [])

  const cities = useMemo(() => {
    const list = availableCities(all || [])
    // Keep a selected city visible in the picker if it only has past events on the calendar.
    if (city !== 'all' && !list.some(c => c.city.toLowerCase() === city.toLowerCase())) return [...list, { city, state: '', count: 0 }]
    return list
  }, [all, city])
  const cityEvents = useMemo(() => {
    const list = all || []
    const resolve = cityResolver(list)
    return city === 'all' ? list : list.filter(ev => matchesCity(ev, city, resolve))
  }, [all, city])
  const options = useMemo(() => filterOptions(cityEvents), [cityEvents])
  const events = useMemo(() => applyFilters(cityEvents, filters), [cityEvents, filters])
  const byDay = useMemo(() => eventsByDay(events), [events])
  const months = useMemo(() => {
    const first = all?.length ? monthOf(all[0].event_date) : monthOf(today)
    const last = all?.length ? monthOf(all[all.length - 1].event_date) : monthOf(today)
    const end = shiftMonth(monthOf(today), 12)
    return monthsBetween(first < monthOf(today) ? first : monthOf(today), last > end ? last : end)
  }, [all, today])
  // Week / Day panes cover the same span as the months (built only when that view is open).
  const weekItems = useMemo(() => (view === 'week' ? weekStartsBetweenMonths(months[0], months[months.length - 1]) : []), [view, months])
  const dayItems = useMemo(() => (view === 'day' ? daysBetweenMonths(months[0], months[months.length - 1]) : []), [view, months])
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
  // Swiping to another week keeps the weekday (or lands on today when it is in that week).
  const onWeek = useCallback((ws) => setSelected(s => (weekStart(s) === ws ? s : ws === weekStart(today) ? today : addDaysKey(ws, dow(s)))), [today])

  const active = FILTER_KINDS.filter(k => filters[k.kind])
  const filterName = active.map(k => options[k.kind]?.find(o => o.key === filters[k.kind])?.name).filter(Boolean).join(' · ')
  const presets = useMemo(() => makePresets(today), [today])
  const dayEvents = byDay.get(selected) || []
  const dayFeatured = useMemo(() => calendarFeatured(dayEvents, featured, { seed }), [dayEvents, featured, seed])
  const dayHolidays = holidaysOn(selected)
  const rel = relDay(selected, today)
  const week = useMemo(() => weekOf(selected), [selected])

  const scope = calendarScope({ view, range, filtered: active.length > 0, today })
  const groups = useMemo(() => {
    if (!scope) return []
    if (scope.kind === 'range') return groupByDay(events, scope)
    if (scope.kind === 'week') return week.map(day => ({ day, events: byDay.get(day) || [] }))
    return [{ day: selected, events: byDay.get(selected) || [] }]
  }, [scope?.kind, scope?.start, scope?.end, events, byDay, selected, week]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = countIn(groups)

  // A day tap with the grouped list showing scrolls to that date's group (or the next one that has events).
  const scrollToDay = (day) => {
    if (!scope) return
    const g = groups.find(x => x.day >= day && (scope.kind === 'week' || x.events.length))
    if (!g) return
    setTimeout(() => document.querySelector(`[data-day-group="${g.day}"]`)?.scrollIntoView({ behavior: smooth(), block: 'start' }), 0)
  }
  const onDay = (day) => {
    if (picking) { const n = pickRangeDay({ range, pickingEnd }, day); setRange(n.range); setPickingEnd(n.pickingEnd); return }
    setSelected(day)
    if (scope && scope.kind !== 'day') scrollToDay(day)
  }
  const goView = (k) => { setView(k); setPicking(false); setPickingEnd(false); setRange(null) }
  const toggleRange = () => {
    if (picking) { setPicking(false); setPickingEnd(false); return }
    setView('month'); setPicking(true); setPickingEnd(false)
    setRange(r => r || presets.upcoming)
  }
  const pickPreset = (r) => { setRange(r); setPickingEnd(false); setSelected(r.start) }
  const clearRange = () => { setRange(null); setPicking(false); setPickingEnd(false) }
  const onPickFilter = (key) => {
    const next = { ...filters, [sheet]: key }
    setFilters(next)
    setSheet(null)
    // The grid jumps to the first upcoming match, so its dots are on screen.
    if (key && view === 'month' && !range) { const d = firstUpcomingDay(cityEvents, next, today); if (d) setSelected(d) }
  }

  // Phone swipe-right back to the category landing (from the left edge or outside the month/week carousels).
  const navigate = useNavigate()
  const [backDragX, setBackDragX] = useState(0)
  const [backSettling, setBackSettling] = useState(false)
  const backGestureRef = useRef(null)
  const onCalTouchStart = useCallback((e) => {
    if (sheet || e.touches.length !== 1) return
    if (typeof window !== 'undefined' && window.innerWidth >= 768) return
    const t = e.touches[0]
    const inCarousel = !!e.target.closest?.('[data-cal-carousel]')
    if (inCarousel && t.clientX > 44) return
    backGestureRef.current = { startX: t.clientX, startY: t.clientY, lastX: t.clientX, startT: performance.now(), lock: null }
  }, [sheet])
  const onCalTouchMove = useCallback((e) => {
    const g = backGestureRef.current
    if (!g || e.touches.length !== 1) return
    const t = e.touches[0]
    const dx = t.clientX - g.startX
    const dy = t.clientY - g.startY
    g.lastX = t.clientX
    if (!g.lock) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
      if (Math.abs(dy) > Math.abs(dx) || dx < 0) { g.lock = 'v'; return }
      g.lock = 'back'
      setBackSettling(false)
    }
    if (g.lock === 'back') setBackDragX(Math.max(0, dx))
  }, [])
  const onCalTouchEnd = useCallback(() => {
    const g = backGestureRef.current
    backGestureRef.current = null
    if (!g || g.lock !== 'back') return
    const dx = g.lastX - g.startX
    const dt = Math.max(1, performance.now() - g.startT)
    const velocity = dx / dt
    const w = typeof window !== 'undefined' ? window.innerWidth : 390
    setBackSettling(true)
    if (dx > Math.min(100, w * 0.25) || velocity > 0.45) {
      setBackDragX(w)
      setTimeout(() => navigate('/'), 190)
    } else {
      setBackDragX(0)
      setTimeout(() => setBackSettling(false), 220)
    }
  }, [navigate])

  const emptyWhen = scope?.kind === 'week' ? 'this week' : scope?.kind === 'day' ? 'this day' : scope?.end ? `on ${shortRange(scope.start, scope.end)}` : 'coming up'
  const emptyText = `${filterName ? filterName + ' has no events' : 'No events'} ${emptyWhen}`

  return (
    <div className="mx-auto max-w-xl space-y-3" data-testid="event-calendar"
      onTouchStart={onCalTouchStart} onTouchMove={onCalTouchMove} onTouchEnd={onCalTouchEnd} onTouchCancel={onCalTouchEnd}
      style={backDragX !== 0 ? { transform: `translate3d(${backDragX}px, 0, 0)`, transition: backSettling ? 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none', willChange: 'transform' } : undefined}>
      <h1 className="sr-only">Event calendar</h1>
      {citySlot && createPortal(<CityPicker cities={cities} portal alwaysShowAll />, citySlot)}
      <div className="md:flex md:items-center md:gap-2">
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 scrollbar-hide md:mx-0 md:px-0 md:flex-1 md:min-w-0" role="group" aria-label="Filters">
        {FILTER_KINDS.map(({ kind, label: l }) => {
          const on = filters[kind]
          const name = on ? options[kind]?.find(o => o.key === on)?.name : ''
          return (
            <span key={kind} className={`chrome relative flex min-h-[40px] shrink-0 items-center rounded-full text-[13px] font-semibold ${on ? 'chrome-on' : 'text-white/85'}`}>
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
      {wide && <div id="calendar-city-desktop" className="hidden shrink-0 md:flex"><CityPicker cities={cities} portal alwaysShowAll /></div>}
      </div>

      <CalToolbar view={view} onView={goView} picking={picking} onRange={toggleRange} onToday={() => setSelected(today)} />
      {picking && <RangeChips presets={presets} range={range} onPick={pickPreset} />}

      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <div data-cal-carousel="">{all === null ? <div className="skeleton h-[350px]" aria-label="Loading" /> : view === 'month' ? (
        <MonthCarousel months={months} initial={monthOf(today)} value={monthOf(selected)} onChange={onMonth} label={label}
          renderMonth={(ym) => <MonthGrid ym={ym} today={today} selected={selected} onSelect={onDay} isHoliday={isHoliday} dayMark={dayMark} labelFor={label} range={range} />} />
      ) : view === 'week' ? (
        <PeriodCarousel items={weekItems} value={weekStart(selected)} onChange={onWeek} noun="week" ariaLabel="Weeks" placeholderHeight={68}
          title={(ws) => shortRange(ws, addDaysKey(ws, 6))}
          renderItem={(ws) => <WeekStrip days={weekOf(ws)} today={today} selected={selected} onSelect={onDay} dayMark={dayMark} />} />
      ) : (
        <PeriodCarousel items={dayItems} value={selected} onChange={setSelected} noun="day" ariaLabel="Days" placeholderHeight={68} title={longDay}
          renderItem={(d) => <WeekStrip days={weekOf(d)} today={today} selected={d} onSelect={onDay} dayMark={dayMark} />} />
      )}</div>
      {view === 'month' && !scope && (
        <div className="flex items-center justify-center gap-4 text-[11px] text-muted-foreground" aria-hidden="true">
          <span className="flex items-center gap-1.5"><i className="block h-[5px] w-[5px] rounded-full bg-primary/75" /> Events</span>
          <span className="flex items-center gap-1.5"><i className="block h-2.5 w-5 rounded-full bg-primary/15 ring-1 ring-primary/20" /> Holidays &amp; seasons</span>
        </div>
      )}

      {scope?.kind === 'range' && (
        <RangeBar range={scope} count={total} hint={picking && pickingEnd ? 'Tap an end day' : ''} onEdit={() => { setView('month'); setPicking(true); setRange(scope.auto ? presets.upcoming : { start: scope.start, end: scope.end }) }}
          onDone={picking ? () => { setPicking(false); setPickingEnd(false) } : undefined} onClear={range ? clearRange : undefined} />
      )}

      {scope ? (
        <section aria-live="polite" aria-label={scope.kind === 'week' ? 'Events this week' : scope.kind === 'day' ? longDay(selected) : 'Events in range'} data-testid="agenda-panel">
          {total ? (
            <DayGroups groups={groups} today={today} saved={savedIds} onToggleSave={toggleSave} featuredIds={featured} seed={seed} roomy={scope.kind === 'day'} heading={scope.kind !== 'day'} />
          ) : all !== null && (
            <EmptyRange what={emptyText} onUpcoming={scope.kind === 'range' && scope.end ? () => setRange(presets.upcoming) : undefined} onClearFilter={active.length ? () => setFilters({}) : undefined} />
          )}
        </section>
      ) : (
        <section aria-live="polite" aria-label={longDay(selected)} data-testid="day-panel">
          <div className="mb-2 mt-1 px-1">
            <h2 className="font-display text-[17px] font-bold">{longDay(selected)}{rel ? <span className="ml-2 text-[13px] font-semibold text-primary">{rel}</span> : null}</h2>
            {dayHolidays.length > 0 && <p className="text-[13px] text-primary/80" data-testid="day-holidays">{dayHolidays.map(h => h.name).join(' · ')}</p>}
          </div>
          {dayEvents.length ? (
            <ul className="space-y-2">
              {dayEvents.map(ev => <CalEventRow key={ev.id} ev={ev} day={selected} saved={savedIds.has(ev.id)} onToggleSave={toggleSave} featured={dayFeatured.has(ev.id)} />)}
            </ul>
          ) : all !== null && <p className="px-1 py-3 text-sm text-muted-foreground">No events this day.</p>}
        </section>
      )}

      {sheet && <FilterSheet kind={sheet} label={FILTER_KINDS.find(k => k.kind === sheet).label} options={options[sheet] || []} value={filters[sheet] || null}
        onPick={onPickFilter} onClose={() => setSheet(null)} />}
    </div>
  )
}
