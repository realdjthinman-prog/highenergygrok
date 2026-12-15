// Calendar ranges, weeks and the scope of the list under the calendar (pure; YYYY-MM-DD keys, Sunday-first like the month grid).
import { eventDays } from './eventTime.js'
import { addDaysKey } from './holidays.js'
import { daysInMonth, monthOf } from './calendarMonth.js'
import { eventsByDay, applyFilters } from './calendarData.js'

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n) => String(n).padStart(2, '0')

// Day of week, 0 = Sunday.
export const dow = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
export const weekStart = (day) => addDaysKey(day, -dow(day))
export const weekOf = (day) => { const s = weekStart(day); return Array.from({ length: 7 }, (_, i) => addDaysKey(s, i)) }
// Same weekday in the week n weeks away (the week strip keeps its selected column when you swipe).
export const shiftWeek = (day, n) => addDaysKey(day, 7 * n)
export const lastOfMonth = (ym) => `${ym}-${pad(daysInMonth(ym))}`

const md = (k) => { const [, m, d] = k.split('-').map(Number); return `${MON[m - 1]} ${d}` }
// "Mar 22 – 28", "Mar 29 – Apr 4", "Mar 5" (one day or no end)
export function shortRange(a, b) {
  if (!b || a === b) return md(a)
  return a.slice(0, 7) === b.slice(0, 7) ? `${md(a)} – ${Number(b.slice(8))}` : `${md(a)} – ${md(b)}`
}

// The quick chips. end: null = open ended (upcoming). This week = Sunday to Saturday, like the grid.
export function presets(today) {
  const w = weekOf(today), ym = monthOf(today)
  return { upcoming: { start: today, end: null }, week: { start: w[0], end: w[6] }, month: { start: `${ym}-01`, end: lastOfMonth(ym) } }
}
export const sameRange = (a, b) => !!a && !!b && a.start === b.start && (a.end || null) === (b.end || null)
export const inRange = (day, r) => !!r && day >= r.start && (!r.end || day <= r.end)

// Tapping days in the range picker: 1st tap = start, 2nd tap = end (an earlier day swaps them), 3rd tap starts over.
export function pickRangeDay({ range, pickingEnd }, day) {
  if (!pickingEnd || !range) return { range: { start: day, end: day }, pickingEnd: true }
  const s = range.start
  return { range: day < s ? { start: day, end: s } : { start: s, end: day }, pickingEnd: false }
}

// Events with a day inside the range -> [{ day, events }] in date order (a multi-date event is listed on each of its days in range).
export function groupByDay(events, r) {
  const m = new Map()
  for (const ev of events || []) for (const d of eventDays(ev)) {
    if (!inRange(d, r)) continue
    const l = m.get(d) || []
    l.push(ev)
    m.set(d, l)
  }
  return [...m.keys()].sort().map(day => ({ day, events: m.get(day) }))
}
export const countIn = (groups) => groups.reduce((n, g) => n + g.events.length, 0)

// What the list under the calendar shows. null = the plain selected-day panel (Month, no filter, no range).
//   a chosen range  -> every matching event in it (past dates allowed)
//   Week / Day view -> that week / that day
//   Month + filter  -> UPCOMING (today onward), not just the selected day
export function calendarScope({ view, range, filtered, today }) {
  if (range) return { kind: 'range', start: range.start, end: range.end || null }
  if (view === 'week') return { kind: 'week' }
  if (view === 'day') return { kind: 'day' }
  if (filtered) return { kind: 'range', start: today, end: null, auto: true }
  return null
}

// The first day from today on that has an event matching the filters (the grid jumps there when a filter is picked).
export function firstUpcomingDay(events, filters, today) {
  const days = [...eventsByDay(applyFilters(events || [], filters)).keys()].filter(d => d >= today).sort()
  return days[0] || null
}

// Every day / week start between two month keys, for the Day and Week carousels.
export function daysBetweenMonths(firstYm, lastYm) {
  const out = []
  const end = lastOfMonth(lastYm)
  for (let d = `${firstYm}-01`, n = 0; d <= end && n < 20000; d = addDaysKey(d, 1), n++) out.push(d)
  return out
}
export function weekStartsBetweenMonths(firstYm, lastYm) {
  const out = []
  const end = lastOfMonth(lastYm)
  for (let d = weekStart(`${firstYm}-01`), n = 0; d <= end && n < 3000; d = addDaysKey(d, 7), n++) out.push(d)
  return out
}
