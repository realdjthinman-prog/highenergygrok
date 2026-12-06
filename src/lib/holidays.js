// Holidays and seasons for the calendars, computed for ANY year (the original shared/holidays.ts hardcoded its movable
// dates for 2026 only, so they would have vanished on Jan 1, 2027). Pure date-key maths (YYYY-MM-DD), no time zones.
//
// Three kinds of entry, all { name, start, end, category, country?, basis }:
//   * fixed    - same month/day every year (ported as-is from the original list)
//   * computed - a documented weekday or Easter rule (MLK Day, Easter, Trinidad Carnival, Kadooment Day ...)
//   * yearly   - dates announced each year with no stable rule (Jamaica Carnival, Crop Over's season start). These come
//                ONLY from the SEASONS_BY_YEAR table below; a year with no row shows nothing. Never invent dates.
// A season has end > start and is drawn as one band across its days. Kwanzaa runs Dec 26 - Jan 1 (crosses the year).

const pad = (n) => String(n).padStart(2, '0')
const key = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`
const utc = (k) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d) }
const fromUtc = (t) => { const d = new Date(t); return key(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) }
export const addDaysKey = (k, n) => fromUtc(utc(k) + n * 86400000)

// The n-th given weekday (0 = Sunday) of a month; n = -1 is the last one.
export function nthWeekday(year, month, weekday, n) {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
    return key(year, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7)
  }
  const lastDate = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastDow = new Date(Date.UTC(year, month - 1, lastDate)).getUTCDay()
  return key(year, month, lastDate - ((lastDow - weekday + 7) % 7))
}

// Western (Gregorian) Easter Sunday: the anonymous Gregorian algorithm (Meeus / Jones / Butcher).
export function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  return key(year, month, day)
}

// Ported as-is from the original shared/holidays.ts (MM-DD). Kwanzaa is now the full week (see seasons below).
const FIXED = [
  ['New Year\'s Day', '01-01', 'us-federal'],
  ['Juneteenth', '06-19', 'us-federal'],
  ['Independence Day', '07-04', 'us-federal'],
  ['Veterans Day', '11-11', 'us-federal'],
  ['Christmas Day', '12-25', 'us-federal'],
  ['Valentine\'s Day', '02-14', 'us-cultural'],
  ['St. Patrick\'s Day', '03-17', 'us-cultural'],
  ['Cinco de Mayo', '05-05', 'us-cultural'],
  ['Halloween', '10-31', 'us-cultural'],
  ['New Year\'s Eve', '12-31', 'us-cultural'],
  ['Africa Day', '05-25', 'african', 'Pan-African'],
  ['Nigeria Independence Day', '10-01', 'african', 'Nigeria'],
  ['Nigeria Democracy Day', '06-12', 'african', 'Nigeria'],
  ['Ghana Independence Day', '03-06', 'african', 'Ghana'],
  ['Ghana Founders\' Day', '09-21', 'african', 'Ghana'],
  ['Ethiopian New Year', '09-11', 'african', 'Ethiopia'],
  ['Timkat (Ethiopian Epiphany)', '01-19', 'african', 'Ethiopia'],
  ['Victory of Adwa Day', '03-02', 'african', 'Ethiopia'],
  ['South Africa Freedom Day', '04-27', 'african', 'South Africa'],
  ['South Africa Heritage Day', '09-24', 'african', 'South Africa'],
  ['South Africa Youth Day', '06-16', 'african', 'South Africa'],
  ['Kenya Independence Day', '12-12', 'african', 'Kenya'],
  ['Kenya Madaraka Day', '06-01', 'african', 'Kenya'],
  ['Kenya Mashujaa Day', '10-20', 'african', 'Kenya'],
  ['Senegal Independence Day', '04-04', 'african', 'Senegal'],
  ['Jamaica Independence Day', '08-06', 'caribbean', 'Jamaica'],
  ['Jamaica Labour Day', '05-23', 'caribbean', 'Jamaica'],
  ['Haiti Independence Day', '01-01', 'caribbean', 'Haiti'],
  ['Barbados Independence Day', '11-30', 'caribbean', 'Barbados'],
  ['Belize Independence Day', '09-21', 'caribbean', 'Belize'],
  ['St. George\'s Caye Day', '09-10', 'caribbean', 'Belize'],
  ['Belize National Heroes Day', '03-09', 'caribbean', 'Belize'],
]

// Seasons whose dates are announced each year (no stable rule). Add a row when the dates are published.
// 2026 rows are the dates the original site carried. Crop Over's opening varies, so only its rule-based finale
// (Kadooment Day) is computed; add { name: 'Crop Over', start, end: <Kadooment> } here when a year's opening is announced.
export const SEASONS_BY_YEAR = {
  2026: [
    { name: 'Jamaica Carnival', start: '2026-04-09', end: '2026-04-14', category: 'caribbean', country: 'Jamaica', basis: 'yearly table (original site, 2026)' },
  ],
}

function computed(year) {
  const e = easter(year)
  const ash = addDaysKey(e, -46) // Ash Wednesday
  return [
    { name: 'MLK Day', start: nthWeekday(year, 1, 1, 3), category: 'us-federal', basis: '3rd Monday of January' },
    { name: 'Presidents\' Day', start: nthWeekday(year, 2, 1, 3), category: 'us-federal', basis: '3rd Monday of February' },
    { name: 'Memorial Day', start: nthWeekday(year, 5, 1, -1), category: 'us-federal', basis: 'last Monday of May' },
    { name: 'Labor Day', start: nthWeekday(year, 9, 1, 1), category: 'us-federal', basis: '1st Monday of September' },
    { name: 'Columbus Day', start: nthWeekday(year, 10, 1, 2), category: 'us-federal', basis: '2nd Monday of October' },
    { name: 'Thanksgiving', start: nthWeekday(year, 11, 4, 4), category: 'us-federal', basis: '4th Thursday of November' },
    { name: 'Easter', start: e, category: 'us-cultural', basis: 'Western Easter (Gregorian computus)' },
    { name: 'Mother\'s Day', start: nthWeekday(year, 5, 0, 2), category: 'us-cultural', basis: '2nd Sunday of May' },
    { name: 'Father\'s Day', start: nthWeekday(year, 6, 0, 3), category: 'us-cultural', basis: '3rd Sunday of June' },
    { name: 'Trinidad Carnival', start: addDaysKey(ash, -2), end: addDaysKey(ash, -1), category: 'caribbean', country: 'Trinidad', basis: 'Carnival Monday and Tuesday, the two days before Ash Wednesday (Easter − 46)' },
    { name: 'Barbados Kadooment Day', start: nthWeekday(year, 8, 1, 1), category: 'caribbean', country: 'Barbados', basis: '1st Monday of August (Crop Over finale)' },
    { name: 'Kwanzaa', start: key(year, 12, 26), end: key(year + 1, 1, 1), category: 'african-american', basis: 'December 26 – January 1 every year' },
  ]
}

const cache = new Map()
// Every entry that STARTS in `year`, sorted by start. Each has start and end (end === start for one day).
export function holidaysForYear(year) {
  if (cache.has(year)) return cache.get(year)
  const list = [
    ...FIXED.map(([name, md, category, country]) => ({ name, start: `${year}-${md}`, category, ...(country ? { country } : {}), basis: 'fixed date' })),
    ...computed(year),
    ...(SEASONS_BY_YEAR[year] || []),
  ].map(h => ({ ...h, end: h.end || h.start, season: !!h.end && h.end !== h.start }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name))
  cache.set(year, list)
  return list
}

// Entries covering any day in [from, to] (inclusive date keys). Looks one year back for seasons that cross New Year.
export function holidaysBetween(from, to) {
  const y0 = Number(from.slice(0, 4)) - 1, y1 = Number(to.slice(0, 4))
  const out = []
  for (let y = y0; y <= y1; y++) for (const h of holidaysForYear(y)) if (h.start <= to && h.end >= from) out.push(h)
  return out
}

export const holidaysOn = (day) => holidaysBetween(day, day)
