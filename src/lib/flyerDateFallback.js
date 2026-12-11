// A flyer that prints a start date next to a repeat phrase ("DECEMBER 13 AND EVERY SUNDAY") has a real first date. The reader sometimes
// treats the whole line as a recurring pattern and returns no dates, so event_date comes back "" and Publish says "Add the date".
// This is the same rule as firstDateInText / processDateInfo in supabase/functions/_shared/dateTz.ts, applied in the browser so the
// date is filled even while the edge function still runs an older build. It only runs when the answer has NO date at all; once the
// function is redeployed it already returns event_date and this does nothing.
//   - the first printed month + day is the event's date (next occurrence in America/Detroit; a printed year is kept);
//   - the repeat wording stays as a line in the description, never as weekly copies;
//   - a pure pattern ("every Friday", "first Saturday of the month") gets NO date.
// Pure, no network, no Date.now() unless `now` is omitted.

const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const WEEKDAY_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)'
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const GRACE_DAYS = 30 // same as the server: a date up to 30 days old still resolves to the past

const monthNum = (m) => MONTHS.indexOf(String(m).slice(0, 3).toLowerCase()) + 1
const weekdayNum = (w) => (w ? WEEKDAYS.indexOf(String(w).slice(0, 3).toLowerCase()) : -1)
const isValid = (y, m, d) => { if (m < 1 || m > 12 || d < 1) return false; const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d }
const utc = (y, m, d) => Date.UTC(y, m - 1, d)
const pad = (n, w = 2) => String(n).padStart(w, '0')

/** Today's calendar date in America/Detroit as { y, m, d }. */
export function detroitToday(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const [y, m, d] = p.split('-').map(Number)
  return { y, m, d }
}

/** The first concrete month + day printed in `text` -> { month, day, year|null, weekday|null, text } or null. */
export function firstDateInText(text) {
  if (typeof text !== 'string' || !text.trim()) return null
  const t = text.replace(/\s+/g, ' ')
  const hits = []
  const valid = (month, day) => month >= 1 && month <= 12 && day >= 1 && isValid(2024, month, day)
  const yr = (y) => (y ? (y.length === 2 ? 2000 + Number(y) : Number(y)) : null)
  const monthFirst = new RegExp(`(?:\\b${WEEKDAY_RE}\\.?,?\\s+)?\\b${MONTH_RE}\\.?\\s*(\\d{1,2})(?!\\d|\\s*(?::|am\\b|pm\\b))(?:st|nd|rd|th)?(?:\\s*,?\\s*((?:20)?\\d{2})(?!\\d))?`, 'i')
  let m = monthFirst.exec(t)
  if (m && valid(monthNum(m[2]), Number(m[3]))) {
    hits.push({ month: monthNum(m[2]), day: Number(m[3]), year: m[4] && m[4].length === 4 ? Number(m[4]) : null, weekday: m[1] || null, text: m[0].trim(), at: m.index })
  }
  const dayFirst = new RegExp(`(?:\\b${WEEKDAY_RE}\\.?,?\\s+)?(?<![\\d:])(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\b(?:\\s*,?\\s*((?:20)\\d{2})(?!\\d))?`, 'i')
  m = dayFirst.exec(t)
  if (m && valid(monthNum(m[3]), Number(m[2]))) {
    hits.push({ month: monthNum(m[3]), day: Number(m[2]), year: yr(m[4]), weekday: m[1] || null, text: m[0].trim(), at: m.index })
  }
  m = /(?<![\d$.:/])(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}|\d{2}))?(?![\d:])/.exec(t)
  if (m) {
    const a = Number(m[1]), b = Number(m[2])
    const [month, day] = a > 12 ? [b, a] : [a, b]
    if (valid(month, day)) hits.push({ month, day, year: yr(m[3]), weekday: null, text: m[0], at: m.index })
  }
  if (!hits.length) return null
  hits.sort((x, y) => x.at - y.at)
  const { at, ...first } = hits[0] // eslint-disable-line no-unused-vars
  return first
}

/** Year for a month/day with no printed year: the printed weekday picks it (this year +-1); otherwise the next occurrence from 30 days ago. */
export function resolveYear(month, day, weekday, today) {
  const wd = weekdayNum(weekday)
  const cands = [today.y - 1, today.y, today.y + 1, today.y + 2, today.y + 3, today.y + 4].filter((y) => isValid(y, month, day))
  if (wd >= 0) {
    const hit = cands.slice(0, 3).find((y) => new Date(utc(y, month, day)).getUTCDay() === wd)
    if (hit !== undefined) return hit
  }
  const cutoff = utc(today.y, today.m, today.d) - GRACE_DAYS * 86400000
  return (cands.find((y) => utc(y, month, day) >= cutoff)) ?? cands[cands.length - 1]
}

const hasDate = (data) => !!String(data?.event_date ?? '').trim() || (Array.isArray(data?.occurrences) && data.occurrences.length > 0)

/**
 * The analyse-flyer answer, with the first printed date filled in when the reader returned none but the printed date / repeat wording has one.
 * Returns the same object when nothing applies. Adds `date_from_text: true`, a warning, `needs_review`, and the repeat wording as a description line.
 */
export function withFirstDateFromText(data, now = new Date()) {
  if (!data || typeof data !== 'object' || data.error || hasDate(data)) return data
  const di = data.date_info && typeof data.date_info === 'object' ? data.date_info : null
  if (!di || (Array.isArray(di.dates) && di.dates.length > 0)) return data
  const printed = firstDateInText(data.raw_date_text || di.raw_date_text) || firstDateInText(di.recurring)
  if (!printed) return data
  const year = printed.year ?? resolveYear(printed.month, printed.day, printed.weekday, detroitToday(now))
  const note = typeof di.recurring === 'string' ? di.recurring.trim() : ''
  const desc = String(data.description ?? '')
  const description = note && !desc.toLowerCase().includes(note.toLowerCase()) ? (desc.trim() ? `${desc.trim()}\n${note}` : note) : desc
  const hhmm = (v) => (typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : '')
  return {
    ...data,
    event_date: `${pad(year, 4)}-${pad(printed.month)}-${pad(printed.day)}`,
    start_time: data.start_time || hhmm(di.start_time),
    end_time: data.end_time || hhmm(di.end_time),
    description,
    date_from_text: true,
    needs_review: true,
    _partial: false,
    warnings: [...(Array.isArray(data.warnings) ? data.warnings : []), `No dates list was returned; the first date was read from the printed text "${printed.text}". Check it.`],
  }
}
