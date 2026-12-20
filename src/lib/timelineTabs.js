// Carousel headings: the original highenergy.app puts a strip above the swiper: "Then" | date tabs | "Now".
// Tapping a tab scrolls the carousel to that group's first event; the highlighted tab follows the event on screen.
// Ported from events-page.tsx (dynamicTabs, formatTabDateRange, isBeforeEveningCutoff) onto our day-key helpers,
// so it is Detroit-calendar based and has no UTC off-by-one. "Past" is date-only (an event stays current until
// midnight Detroit), matching the original and eventStatus. Buckets match the original (Last Week, Last Weekend, This Weekend, Next Week, Next Weekend, every past month);
// `maxPastMonths` is an opt-in cap only.
// Labels are broad on purpose (user, 2026-12-19): near buckets keep their names (Tonight, Today, Tomorrow, Saturday / Sunday,
// This Weekend, Next Week, Next Weekend), a holiday date gets its holiday name (Christmas, New Year's Eve ...), and
// everything beyond Next Weekend groups by month ("January", "March"). No single-day dates ("Thu, Dec 31") and no
// week date ranges ("Jan 4–10"): users go to the calendar view for specific days or ranges.
import { addDays, dateKey, eventStatus, isMultiDate, lastDay, nextDay, startOn, todayKey } from './eventTime.js'
import { holidaysOn } from './holidays.js'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const split = (k) => k.split('-').map(Number)
const dowOf = (k) => { const [y, m, d] = split(k); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
const diff = (a, b) => { const [ay, am, ad] = split(a), [by, bm, bd] = split(b); return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000) }
// Later months: the bare name ("January"), plus the year only once it is 12+ months ahead ("December 2027" from Dec 2026).
const futureMonthLabel = (ym, today) => {
  const [y, m] = ym.split('-').map(Number), [ty, tm] = today.split('-').map(Number)
  return (y - ty) * 12 + (m - tm) >= 12 ? `${MONTHS[m - 1]} ${y}` : MONTHS[m - 1]
}
const monthLabel = (ym, thisYear) => { const [y, m] = ym.split('-').map(Number); return y === thisYear ? MONTHS[m - 1] : `${MONTHS[m - 1]} ${y}` }

// Day labels used by the calendar (lib/calendarLabels relDay). The carousel headings no longer use them.
// Weekend group names stay even if every event in the bucket happens to fall on one day.
const WEEKEND_TAB = new Set(['weekend', 'next-weekend', 'past-last-weekend'])
// These already name a single day (or a fold / placeholder) and should not be rewritten.
const FIXED_TAB = new Set(['today', 'tonight', 'tomorrow', 'past-yesterday', 'upcoming', 'more'])

// When every event in a heading falls on one calendar day, use the weekday within the next
// (or last) 7 days ("Monday"), or a short date beyond that ("Mon, Dec 14"). Today / Tomorrow
// keep those words. Weekend buckets keep "This Weekend" / "Next Weekend" / "Last Weekend".
export function dayHeadingLabel(date, today) {
  const k = String(date || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !today) return ''
  const d = diff(today, k)
  const dow = dowOf(k)
  if (d === 0) return 'Today'
  if (d === 1) return 'Tomorrow'
  if (d === -1) return 'Yesterday'
  if (d >= -7 && d <= 7) return WEEKDAYS[dow]
  const [, m, day] = split(k)
  return `${SHORT_WEEKDAYS[dow]}, ${SHORT[m - 1]} ${day}`
}

export function refineTabLabel(id, label, dateKeys, today) {
  if (WEEKEND_TAB.has(id) || FIXED_TAB.has(id)) return label
  const keys = [...new Set((dateKeys || []).map(k => String(k || '').slice(0, 10)))].filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k))
  if (keys.length !== 1) return label
  return dayHeadingLabel(keys[0], today) || label
}

