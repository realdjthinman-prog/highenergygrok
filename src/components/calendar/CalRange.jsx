// Calendar redesign pieces: view toolbar, week strip, range chips + bar, grouped day list, empty state. See pages/EventCalendar.jsx.
import { useMemo } from 'react'
import { MonthViewIcon, WeekViewIcon, DayViewIcon, RangeIcon, TodayIcon, EmptyRangeIcon } from './CalViewIcons'
import { CloseIcon, CheckIcon } from '../Icons'
import CalEventRow from './CalEventRow'
import { longDay, relDay, DOW_LONG } from '../../lib/calendarLabels'
import { entertainersOf } from '../../lib/entertainers'
import { shortRange, dow, sameRange } from '../../lib/calendarRange'
import { calendarFeatured } from '../../lib/featured'

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const VIEWS = [['month', 'Month', MonthViewIcon], ['week', 'Week', WeekViewIcon], ['day', 'Day', DayViewIcon]]
const round = (on) => `flex h-11 w-11 items-center justify-center rounded-full border ${on ? 'border-primary/50 bg-primary/20 text-primary' : 'border-white/15 bg-white/5 text-white/85'}`

// One row under the filter chips: [Month | Week | Day] icon segmented control, then Today and Range. All 44px targets.
export function CalToolbar({ view, onView, picking, onRange, onToday }) {
  return (
    <div className="flex items-center justify-between" data-testid="cal-toolbar">
      <div className="flex items-center gap-0.5 rounded-full border border-white/15 bg-white/5 p-0.5" role="group" aria-label="Calendar view">
        {VIEWS.map(([k, name, Icon]) => {
          const on = !picking && view === k
          return (
            <button key={k} type="button" onClick={() => onView(k)} aria-pressed={on} aria-label={name} data-testid={`view-${k}`}
              className={`flex h-11 w-[52px] items-center justify-center rounded-full ${on ? 'bg-primary/25 text-primary ring-1 ring-primary/50' : 'text-white/80'}`}><Icon /></button>
          )
        })}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onToday} aria-label="Jump to today" className={round(false)} data-testid="cal-today"><TodayIcon /></button>
        <button type="button" onClick={onRange} aria-pressed={picking} aria-label="Pick a date range" className={round(picking)} data-testid="cal-range"><RangeIcon /></button>
      </div>
    </div>
  )
}

// Seven day discs, same look as a month row (Week and Day views). days: 7 keys, Sunday first.
export function WeekStrip({ days, today, selected, onSelect, dayMark }) {
  return (
    <div className="select-none" data-testid="week-strip">
      <div className="grid grid-cols-7 pb-1" aria-hidden="true">{DOW.map((d, i) => <span key={i} className="text-center text-[11px] font-semibold text-muted-foreground">{d}</span>)}</div>
      <div className="grid h-11 grid-cols-7" role="row">
        {days.map(day => {
          const mark = dayMark(day), isSel = day === selected, isToday = day === today
          return (
            <span key={day} role="gridcell" className="flex items-center justify-center">
              <button type="button" onClick={() => onSelect(day)} aria-pressed={isSel} data-day={day}
                aria-label={`${DOW_LONG[dow(day)]}, ${day}${isToday ? ', today' : ''}${mark?.dots ? ', ' + mark.label : ''}`}
                className={`no-press relative flex h-11 w-11 flex-col items-center justify-center rounded-full text-[15px] tabular-nums transition-colors ${isSel ? 'bg-primary font-bold text-primary-foreground shadow-[0_4px_14px_hsl(var(--brand)/0.35)]' : isToday ? 'font-bold text-primary' : 'text-foreground/90'}`}>
                <span className="leading-none">{Number(day.slice(8))}</span>
                {mark?.dots ? <span className="absolute bottom-[5px] flex gap-[3px]" aria-hidden="true">{Array.from({ length: Math.min(3, mark.dots) }, (_, i) => <i key={i} className={`block h-[5px] w-[5px] rounded-full ${isSel ? 'bg-primary-foreground/80' : 'bg-primary/75'}`} />)}</span> : null}
              </button>
            </span>
          )
        })}
      </div>
    </div>
  )
}

// Quick ranges for the picker.
export function RangeChips({ presets, range, onPick }) {
  const items = [['upcoming', 'Upcoming'], ['week', 'This week'], ['month', 'This month']]
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 scrollbar-hide" role="group" aria-label="Quick ranges" data-testid="range-chips">
      {items.map(([k, l]) => {
        const on = sameRange(presets[k], range)
        return (
          <button key={k} type="button" onClick={() => onPick(presets[k])} aria-pressed={on} data-testid={`chip-${k}`}
            className={`flex min-h-[44px] shrink-0 items-center rounded-full border px-4 text-[13px] font-semibold ${on ? 'border-primary/50 bg-primary/20 text-primary' : 'border-white/15 bg-white/5 text-white/85'}`}>{l}</button>
        )
      })}
    </div>
  )
}

