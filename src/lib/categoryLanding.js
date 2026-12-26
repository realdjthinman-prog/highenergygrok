import { dateKey, eventDays, eventStatus, isMultiDate, nextDay } from './eventTime.js'
import { matchesChip } from './searchDates.js'
import { isPubliclyListable } from './publicGate.js'
import { stateCode } from './venueAddress.js'
import { calmTitle } from './text.js'

// Phone category landing row builder (approved v5 mockup).
// Pure module so it is unit-tested directly with node (src/lib/categoryLanding.test.mjs).
//
// Fixed row order (users cannot reorder):
//   1. This weekend (always shown; all events from last weekend through next weekend)
//   2. Qualifying upcoming holiday rows near the top:
//      - New Year's Eve (>= 4 upcoming)
//      - Other upcoming holidays such as Valentine's Day (>= 3 upcoming)
//   3. Trending (>= 3 upcoming)
//   4. Dancehall (>= 3 upcoming)
//   5. Venue (venues with >= 3 upcoming, with selectable venue sub-chips)
//
// Every row also carries past events (oldest -> most recent) so the focused first upcoming
// card has a past event peeking on its left and scrolling back reveals past events.

export const MIN_CATEGORY_UPCOMING = 3
export const MIN_NYE_UPCOMING = 4
export const MAX_ROW_UPCOMING = 12
export const MAX_ROW_PAST = 6
export const MAX_WEEKEND_ROW = 30

const DETROIT_METRO_CITIES = new Set([
  'detroit',
  'farmington hills',
  'farmington',
  'redford township',
  'redford',
  'redford charter township',
  'southfield',
  'royal oak',
  'ferndale',
  'dearborn',
  'dearborn heights',
  'oak park',
  'warren',
  'livonia',
  'pontiac',
  'hamtramck',
  'highland park',
  'troy',
  'novi',
  'westland',
  'taylor',
  'inkster',
  'canton',
  'sterling heights',
  'harper woods',
  'eastpointe',
  'roseville',
  'st clair shores',
  'st. clair shores',
  'grosse pointe',
  'grosse pointe park',
  'grosse pointe woods',
  'grosse pointe farms',
  'bloomfield hills',
  'bloomfield township',
  'west bloomfield',
  'madison heights',
  'hazel park',
  'berkley',
  'birmingham',
  'clawson',
  'garden city',
  'lincoln park',
  'allen park',
  'wyandotte',
  'romulus',
  'wayne',
  'melvindale',
  'river rouge',
  'ecorse',
  'lathrup village',
  'beverly hills',
  'fraser',
  'mount clemens',
  'clinton township',
  'shelby township',
  'rochester',
  'rochester hills',
  'auburn hills',
  'waterford',
])

const KNOWN_CITIES = [
  ['detroit', 'MI'],
  ['farmington hills', 'MI'],
  ['redford township', 'MI'],
  ['redford', 'MI'],
  ['chicago', 'IL'],
  ['toledo', 'OH'],
  ['atlanta', 'GA'],
  ['toronto', 'ON'],
  ['windsor', 'ON'],
  ['miami', 'FL'],
  ['houston', 'TX'],
  ['new york', 'NY'],
  ['brooklyn', 'NY'],
  ['los angeles', 'CA'],
  ['cleveland', 'OH'],
  ['columbus', 'OH'],
  ['flint', 'MI'],
  ['lansing', 'MI'],
  ['grand rapids', 'MI'],
  ['ann arbor', 'MI'],
  ['ypsilanti', 'MI'],
  ['kalamazoo', 'MI'],
  ['indianapolis', 'IN'],
  ['milwaukee', 'WI'],
]

function clean(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim()
}

function titleCity(s) {
  return clean(s)
    .toLowerCase()
    .replace(/\b([a-z])/g, (_, c) => c.toUpperCase())
}