// Holiday headings: US federal / cultural holidays from lib/holidays (not multi-day seasons such as Kwanzaa, and not the
// country-specific independence days, which would crowd out the month name). Names kept short and natural.
const HOLIDAY_SHORT = { 'Christmas Day': 'Christmas' }
const HOLIDAY_RANK = { 'us-federal': 0, 'us-cultural': 1 }
const holidayCache = new Map()
// The heading name for a holiday date ("Christmas", "New Year's Eve", "New Year's Day"), or '' for an ordinary day.
export function holidayHeadingName(date) {
  const k = String(date || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return ''
  if (holidayCache.has(k)) return holidayCache.get(k)
  const hits = holidaysOn(k)
    .filter(h => !h.season && h.start === h.end && h.category in HOLIDAY_RANK)
    .sort((a, b) => HOLIDAY_RANK[a.category] - HOLIDAY_RANK[b.category] || a.name.localeCompare(b.name))
  const name = hits.length ? (HOLIDAY_SHORT[hits[0].name] || hits[0].name) : ''
  holidayCache.set(k, name)
  return name
}

// 'Dec 14–20', 'Dec 28 – Jan 3', or a single 'Dec 14'.
export function formatTabDateRange(keys) {
  if (!keys.length) return ''
  const sorted = [...keys].sort()
  const [, m1, d1] = split(sorted[0]), [, m2, d2] = split(sorted[sorted.length - 1])
  if (sorted[0] === sorted[sorted.length - 1]) return `${SHORT[m1 - 1]} ${d1}`
  return m1 === m2 ? `${SHORT[m1 - 1]} ${d1}–${d2}` : `${SHORT[m1 - 1]} ${d1} – ${SHORT[m2 - 1]} ${d2}`
}

// Today / Tonight / Tomorrow keep their relative names even on a holiday; the lone "Upcoming" placeholder is never shown.
const NO_HOLIDAY_SPLIT = new Set(['today', 'tonight', 'tomorrow', 'upcoming'])

// Tonight starts at 8 PM; no start time (or "TBD") counts as tonight, as in the original (isBeforeEveningCutoff).
// Accepts 24h "19:30[:00]" and 12h "7:30 PM".
const beforeEvening = (t) => {
  const s = String(t || '').trim()
  if (!s || s === 'TBD') return false
  const m24 = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s)
  if (m24) return Number(m24[1]) < 20
  const m12 = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(s)
  if (m12) {
    let h = Number(m12[1]); const pm = m12[3].toUpperCase() === 'PM'
    if (pm && h !== 12) h += 12
    if (!pm && h === 12) h = 0
    return h < 20
  }
  return false
}

