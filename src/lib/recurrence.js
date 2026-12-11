// The "Every Sunday" chip (Create > Review under the date, and the event card). Pure, no network.
// Only from what the event really has; nothing is guessed:
//   1. the stored series cadence (recurring_frequency / day / ordinal), the same label SeriesNav shows;
//   2. otherwise the repeat wording the flyer printed (raw_date_text, e.g. "DECEMBER 13 AND EVERY SUNDAY" from PR #112).
// No cadence and no repeat wording -> '' (no chip).
import { cadenceLabel } from './seriesLabel.js'

const DAYS = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' }
const DAY_RE = '(sun|mon|tue|wed|thu|fri|sat)[a-z]*'
const NTH = { first: 'First', '1st': 'First', second: 'Second', '2nd': 'Second', third: 'Third', '3rd': 'Third', fourth: 'Fourth', '4th': 'Fourth', last: 'Last' }

// "DECEMBER 13 AND EVERY SUNDAY" -> "Every Sunday"; "every other friday" -> "Every other Friday";
// "first saturday of every month" -> "First Saturday of the month"; "every week" / "weekly" -> "Weekly". Anything else -> ''.
// loose: the text is the reader's own `recurring` field (only filled for a repeating schedule), so a plural weekday ("Thursdays") counts too.
export function recurrenceFromText(text, { loose = false } = {}) {
  const s = String(text ?? '').toLowerCase()
  if (!s.trim()) return ''
  let m = s.match(new RegExp(`\\b(first|1st|second|2nd|third|3rd|fourth|4th|last)\\s+${DAY_RE}\\s+of\\s+(?:every|each|the)\\s+month\\b`))
  if (m) return `${NTH[m[1]]} ${DAYS[m[2]]} of the month`
  m = s.match(new RegExp(`\\bevery\\s+(other\\s+)?${DAY_RE}\\b`))
  if (m) return `Every ${m[1] ? 'other ' : ''}${DAYS[m[2]]}`
  if (/\b(every\s+week|weekly)\b/.test(s)) return 'Weekly'
  if (loose) {
    m = s.match(/\b(sun|mon|tues|wednes|thurs|fri|satur)days\b/)
    if (m) return `Every ${DAYS[m[1].slice(0, 3)]}`
  }
  return ''
}

// An event row (or a Create form) -> the chip text, or ''.
export function recurrenceLabel(ev) {
  if (!ev) return ''
  if (ev.recurring_frequency) {
    return cadenceLabel({ frequency: ev.recurring_frequency, day_of_week: ev.recurring_day_of_week, monthly_ordinal: ev.recurring_monthly_ordinal, date: ev.event_date })
  }
  return recurrenceFromText(ev.raw_date_text)
}