// Parse { city, state } from venue_address (or primary_extracted / venue text).
// Normalizes Detroit metro suburbs (including Farmington Hills and Redford Township) to Detroit, MI.
export function parseRawCity(ev) {
  if (!ev || typeof ev !== 'object') return { city: '', state: '' }
  const addr = clean(ev.venue_address)
  const extCity = clean(ev.primary_extracted?.city)
  const extState = stateCode(ev.primary_extracted?.state || '')

  // Try structured "..., City, ST 12345" or "..., City ST 12345" or "Street • City ST 12345"
  if (addr) {
    // Strip trailing country
    const stripped = addr.replace(/,\s*(usa|united states|us|canada)\s*$/i, '')
    // Match ", City, ST [ZIP]" or "• City, ST [ZIP]" or ", City ST [ZIP]"
    const m = stripped.match(/(?:,|•|\||-)\s*([A-Za-z][A-Za-z .'-]{1,36}?)\s*,?\s+(MI|IL|OH|GA|FL|TX|NY|CA|IN|WI|ON|QC|PA|NJ|MD|VA|NC|SC|TN|KY|MN|MO|CO|AZ|WA|OR|NV|MA|CT|DC|Michigan|Illinois|Ohio|Georgia|Florida|Texas|New York|California|Indiana|Wisconsin|Ontario)\b(?:\s+\d{5}(?:-\d{4})?)?\s*$/i)
    if (m) {
      const st = stateCode(m[2])
      let cityPart = clean(m[1]).replace(/^[•|,\-\s]+/, '').replace(/[•|,\-\s]+$/, '')
      // If cityPart accidentally swallowed a street suffix before a bullet/comma, take the last segment
      if (cityPart.includes(',')) cityPart = clean(cityPart.split(',').pop())
      if (cityPart.includes('•')) cityPart = clean(cityPart.split('•').pop())
      // Strip leading street numbers/names if no separator was between street and city
      const streetCut = cityPart.match(/\b(?:ave|avenue|st|street|rd|road|blvd|boulevard|dr|drive|hwy|highway|ln|lane|ct|court|pl|place|pkwy|parkway|way|mile)\.?\s+([A-Za-z][A-Za-z .'-]+)$/i)
      if (streetCut) cityPart = clean(streetCut[1])
      if (cityPart && !/^\d/.test(cityPart)) {
        return { city: titleCity(cityPart), state: st }
      }
    }
    // Check known cities anywhere in address
    const low = addr.toLowerCase()
    for (const [name, st] of KNOWN_CITIES) {
      const re = new RegExp('\\b' + name.replace(/\./g, '\\.') + '\\b', 'i')
      if (re.test(low)) return { city: titleCity(name), state: st }
    }
  }

  if (extCity) return { city: titleCity(extCity), state: extState }

  const venue = clean(ev.venue).toLowerCase()
  if (venue) {
    for (const [name, st] of KNOWN_CITIES) {
      const re = new RegExp('\\b' + name.replace(/\./g, '\\.') + '\\b', 'i')
      if (re.test(venue)) return { city: titleCity(name), state: st }
    }
  }

  return { city: '', state: '' }
}

// Canonical city bucket for the landing picker.
// Farmington Hills and Redford Township (and Detroit metro suburbs) count as Detroit.
// Chicago and other outside cities stay in their own bucket.
export function eventCityBucket(ev) {
  const raw = parseRawCity(ev)
  const low = raw.city.toLowerCase().replace(/\./g, '')
  if (!low) {
    // High Energy is Detroit-based: an event with no city in its address (or only MI) defaults to Detroit.
    if (!raw.state || raw.state === 'MI') return { city: 'Detroit', state: 'MI' }
    return { city: raw.state, state: raw.state }
  }
  if (DETROIT_METRO_CITIES.has(low) && (!raw.state || raw.state === 'MI')) {
    return { city: 'Detroit', state: 'MI' }
  }
  return { city: raw.city, state: raw.state }
}

export function matchesCity(ev, selectedCity) {
  if (!selectedCity || selectedCity === 'all') return true
  const bucket = eventCityBucket(ev)
  return bucket.city.toLowerCase() === String(selectedCity).trim().toLowerCase()
}

export function availableCities(events, now = new Date()) {
  const counts = new Map()
  for (const ev of Array.isArray(events) ? events : []) {
    if (!isPubliclyListable(ev)) continue
    if (ev.status === 'cancelled' || ev.status === 'postponed') continue
    if (eventStatus(ev, now) === 'past') continue
    const b = eventCityBucket(ev)
    const key = b.city.toLowerCase()
    const cur = counts.get(key)
    if (cur) cur.count += 1
    else counts.set(key, { city: b.city, state: b.state, count: 1 })
  }
  if (!counts.has('detroit')) counts.set('detroit', { city: 'Detroit', state: 'MI', count: 0 })
  return [...counts.values()].sort((a, b) => {
    if (a.city === 'Detroit') return -1
    if (b.city === 'Detroit') return 1
    return b.count - a.count || a.city.localeCompare(b.city)
  })
}

const startKey = (ev, today) => (isMultiDate(ev) ? nextDay(ev, today) : dateKey(ev.event_date)) || '9999-99-99'

function textBlob(ev) {
  const parts = [
    ev.title,
    ev.description,
    ev.category,
    ev.special_details,
    Array.isArray(ev.performers) ? ev.performers.join(' ') : ev.performers,
  ]
  return parts.filter(Boolean).join(' ')
}

function arr(v) {
  return Array.isArray(v) ? v : []
}

function isNyeEvent(ev) {
  const occs = arr(ev.occasions).map(s => String(s).toLowerCase())
  if (occs.some(s => s === 'new_years_eve' || s === 'nye' || s === 'new-years-eve')) return true
  const dk = dateKey(ev.event_date)
  if (dk && dk.slice(5) === '12-31') return true
  const blob = textBlob(ev)
  return /\bnew\s*year'?s?\s*eve\b|\bnye\b/i.test(blob)
}

function isValentinesEvent(ev) {
  const occs = arr(ev.occasions).map(s => String(s).toLowerCase())
  if (occs.some(s => s.includes('valentine'))) return true
  const dk = dateKey(ev.event_date)
  if (dk && (dk.slice(5) === '02-14' || dk.slice(5) === '02-13')) {
    if (/\bvalentine|lovers|red\s*&\s*black|cupid/i.test(textBlob(ev))) return true
  }
  return /\bvalentine'?s?\b/i.test(textBlob(ev))
}

function isDancehallEvent(ev) {
  const genres = arr(ev.genres).map(s => String(s).toLowerCase())
  if (genres.includes('dancehall')) return true
  return /\b(dancehall|bashment)\b/i.test(textBlob(ev))
}

function addDaysKey(dk, n) {
  const d = new Date(dk.slice(0, 10) + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function isWeekendDayKey(dk) {
  if (!dk || dk.length < 10) return false
  const d = new Date(dk.slice(0, 10) + 'T00:00:00Z').getUTCDay()
  return d === 5 || d === 6 || d === 0
}

function pastForRow(catPast, allPast) {
  if (catPast.length > 0) return catPast.slice(-MAX_ROW_PAST)
  if (allPast.length > 0) return allPast.slice(-Math.min(3, MAX_ROW_PAST))
  return []
}

function dayDiffSimple(fromKey, toKey) {
  if (!fromKey || !toKey) return 999
  const a = Date.parse(fromKey.slice(0, 10) + 'T00:00:00Z')
  const b = Date.parse(toKey.slice(0, 10) + 'T00:00:00Z')
  if (Number.isNaN(a) || Number.isNaN(b)) return 999
  return Math.round((b - a) / 86400000)
}

function trendingRank(ev, scoreMap, today) {
  const rpcScore = scoreMap.get(ev.id)
  if (rpcScore != null) return 10000 + Number(rpcScore)
  let s = 0
  if (ev.is_featured) s += 120
  if (Number(ev.share_count) > 0) s += Math.min(80, Number(ev.share_count) * 10)
  if (ev.sell_tickets) s += 40
  if (ev.rsvp_enabled) s += 25
  const days = dayDiffSimple(today, startKey(ev, today))
  if (days >= 0 && days <= 14) s += Math.max(0, 30 - days)
  return s
}

function venueKeyOf(ev) {
  const v = clean(ev.venue)
  if (!v) return ''
  return v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

export function buildCategoryLandingRows({
  events = [],
  now = new Date(),
  today = dateKey(now.toISOString()),
  city = 'Detroit',
  occasions = [],
  trending = [],
} = {}) {
  const publicCityEvents = []
  for (const ev of arr(events)) {
    if (!ev?.id) continue
    if (!isPubliclyListable(ev)) continue
    if (ev.status === 'cancelled' || ev.status === 'postponed') continue
    if (!matchesCity(ev, city)) continue
    publicCityEvents.push(ev)
  }

  const pastAll = []
  const upAll = []
  for (const ev of publicCityEvents) {
    if (eventStatus(ev, now) === 'past') pastAll.push(ev)
    else upAll.push(ev)
  }

  pastAll.sort((a, b) => (dateKey(a.event_date) || '').localeCompare(dateKey(b.event_date) || ''))
  upAll.sort((a, b) => startKey(a, today).localeCompare(startKey(b, today)))

  const rows = []

  // 1. This weekend: the all-events carousel at the top. Always shown when the city has events.
  //    Past cards run back through last weekend (Fri-Sun before this weekend); upcoming cards run forward
  //    through next weekend (Fri-Sun after this weekend), including the weekdays in between.
  //    Focus starts on the first event of this weekend (Fri-Sun of this week).
  {
    const dow = new Date(today.slice(0, 10) + 'T00:00:00Z').getUTCDay()
    const monday = addDaysKey(today, -((dow + 6) % 7))
    const lastFri = addDaysKey(monday, -3)
    const thisFri = addDaysKey(monday, 4)
    const thisSun = addDaysKey(monday, 6)
    const nextSun = addDaysKey(monday, 13)
    const inWindow = (ev, lo, hi) => {
      const days = eventDays(ev)
      if (days.length) return days.some(d => d >= lo && d <= hi)
      const k = startKey(ev, today)
      return k >= lo && k <= hi
    }
    const weekendPast = pastAll.filter(ev => inWindow(ev, lastFri, thisSun)).slice(-MAX_WEEKEND_ROW)
    const weekendUp = upAll.filter(ev => inWindow(ev, lastFri, nextSun)).slice(0, MAX_WEEKEND_ROW)
    if (weekendPast.length || weekendUp.length || upAll.length) {
      // Index in the combined [past..., upcoming...] list of the first this-weekend event.
      const combined = [...weekendPast, ...weekendUp]
      let focusIndex = combined.findIndex(ev => inWindow(ev, thisFri, thisSun) && eventStatus(ev, now) !== 'past')
      if (focusIndex < 0) {
        // Nothing left this weekend: focus the last this-weekend event, else the first upcoming.
        for (let i = combined.length - 1; i >= 0; i--) {
          if (inWindow(combined[i], thisFri, thisSun)) { focusIndex = i; break }
        }
      }
      if (focusIndex < 0) focusIndex = Math.min(weekendPast.length, Math.max(0, combined.length - 1))
      rows.push({
        id: 'weekend',
        kind: 'weekend',
        label: 'This weekend',
        seeAll: true,
        past: weekendPast,
        upcoming: weekendUp.length ? weekendUp : upAll.slice(0, MAX_ROW_UPCOMING),
        focusIndex,
      })
    }
  }

  // 2. Holiday rows near the top when they qualify:
  //    - New Year's Eve requires >= 4 upcoming events
  //    - Other upcoming holidays (e.g. Valentine's Day, or active upcoming_occasions) require >= 3 upcoming events
  const holidayCandidates = []
  const nyeUp = upAll.filter(isNyeEvent).slice(0, MAX_ROW_UPCOMING)
  if (nyeUp.length >= MIN_NYE_UPCOMING) {
    const soonest = startKey(nyeUp[0], today)
    if (dayDiffSimple(today, soonest) <= 45) {
      holidayCandidates.push({
        id: 'holiday-nye',
        kind: 'holiday',
        label: "New Year's Eve",
        seeAll: true,
        sortKey: soonest,
        past: pastForRow(pastAll.filter(isNyeEvent), pastAll),
        upcoming: nyeUp,
      })
    }
  }

  const valUp = upAll.filter(isValentinesEvent).slice(0, MAX_ROW_UPCOMING)
  if (valUp.length >= MIN_CATEGORY_UPCOMING) {
    const soonest = startKey(valUp[0], today)
    if (dayDiffSimple(today, soonest) <= 45) {
      holidayCandidates.push({
        id: 'holiday-valentines',
        kind: 'holiday',
        label: "Valentine's Day",
        seeAll: true,
        sortKey: soonest,
        past: pastForRow(pastAll.filter(isValentinesEvent), pastAll),
        upcoming: valUp,
      })
    }
  }

  // Any other active upcoming_occasions from Supabase (excluding NYE / Valentine's already handled)
  const handledOcc = new Set(['new_years_eve', 'nye', 'new-years-eve', 'valentines_day', 'valentines'])
  for (const occ of arr(occasions)) {
    const slug = String(occ?.slug || '').toLowerCase()
    if (!slug || handledOcc.has(slug)) continue
    const match = (ev) => arr(ev.occasions).map(s => String(s).toLowerCase()).includes(slug)
    const occUp = upAll.filter(match).slice(0, MAX_ROW_UPCOMING)
    if (occUp.length >= MIN_CATEGORY_UPCOMING) {
      const soonest = startKey(occUp[0], today)
      if (dayDiffSimple(today, soonest) <= 45) {
        holidayCandidates.push({
          id: 'holiday-' + slug,
          kind: 'holiday',
          label: occ.label || slug,
          seeAll: true,
          sortKey: soonest,
          past: pastForRow(pastAll.filter(match), pastAll),
          upcoming: occUp,
        })
      }
    }
  }

  holidayCandidates.sort((a, b) => a.sortKey.localeCompare(b.sortKey))
  for (const h of holidayCandidates) rows.push(h)

  // 3. Trending (>= 3 upcoming)
  if (upAll.length >= MIN_CATEGORY_UPCOMING) {
    const scoreMap = new Map()
    for (const t of arr(trending)) {
      if (t?.event_id) scoreMap.set(t.event_id, Number(t.score || 1))
    }
    const trendingUp = upAll
      .slice()
      .sort((a, b) => trendingRank(b, scoreMap, today) - trendingRank(a, scoreMap, today) || startKey(a, today).localeCompare(startKey(b, today)))
      .slice(0, MAX_ROW_UPCOMING)
    rows.push({
      id: 'trending',
      kind: 'trending',
      label: 'Trending',
      seeAll: false,
      past: pastForRow([], pastAll),
      upcoming: trendingUp,
    })
  }

  // 4. Dancehall (>= 3 upcoming)
  const dancehallUp = upAll.filter(isDancehallEvent).slice(0, MAX_ROW_UPCOMING)
  if (dancehallUp.length >= MIN_CATEGORY_UPCOMING) {
    const dancehallPast = pastAll.filter(isDancehallEvent)
    rows.push({
      id: 'dancehall',
      kind: 'dancehall',
      label: 'Dancehall',
      seeAll: true,
      past: pastForRow(dancehallPast, pastAll),
      upcoming: dancehallUp,
    })
  }

  // 5. Venue (venues with >= 3 upcoming events, with selectable sub-chips)
  const byVenue = new Map()
  for (const ev of upAll) {
    const vk = venueKeyOf(ev)
    if (!vk) continue
    const cur = byVenue.get(vk)
    if (cur) cur.upcoming.push(ev)
    else byVenue.set(vk, { key: vk, label: calmTitle(clean(ev.venue)), upcoming: [ev] })
  }
  const qualifyingVenues = [...byVenue.values()]
    .filter(v => v.upcoming.length >= MIN_CATEGORY_UPCOMING)
    .sort((a, b) => b.upcoming.length - a.upcoming.length || a.label.localeCompare(b.label))
    .map(v => {
      const vPast = pastAll.filter(ev => venueKeyOf(ev) === v.key)
      return {
        key: v.key,
        label: v.label,
        count: v.upcoming.length,
        upcoming: v.upcoming.slice(0, MAX_ROW_UPCOMING),
        past: pastForRow(vPast, pastAll),
      }
    })
  if (qualifyingVenues.length > 0) {
    rows.push({
      id: 'venue',
      kind: 'venue',
      label: 'Venue',
      seeAll: true,
      venues: qualifyingVenues,
      past: qualifyingVenues[0].past,
      upcoming: qualifyingVenues[0].upcoming,
    })
  }

  // Fallback when no category qualified (e.g. a smaller city with 1-2 events) so the landing is never blank.
  if (rows.length === 0 && upAll.length > 0) {
    rows.push({
      id: 'upcoming',
      kind: 'upcoming',
      label: 'Upcoming',
      seeAll: false,
      past: pastForRow([], pastAll),
      upcoming: upAll.slice(0, MAX_ROW_UPCOMING),
    })
  }

  return rows
}

// Heading for a landing row, following the flyer currently in focus.
//   - New Year's Eve: scrolled back to an earlier year's celebration, the heading is that year ("2025").
//     A Jan 1 event belongs to the celebration that began the night before, so it counts as the previous year.
//   - This weekend: "Last weekend" for flyers before this weekend's Friday, "Next weekend" for flyers after its Sunday.
//   - Other rows: keep the category name and add the year when the focused flyer is from a different year.
export function landingRowLabel(row, ev, today, now = new Date()) {
  const base = row?.label || ''
  if (!row || !ev) return base
  const dk = (isMultiDate(ev) ? nextDay(ev, today) : dateKey(ev.event_date)) || dateKey(ev.event_date)
  if (!dk || !/^\d{4}-\d{2}-\d{2}/.test(dk)) return base
  const day = dk.slice(0, 10)
  const t = String(today || '').slice(0, 10)
  if (row.id === 'weekend' || row.kind === 'weekend') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return base
    const dow = new Date(t + 'T00:00:00Z').getUTCDay()
    const monday = addDaysKey(t, -((dow + 6) % 7))
    const thisFri = addDaysKey(monday, 4)
    const thisSun = addDaysKey(monday, 6)
    if (day < thisFri) return 'Last weekend'
    if (day > thisSun) return 'Next weekend'
    return base
  }
  let year = Number(day.slice(0, 4))
  if (row.id === 'holiday-nye') {
    if (day.slice(5) === '01-01') year -= 1
    const upcoming = arr(row.upcoming)[0]
    const upDk = upcoming ? (dateKey(upcoming.event_date) || '') : ''
    let upYear = upDk ? Number(upDk.slice(0, 4)) : Number((t || day).slice(0, 4))
    if (upDk.slice(5) === '01-01') upYear -= 1
    return year < upYear ? String(year) : base
  }
  const thisYear = Number((t || day).slice(0, 4))
  if (eventStatus(ev, now) === 'past' && year !== thisYear) return `${base} ${year}`
  return base
}