// events: chronological. Returns [{ id, label, section: 'then'|'now', count, first, items:[index] }] left to right.
export function buildTabs(events, now = new Date(), { tz = 'America/Detroit', maxPastMonths = Infinity } = {}) {
  const today = todayKey(tz, now)
  const tomorrow = addDays(today, 1)
  const dow = dowOf(today)
  const thisYear = Number(today.slice(0, 4))
  const off = (n) => addDays(today, n)
  // A multi-date event sits at the earliest date that has not passed (its last date once over); an ordinary event at its date.
  const rows = events.map((e, i) => {
    const past = eventStatus(e, now) === 'past'
    if (!isMultiDate(e)) return { i, k: dateKey(e.event_date), start: e.start_time, past }
    const k = past ? lastDay(e) : nextDay(e, today)
    return { i, k, start: startOn(e, k), past }
  })
  const past = rows.filter(r => r.past)
  const up = rows.filter(r => !r.past)
  const tabs = []
  const push = (id, label, section, list) => {
    if (!list.length) return
    tabs.push({ id, label, section, count: list.length, first: list[0].i, items: list.map(r => r.i) })
  }
  // Upcoming buckets keep their broad name, except events on a holiday date (after tomorrow), which get their own heading
  // named for the holiday. Runs stay chronological, so the arrows still walk left to right in date order.
  const add = (id, label, section, list) => {
    if (!list.length) return
    if (section !== 'now' || NO_HOLIDAY_SPLIT.has(id)) { push(id, label, section, list); return }
    const runs = []
    list.forEach(r => {
      const hol = holidayHeadingName(r.k)
      const key = hol ? `hol-${r.k}` : id
      const last = runs[runs.length - 1]
      if (last && last.key === key) last.rows.push(r)
      else runs.push({ key, hol, rows: [r] })
    })
    const used = new Set()
    runs.forEach(run => {
      let rid = run.hol ? `holiday-${run.rows[0].k}` : id
      if (used.has(rid)) rid = `${rid}-${run.rows[0].k}`
      used.add(rid)
      push(rid, run.hol || label, section, run.rows)
    })
  }
  const inRange = (r, a, b) => r.k >= a && r.k <= b

  // ---- then ----
  const yesterday = off(-1)
  const yesterdayEv = past.filter(r => r.k === yesterday)
  const [lf, ls] = dow === 0 ? [-2, 0] : dow === 6 ? [-1, 0] : [-(dow + 2), -dow]
  const lastWeekendEv = past.filter(r => inRange(r, off(lf), off(ls)) && r.k !== yesterday)
  const lastWeekEv = past.filter(r => inRange(r, off(-(dow + 6)), off(-(dow + 6) + 3)))
  const claimed = new Set([...yesterdayEv, ...lastWeekendEv, ...lastWeekEv].map(r => r.i))
  const monthStart = today.slice(0, 8) + '01'
  const earlierEv = past.filter(r => !claimed.has(r.i) && r.k >= monthStart)
  earlierEv.forEach(r => claimed.add(r.i))
  const older = past.filter(r => !claimed.has(r.i))
  const buckets = new Map()
  older.forEach(r => { const ym = r.k.slice(0, 7); if (!buckets.has(ym)) buckets.set(ym, []); buckets.get(ym).push(r) })
  const months = [...buckets.keys()].sort()
  const keep = Number.isFinite(maxPastMonths) ? months.slice(-maxPastMonths) : months
  const olderRows = Number.isFinite(maxPastMonths) ? months.slice(0, -maxPastMonths || undefined).flatMap(ym => buckets.get(ym)) : []
  if (olderRows.length) add('past-older', 'Older', 'then', olderRows)
  keep.forEach(ym => add(`past-month-${ym}`, monthLabel(ym, thisYear), 'then', buckets.get(ym)))
  add('past-earlier', 'Earlier', 'then', earlierEv)
  add('past-last-week', 'Last Week', 'then', lastWeekEv)
  add('past-last-weekend', 'Last Weekend', 'then', lastWeekendEv)
  add('past-yesterday', 'Yesterday', 'then', yesterdayEv)

  // ---- now ----
  const todayEv = up.filter(r => r.k === today && beforeEvening(r.start))
  const tonightEv = up.filter(r => r.k === today && !beforeEvening(r.start))
  add('today', 'Today', 'now', todayEv)
  add('tonight', 'Tonight', 'now', tonightEv)
  if (!todayEv.length && !tonightEv.length && up.length) add('upcoming', 'Upcoming', 'now', up.slice(0, 1))
  const tomorrowEv = up.filter(r => r.k === tomorrow)
  add('tomorrow', 'Tomorrow', 'now', tomorrowEv)

  const shown = (k) => k === today || k === tomorrow
  const day = (n) => up.filter(r => r.k === off(n))
  const claimedUp = new Set([...todayEv, ...tonightEv, ...tomorrowEv].map(r => r.i))
  const claim = (list) => list.forEach(r => claimedUp.add(r.i))
  if (dow === 4 || dow === 5) {
    const sat = off(6 - dow), sun = off(7 - dow)
    if (!shown(sat)) add('saturday', 'Saturday', 'now', day(6 - dow))
    if (!shown(sun)) add('sunday', 'Sunday', 'now', day(7 - dow))
    claim(up.filter(r => r.k === sat || r.k === sun))
  } else if (dow >= 1 && dow <= 3) {
    let fo = 5 - dow; if (fo <= 0) fo += 7
    const wk = up.filter(r => inRange(r, off(fo), off(fo + 2)))
    add('weekend', 'This Weekend', 'now', wk); claim(wk)
  } else if (dow === 6) {
    const sun = off(1)
    if (!shown(sun)) add('sunday', 'Sunday', 'now', day(1))
    claim(day(1))
  }
  const nextMon = dow === 0 ? 1 : 8 - dow
  const nextWeek = up.filter(r => inRange(r, off(nextMon), off(nextMon + 3)))
  add('next-week', 'Next Week', 'now', nextWeek); claim(nextWeek)
  const nextWeekend = up.filter(r => inRange(r, off(nextMon + 4), off(nextMon + 6)))
  add('next-weekend', 'Next Weekend', 'now', nextWeekend); claim(nextWeekend)

  const base = off(nextMon + 7)           // the Monday after next weekend
  // Days after Tomorrow but before This Weekend (Wed / Thu when today is Mon / Tue) never had a bucket in the original
  // strip, so they showed no heading. Give them one: the holiday name, else the month name. They sit before This Weekend.
  const gap = up.filter(r => !claimedUp.has(r.i) && r.k > tomorrow && r.k < base).sort((a, b) => a.k.localeCompare(b.k))
  if (gap.length) {
    const gapTabs = []
    const runs = []
    gap.forEach(r => {
      const hol = holidayHeadingName(r.k)
      const key = hol ? `hol-${r.k}` : `month-${r.k.slice(0, 7)}`
      const last = runs[runs.length - 1]
      if (last && last.key === key) last.rows.push(r)
      else runs.push({ key, hol, rows: [r] })
    })
    runs.forEach(run => gapTabs.push({
      id: run.hol ? `holiday-${run.rows[0].k}` : `gap-month-${run.rows[0].k.slice(0, 7)}`,
      label: run.hol || monthLabel(run.rows[0].k.slice(0, 7), thisYear),
      section: 'now', count: run.rows.length, first: run.rows[0].i, items: run.rows.map(r => r.i),
    }))
    const at = tabs.findIndex(t => t.section === 'now' && t.id !== 'upcoming' && t.first > gapTabs[0].first)
    if (at < 0) tabs.push(...gapTabs); else tabs.splice(at, 0, ...gapTabs)
  }

  // Beyond Next Weekend: one heading per month ("December", "January", "January 2028"), with holiday dates split out
  // under their own name. Every later month is named (no "More" fold, which hid the month).
  // (as before, an unclaimed day between Tomorrow and This Weekend gets no heading of its own)
  const remaining = up.filter(r => !claimedUp.has(r.i) && r.k >= base).sort((a, b) => a.k.localeCompare(b.k))
  const runs = []
  remaining.forEach(r => {
    const hol = holidayHeadingName(r.k)
    const ym = r.k.slice(0, 7)
    const key = hol ? `hol-${r.k}` : `month-${ym}`
    const last = runs[runs.length - 1]
    if (last && last.key === key) last.rows.push(r)
    else runs.push({ key, hol, ym, rows: [r] })
  })
  const used = new Set(tabs.map(t => t.id))
  runs.forEach(run => {
    let id = run.hol ? `holiday-${run.rows[0].k}` : `month-${run.ym}`
    if (used.has(id)) id = `${id}-${run.rows[0].k}`
    used.add(id)
    push(id, run.hol || futureMonthLabel(run.ym, today), 'now', run.rows)
  })
  return tabs
}

// Which tab to highlight for the event at `index` (first tab, in strip order, that holds it; never the lone "Upcoming").
export function tabForIndex(tabs, index) {
  return tabs.find(t => t.id !== 'upcoming' && t.items.includes(index))?.id || ''
}