// The chosen span and its count. Tap it to change the range; tick = done, x = clear.
export function RangeBar({ range, count, hint, onDone, onClear, onEdit }) {
  const upcoming = !range.end
  return (
    <div className="flex min-h-[48px] items-center gap-1 rounded-2xl border border-primary/30 bg-primary/10 pl-3 pr-1" data-testid="range-bar">
      <button type="button" onClick={onEdit} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left" aria-label={`Range: ${hint || (upcoming ? 'Upcoming' : shortRange(range.start, range.end))}. Change range`}>
        <RangeIcon width="20" height="20" className="shrink-0 text-primary" />
        <span className="truncate text-[14px] font-semibold text-primary" data-testid="range-label">{hint || (upcoming ? 'Upcoming' : shortRange(range.start, range.end))}</span>
        {!hint && count > 0 && <span className="shrink-0 text-[13px] tabular-nums text-white/75" data-testid="range-count">· {count} event{count === 1 ? '' : 's'}</span>}
      </button>
      {onClear && <button type="button" onClick={onClear} aria-label="Clear range" data-testid="range-clear" className="flex h-11 w-11 items-center justify-center text-white/75"><CloseIcon width="18" height="18" /></button>}
      {onDone && <button type="button" onClick={onDone} aria-label="Done" className="flex h-11 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground" data-testid="range-done"><CheckIcon width="20" height="20" /></button>}
    </div>
  )
}

const lineupOf = (ev) => entertainersOf(ev).slice(0, 4).map(e => e.name).join(' · ')

// Events grouped by date. A day with nothing is one thin line (Week view). roomy = bigger flyers + the lineup (Day view).
export function DayGroups({ groups, today, saved, onToggleSave, featuredIds, seed = 0, roomy = false, heading = true }) {
  const featuredByDay = useMemo(() => {
    const m = new Map()
    for (const g of groups) m.set(g.day, calendarFeatured(g.events, featuredIds, { seed }))
    return m
  }, [groups, featuredIds, seed])
  return (
    <div className="space-y-4" data-testid="agenda">
      {groups.map(({ day, events }) => {
        const rel = relDay(day, today)
        if (!events.length) return (
          <section key={day} aria-label={`${longDay(day)}, no events`} data-day-group={day} className="scroll-mt-[72px] flex items-center justify-between border-b border-white/5 px-1 py-2 text-[13px] text-muted-foreground">
            <span>{longDay(day)}{rel ? <span className="ml-2 text-primary/80">{rel}</span> : null}</span><span aria-hidden="true">–</span>
          </section>
        )
        const feat = featuredByDay.get(day)
        return (
          <section key={day} aria-label={longDay(day)} data-day-group={day} className="scroll-mt-[72px]">
            {heading && (
              <h3 className="mb-2 flex items-baseline gap-2 px-1 font-display text-[15px] font-bold">
                <span>{longDay(day)}</span>{rel && <span className="text-[12px] font-semibold text-primary">{rel}</span>}
                {events.length > 1 && <span className="ml-auto text-[12px] font-semibold tabular-nums text-muted-foreground" aria-label={`${events.length} events`}>{events.length}</span>}
              </h3>
            )}
            <ul className="space-y-2">
              {events.map(ev => <CalEventRow key={ev.id} ev={ev} day={day} saved={saved.has(ev.id)} onToggleSave={onToggleSave} featured={feat.has(ev.id)} roomy={roomy} lineup={roomy ? lineupOf(ev) : ''} />)}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

// Nothing matches: one icon, one line, icon-first actions.
export function EmptyRange({ what, onUpcoming, onClearFilter }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-surface/60 px-4 py-8 text-center" data-testid="range-empty">
      <EmptyRangeIcon className="text-white/55" />
      <p className="text-[15px] font-semibold text-white/90">{what}</p>
      {(onUpcoming || onClearFilter) && (
        <div className="flex flex-wrap justify-center gap-2">
          {onUpcoming && <button type="button" onClick={onUpcoming} data-testid="empty-upcoming" className="flex min-h-[44px] items-center gap-2 rounded-full border border-primary/50 bg-primary/20 px-4 text-[13px] font-semibold text-primary"><RangeIcon width="18" height="18" /> Upcoming</button>}
          {onClearFilter && <button type="button" onClick={onClearFilter} data-testid="empty-clear" className="flex min-h-[44px] items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 text-[13px] font-semibold text-white/85"><CloseIcon width="16" height="16" /> Clear filter</button>}
        </div>
      )}
    </div>
  )
}
