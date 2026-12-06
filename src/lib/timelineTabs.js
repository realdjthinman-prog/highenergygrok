// Carousel headings: the original highenergy.app puts a strip above the swiper: "Then" | date tabs | "Now".
// Tapping a tab scrolls the carousel to that group's first event; the highlighted tab follows the event on screen.
// Ported from events-page.tsx (dynamicTabs, formatTabDateRange, isBeforeEveningCutoff) onto our day-key helpers,
// so it is Detroit-calendar based and has no UTC off-by-one. "Past" is date-only (an event stays current until
// midnight Detroit), matching the original and eventStatus. Buckets match the original (Last Week, Last Weekend, This Weekend, Next Week, Next Weekend, every past month);
// `maxPastMonths` is an opt-in cap only. A bucket whose events all fall on one calendar day is labelled with
// that day ("Monday", or "Mon, Dec 14" beyond a week). Weekend buckets keep their group names.
import { addDays, dateKey, eventStatus, isMultiDate, lastDay, nextDay, startOn, todayKey } from './eventTime.js'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const split = (k) => k.split('-').map(Number)
const dowOf = (k) => { const [y, m, d] = split(k); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
const diff = (a, b) => { const [ay, am, ad] = split(a), [by, bm, bd] = split(b); return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000) }
const monthLabel = (ym, thisYear) => { const [y, m] = ym.split('-').map(Number); return y === thisYear ? MONTHS[m - 1] : `${MONTHS[m - 1]} ${y}` }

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

// 'Dec 14–20', 'Dec 28 – Jan 3', or a single 'Dec 14'.
export function formatTabDateRange(keys) {
  if (!keys.length) return ''
  const sorted = [...keys].sort()
  const [, m1, d1] = split(sorted[0]), [, m2, d2] = split(sorted[sorted.length - 1])
  if (sorted[0] === sorted[sorted.length - 1]) return `${SHORT[m1 - 1]} ${d1}`
  return m1 === m2 ? `${SHORT[m1 - 1]} ${d1}–${d2}` : `${SHORT[m1 - 1]} ${d1} – ${SHORT[m2 - 1]} ${d2}`
}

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
  const add = (id, label, section, list) => {
    if (!list.length) return
    tabs.push({ id, label: refineTabLabel(id, label, list.map(r => r.k), today), section, count: list.length, first: list[0].i, items: list.map(r => r.i) })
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

  const remaining = up.filter(r => !claimedUp.has(r.i))
  const base = off(nextMon + 7)           // the Monday after next weekend
  const fourWeeks = addDays(base, 28)
  const near = remaining.filter(r => r.k >= base && r.k < fourWeeks)
  const far = remaining.filter(r => r.k >= fourWeeks)
  const weeks = new Map()
  near.forEach(r => { const w = Math.floor(diff(base, r.k) / 7); if (!weeks.has(w)) weeks.set(w, []); weeks.get(w).push(r) })
  ;[...weeks.keys()].sort((a, b) => a - b).forEach(w => add(`week-${w}`, formatTabDateRange(weeks.get(w).map(r => r.k)), 'now', weeks.get(w)))
  const fm = new Map()
  far.forEach(r => { const ym = r.k.slice(0, 7); if (!fm.has(ym)) fm.set(ym, []); fm.get(ym).push(r) })
  const fmKeys = [...fm.keys()].sort()
  fmKeys.slice(0, 2).forEach(ym => add(`month-${ym}`, monthLabel(ym, thisYear), 'now', fm.get(ym)))
  add('more', 'More', 'now', fmKeys.slice(2).flatMap(ym => fm.get(ym)))
  return tabs
}

// Which tab to highlight for the event at `index` (first tab, in strip order, that holds it; never the lone "Upcoming").
export function tabForIndex(tabs, index) {
  return tabs.find(t => t.id !== 'upcoming' && t.items.includes(index))?.id || ''
}
