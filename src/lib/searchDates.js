import { addDays, eventDays, hm, todayKey } from './eventTime.js'

// Quick date chips in the events search. All dates are America/Detroit calendar days (YYYY-MM-DD); an event counts when
// any of its days falls in the range, so a multi-date event shows for each of its days.
const TZ = 'America/Detroit'
export const DATE_CHIPS = [
  { id: 'tonight', label: 'Tonight' },
  { id: 'weekend', label: 'This weekend' },
  { id: 'week', label: 'This week' },
  { id: 'nextweek', label: 'Next week' },
]

const dow = (key) => new Date(`${key}T00:00:00Z`).getUTCDay() // 0 Sun .. 6 Sat

function localHour(now) {
  try { return Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', hour: 'numeric' }).format(now)) } catch { return 12 }
}

// { from, to } inclusive. Weeks run Monday to Sunday. "This weekend" is Friday to Sunday of this week (today's weekend when it
// is already Fri to Sun); "This week" is Monday to Sunday of this week; "Next week" the Monday to Sunday after it.
export function chipRange(id, now = new Date()) {
  const today = todayKey(TZ, now)
  const monday = addDays(today, -((dow(today) + 6) % 7))
  switch (id) {
    case 'tonight': return { from: today, to: today }
    case 'weekend': return { from: addDays(monday, 4), to: addDays(monday, 6) }
    case 'week': return { from: monday, to: addDays(monday, 6) }
    case 'nextweek': return { from: addDays(monday, 7), to: addDays(monday, 13) }
    default: return null
  }
}

// Does an event after midnight still count as part of last night? Yesterday's event that runs past midnight, until about 6 AM.
const runsPastMidnight = (ev) => {
  const s = hm(ev.start_time), e = hm(ev.end_time)
  return s !== null && e !== null && e < s
}

export function matchesChip(ev, id, now = new Date()) {
  const r = chipRange(id, now)
  if (!r) return true
  const days = eventDays(ev)
  if (days.some(d => d >= r.from && d <= r.to)) return true
  if (id === 'tonight' && localHour(now) < 6) {
    const yest = addDays(r.from, -1)
    return days.includes(yest) && runsPastMidnight(ev)
  }
  return false
}

export const chipLabel = (id) => DATE_CHIPS.find(c => c.id === id)?.label || ''
