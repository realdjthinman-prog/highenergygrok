import { dateKey, eventDays, eventStatus, isMultiDate, nextDay } from './eventTime.js'
import { matchesChip } from './searchDates.js'
import { isPubliclyListable } from './publicGate.js'
import { stateCode } from './venueAddress.js'
import { calmTitle } from './text.js'
import { isNyeEvent, orderOwnerNye } from './ownerPriority.js'
import { featuredPastEvents } from './pastFeatured.js'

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
// Only the first row, This weekend, carries past events, so scrolling back there reveals them. Since Dec 31 2026
// the past events with reviews or recap media come first, most activity nearest the upcoming events, followed by the usual past events. Every other category row shows only upcoming events (no past cards, no borrowed
// past events), and its first upcoming flyer is focused and centered.

export const MIN_CATEGORY_UPCOMING = 3
export const MIN_NYE_UPCOMING = 4
export const MAX_ROW_UPCOMING = 12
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

// City scoping for the phone landing.
//
// Default landing is Detroit. The Detroit grouping is Detroit, Farmington Hills, Redford Township (any "Twp" spelling)
// and, because it is close enough to Detroit (owner, Dec 27 2026), Toledo. Detroit-metro suburbs already grouped with
// Detroit stay grouped. Windsor and Leamington, ON group with Detroit too (Dec 30). Every other city (Chicago, Cleveland, ...) is its own city and
// shows only when it is picked in the city picker.
//
// An event whose address has no city is NOT assumed to be Detroit. Its city is filled, in order, from:
//   1. the flyer extraction saved with the event (primary_extracted city / state / address),
//   2. a city named at the end of the address without a state ("70 Talbot Street. E, Leamington"),
//   3. known venue records: other saved events at the same venue (same venue_id, venue name or street) whose address
//      or flyer does name the city, passed in as the event list,
//   4. a venue the owner has placed (The Park Bar & Grill, Chicago),
//   5. a city named in the event title ("WINDSOR JERK FEST").
// Only when none of those says otherwise does an event with no city stay on the Detroit landing, which keeps older
// Detroit flyers that printed only a street.

const DETROIT_GROUP_EXTRA = new Set([
  'toledo',
])

// Owner, Dec 28 2026: nearby cities group under their main city the same way Farmington Hills sits under Detroit.
// Upper Darby -> Philadelphia, Cleveland Heights -> Cleveland.
// Dec 29 2026: Baltimore-area suburbs (including Jessup) group under Baltimore, DC-area suburbs under Washington,
// and Grandville under Grand Rapids. Ann Arbor and Lansing stay their own cities. Detroit grouping is unchanged.
// A member only groups when its state is missing or matches, so a same-named place in another state stays separate.
const REGIONAL_CITY_GROUPS = [
  { city: 'Philadelphia', state: 'PA', members: { 'upper darby': 'PA', 'upper darby township': 'PA' } },
  { city: 'Cleveland', state: 'OH', members: { 'cleveland heights': 'OH' } },
  { city: 'Baltimore', state: 'MD', members: {
    'parkville': 'MD', 'randallstown': 'MD', 'towson': 'MD', 'owings mills': 'MD', 'catonsville': 'MD',
    'jessup': 'MD', 'columbia': 'MD', 'glen burnie': 'MD', 'pikesville': 'MD', 'essex': 'MD', 'dundalk': 'MD',
    'ellicott city': 'MD', 'laurel': 'MD',
  } },
  { city: 'Washington', state: 'DC', members: {
    'takoma park': 'MD', 'silver spring': 'MD', 'hyattsville': 'MD', 'college park': 'MD',
    'arlington': 'VA', 'alexandria': 'VA', 'bowie': 'MD', 'largo': 'MD', 'landover': 'MD',
    'upper marlboro': 'MD', 'oxon hill': 'MD', 'bethesda': 'MD', 'waldorf': 'MD',
  } },
  // Dec 30 2026 (owner): Windsor and Leamington, Ontario group under Detroit; Laurel, MD under Baltimore.
  { city: 'Detroit', state: 'MI', members: { 'windsor': 'ON', 'leamington': 'ON' } },
  { city: 'Grand Rapids', state: 'MI', members: {
    'grandville': 'MI', 'wyoming': 'MI', 'kentwood': 'MI',
  } },
]

function regionalGroupOf(low, state) {
  for (const g of REGIONAL_CITY_GROUPS) {
    const st = g.members[low]
    if (st && (!state || state === st)) return { city: g.city, state: g.state }
  }
  return null
}

// Venues the owner has placed in a city when neither the flyer nor the saved venue record has an address.
const OWNER_PLACED_VENUES = [
  // Owner, Dec 27 2026: First Fridays Reggae Night at The Park Bar & Grill is a Chicago event. Its stored address is empty.
  { name: 'park bar grill', city: 'Chicago', state: 'IL' },
]

const TRAILING_CITY_NOT_CITY = /\b(?:ave|avenue|st|street|rd|road|blvd|boulevard|dr|drive|hwy|highway|ln|lane|ct|court|pl|place|pkwy|parkway|way|mile|fwy|freeway|suite|ste|unit|floor|fl|bldg|usa|canada|tbd|tbc)\b\.?$/i

function cityKeyOf(city) {
  return clean(city).toLowerCase().replace(/\./g, '').replace(/\btwp\b/g, 'township').replace(/\s+/g, ' ').trim()
}

function venueNameKey(name) {
  return clean(name).toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, ' ').replace(/\bthe\b/g, ' ').replace(/\s+/g, ' ').trim()
}

function streetOnlyKey(addr) {
  const s = clean(addr).toLowerCase()
  const m = s.match(/^(\d+[a-z]?)\s+([a-z]+)/)
  return m ? m[1] + ' ' + m[2] : ''
}

function extractedOf(ev) {
  const p = ev?.primary_extracted
  if (!p || typeof p !== 'object') return { city: '', state: '', address: '' }
  const pick = (k) => clean(p[k] || p.ai?.[k] || p.event?.[k] || p.venue?.[k === 'venue_address' ? 'address' : k])
  return { city: pick('city'), state: stateCode(pick('state')), address: pick('venue_address') }
}

// "70 Talbot Street. E, Leamington" / "27206 Grand River Ave., Redford Twp." -> city with no state printed.
function trailingCityNoState(addr) {
  const s = clean(addr).replace(/,\s*(usa|united states|us|canada)\s*$/i, '').replace(/\s*[•·|;]\s*/g, ', ')
  const parts = s.split(',').map(clean).filter(Boolean)
  if (parts.length < 2) return ''
  let last = parts[parts.length - 1].replace(/\s+\d{5}(?:-\d{4})?$/, '')
  if (!last || /\d/.test(last) || TRAILING_CITY_NOT_CITY.test(last)) return ''
  if (stateCode(last)) return ''
  if (!/^[A-Za-z][A-Za-z .'-]{1,36}$/.test(last)) return ''
  // "Street. E" style direction left on the street is fine; a lone direction letter is not a city.
  if (last.replace(/[^A-Za-z]/g, '').length < 3) return ''
  return titleCity(last)
}

function knownCityIn(text) {
  const low = clean(text).toLowerCase()
  if (!low) return null
  for (const [name, st] of KNOWN_CITIES) {
    const re = new RegExp('\\b' + name.replace(/\./g, '\\.') + '\\b', 'i')
    if (re.test(low)) return { city: titleCity(name), state: st }
  }
  return null
}

// City printed on this event itself (address, then the flyer extraction). No venue records, no default.
function ownCity(ev) {
  if (!ev || typeof ev !== 'object') return { city: '', state: '' }
  const direct = parseAddressCity(clean(ev.venue_address))
  if (direct.city) return direct
  const ext = extractedOf(ev)
  if (ext.city && !stateCode(ext.city)) return { city: titleCity(ext.city), state: ext.state }
  if (ext.address && ext.address !== clean(ev.venue_address)) {
    const fromExt = parseAddressCity(ext.address)
    if (fromExt.city) return fromExt
  }
  const tail = trailingCityNoState(ev.venue_address) || trailingCityNoState(ext.address)
  if (tail) return { city: tail, state: ext.state || '' }
  if (ext.state) return { city: '', state: ext.state }
  return { city: '', state: '' }
}

// Parse { city, state } from venue_address (or primary_extracted / venue text).
// Kept for callers that look at one event alone; venue records from other events are used by cityResolver.
export function parseRawCity(ev) {
  if (!ev || typeof ev !== 'object') return { city: '', state: '' }
  const own = ownCity(ev)
  if (own.city) return own
  const venue = clean(ev.venue).toLowerCase()
  if (venue) {
    const hit = knownCityIn(venue)
    if (hit) return hit
  }
  return { city: '', state: own.state || '' }
}

function parseAddressCity(addr) {
  if (!addr) return { city: '', state: '' }
  // Strip trailing country
  const stripped = addr.replace(/,\s*(usa|united states|us|canada)\s*$/i, '')
  // Match ", City, ST [ZIP]" or "• City, ST [ZIP]" or ", City ST [ZIP]"
  const m = stripped.match(/(?:,|•|\||-|[A-Za-z]\.)\s*([A-Za-z][A-Za-z .'-]{1,36}?)\s*,?\s+(MI|IL|OH|GA|FL|TX|NY|CA|IN|WI|ON|QC|PA|NJ|MD|VA|NC|SC|TN|KY|MN|MO|CO|AZ|WA|OR|NV|MA|CT|DC|Michigan|Illinois|Ohio|Georgia|Florida|Texas|New York|California|Indiana|Wisconsin|Ontario)\b(?:\s+\d{5}(?:-\d{4})?)?\s*$/i)
  if (m) {
    const st = stateCode(m[2])
    let cityPart = clean(m[1]).replace(/^[•|,\-\s]+/, '').replace(/[•|,\-\s]+$/, '')
    if (cityPart.includes(',')) cityPart = clean(cityPart.split(',').pop())
    if (cityPart.includes('•')) cityPart = clean(cityPart.split('•').pop())
    const streetCut = cityPart.match(/\b(?:ave|avenue|st|street|rd|road|blvd|boulevard|dr|drive|hwy|highway|ln|lane|ct|court|pl|place|pkwy|parkway|way|mile)\.?\s+([A-Za-z][A-Za-z .'-]+)$/i)
    if (streetCut) cityPart = clean(streetCut[1])
    // "Street. E, Leamington" has no state; the regex above needs one, so this branch only runs with a state.
    if (cityPart && !/^\d/.test(cityPart)) {
      return { city: titleCity(cityPart), state: st }
    }
  }
  const hit = knownCityIn(addr)
  if (hit) return hit
  return { city: '', state: '' }
}

export function cityBucket(raw) {
  const low = cityKeyOf(raw.city)
  if (!low) {
    if (!raw.state || raw.state === 'MI') return { city: 'Detroit', state: 'MI' }
    return { city: raw.state, state: raw.state }
  }
  if ((DETROIT_METRO_CITIES.has(low) || DETROIT_GROUP_EXTRA.has(low)) && (!raw.state || raw.state === 'MI' || raw.state === 'OH')) {
    if (low === 'toledo' && raw.state && raw.state !== 'OH') return { city: raw.city, state: raw.state }
    if (low !== 'toledo' && raw.state && raw.state !== 'MI') return { city: raw.city, state: raw.state }
    return { city: 'Detroit', state: 'MI' }
  }
  const regional = regionalGroupOf(low, raw.state)
  if (regional) return regional
  return { city: titleCity(raw.city), state: raw.state || '' }
}

// Resolve each event's city, filling a missing city from known venue records among the same events.
export function cityResolver(events) {
  const list = Array.isArray(events) ? events.filter(Boolean) : []
  const byVenueId = new Map()
  const byName = new Map()
  const byStreet = new Map()
  const add = (map, key, raw) => {
    if (!key) return
    if (!map.has(key)) map.set(key, new Map())
    const m = map.get(key)
    const k = cityKeyOf(raw.city) + '|' + (raw.state || '')
    m.set(k, { raw, n: (m.get(k)?.n || 0) + 1 })
  }
  for (const ev of list) {
    const own = ownCity(ev)
    if (!own.city) continue
    add(byVenueId, ev.venue_id ? 'id:' + ev.venue_id : '', own)
    add(byName, venueNameKey(ev.venue) ? 'n:' + venueNameKey(ev.venue) : '', own)
    add(byStreet, streetOnlyKey(ev.venue_address) ? 's:' + streetOnlyKey(ev.venue_address) : '', own)
  }
  const consensus = (map, key) => {
    const m = key && map.get(key)
    if (!m) return null
    const cities = new Map()
    for (const { raw, n } of m.values()) {
      const k = cityKeyOf(raw.city)
      const cur = cities.get(k)
      if (cur) { cur.n += n; if (!cur.raw.state && raw.state) cur.raw = raw }
      else cities.set(k, { raw, n })
    }
    if (cities.size !== 1) return null
    return [...cities.values()][0].raw
  }
  const cache = new Map()
  const rawFor = (ev) => {
    const own = ownCity(ev)
    if (own.city) return own
    const fromRecords =
      consensus(byVenueId, ev.venue_id ? 'id:' + ev.venue_id : '') ||
      consensus(byName, venueNameKey(ev.venue) ? 'n:' + venueNameKey(ev.venue) : '') ||
      consensus(byStreet, streetOnlyKey(ev.venue_address) ? 's:' + streetOnlyKey(ev.venue_address) : '')
    if (fromRecords) return { city: fromRecords.city, state: fromRecords.state || own.state || '' }
    const vk = venueNameKey(ev.venue)
    const placed = vk && OWNER_PLACED_VENUES.find(v => v.name === vk)
    if (placed) return { city: placed.city, state: placed.state }
    const inVenue = knownCityIn(ev.venue)
    if (inVenue) return inVenue
    const inTitle = knownCityIn(ev.title)
    if (inTitle) return inTitle
    return { city: '', state: own.state || '' }
  }
  const resolve = (ev) => {
    if (!ev || typeof ev !== 'object') return { city: 'Detroit', state: 'MI' }
    const key = ev.id || ev
    if (cache.has(key)) return cache.get(key)
    const b = cityBucket(rawFor(ev))
    cache.set(key, b)
    return b
  }
  // The event's own city (not the picker bucket it is grouped under), '' when no city is known.
  resolve.displayCity = (ev) => (ev && typeof ev === 'object' ? displayCityName(rawFor(ev).city) : '')
  return resolve
}

// City name for a landing card's date line: Title Case, "Twp" spelled out, never a street address.
function displayCityName(city) {
  let s = titleCity(city).replace(/\bTwp\.?$/i, 'Township').replace(/\s+/g, ' ').trim()
  if (!s || /\d/.test(s) || /^(unknown|tbd|tba|n\/a)$/i.test(s)) return ''
  if (!/[A-Za-z]/.test(s)) return ''
  return s
}

const soloDisplayResolvers = new WeakMap()
// City to show on a landing card, e.g. "Detroit", "Toledo", "Redford Township".
// Uses the same sources as the city picker (venue address, saved flyer extraction, known venue records,
// owner-placed venues), but never the picker's Detroit default: '' when no city can be found.
export function eventDisplayCity(ev, resolve) {
  if (!ev || typeof ev !== 'object') return ''
  if (typeof resolve === 'function' && typeof resolve.displayCity === 'function') return resolve.displayCity(ev)
  let r = soloDisplayResolvers.get(ev)
  if (!r) { r = cityResolver([ev]); soloDisplayResolvers.set(ev, r) }
  return r.displayCity(ev)
}

const soloResolvers = new WeakMap()
function soloBucket(ev) {
  if (!ev || typeof ev !== 'object') return { city: 'Detroit', state: 'MI' }
  let r = soloResolvers.get(ev)
  if (!r) { r = cityResolver([ev]); soloResolvers.set(ev, r) }
  return r(ev)
}

// Canonical city bucket for the landing picker, for one event without the rest of the list.
// Pass the resolver from cityResolver(events) to also fill a missing city from known venue records.
export function eventCityBucket(ev, resolve) {
  return typeof resolve === 'function' ? resolve(ev) : soloBucket(ev)
}

// Picker name a city selection belongs to (e.g. a stored "Upper Darby" selection -> "Philadelphia").
export function canonicalPickerCity(city) {
  const c = clean(city)
  if (!c || c.toLowerCase() === 'all') return c
  return cityBucket({ city: c, state: '' }).city
}

export function matchesCity(ev, selectedCity, resolve) {
  if (!selectedCity || selectedCity === 'all') return true
  const bucket = eventCityBucket(ev, resolve)
  const want = cityBucket({ city: String(selectedCity).trim(), state: '' })
  return bucket.city.toLowerCase() === want.city.toLowerCase()
}

export function availableCities(events, now = new Date()) {
  const resolve = cityResolver(events)
  const counts = new Map()
  for (const ev of Array.isArray(events) ? events : []) {
    if (!isPubliclyListable(ev)) continue
    if (ev.status === 'cancelled' || ev.status === 'postponed') continue
    if (eventStatus(ev, now) === 'past') continue
    const b = resolve(ev)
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

// Category rows other than This weekend carry no past events.
const NO_PAST = []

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
  featuredPast = undefined,
} = {}) {
  const publicCityEvents = []
  const resolveCity = cityResolver(events)
  for (const ev of arr(events)) {
    if (!ev?.id) continue
    if (!isPubliclyListable(ev)) continue
    if (ev.status === 'cancelled' || ev.status === 'postponed') continue
    if (!matchesCity(ev, city, resolveCity)) continue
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
  const prioritize = !city || city === 'all' || canonicalPickerCity(city).toLowerCase() === 'detroit'
  const ownerOrder = (list) => (prioritize ? orderOwnerNye(list, now) : list)

  // 1. This weekend: the all-events carousel at the top. Always shown when the city has events.
  //    Past cards run back through last weekend (Fri-Sun before this weekend); upcoming cards run forward
  //    through next weekend (Fri-Sun after this weekend), including the weekdays in between.
  //    Focus starts on the first event of this weekend. Owner, Dec 28 2026: this weekend starts Thursday (Thu-Sun).
  {
    const dow = new Date(today.slice(0, 10) + 'T00:00:00Z').getUTCDay()
    const monday = addDaysKey(today, -((dow + 6) % 7))
    const lastFri = addDaysKey(monday, -3)
    const thisThu = addDaysKey(monday, 3)
    const thisSun = addDaysKey(monday, 6)
    const nextSun = addDaysKey(monday, 13)
    const inWindow = (ev, lo, hi) => {
      const days = eventDays(ev)
      if (days.length) return days.some(d => d >= lo && d <= hi)
      const k = startKey(ev, today)
      return k >= lo && k <= hi
    }
    // Owner, Dec 31 2026: scrolling back shows past events with reviews or recap media first (most activity nearest
    // the upcoming events), then the rest of the past events this row always showed, in their usual order.
    // featuredPast: Map(event_id -> activity) from list_featured_past_events(); null/missing -> previous order.
    const defaultWeekendPast = pastAll.filter(ev => inWindow(ev, lastFri, thisSun)).slice(-MAX_WEEKEND_ROW)
    const featuredWeekendPast = featuredPast ? featuredPastEvents(pastAll, featuredPast) : []
    const weekendPast = featuredWeekendPast.length
      ? [...defaultWeekendPast.filter(ev => !featuredPast.has(ev.id)), ...featuredWeekendPast.slice().reverse()]
      : defaultWeekendPast
    const weekendUp = ownerOrder(upAll.filter(ev => inWindow(ev, lastFri, nextSun))).slice(0, MAX_WEEKEND_ROW)
    if (weekendPast.length || weekendUp.length || upAll.length) {
      // Index in the combined [past..., upcoming...] list of the first this-weekend event.
      const combined = [...weekendPast, ...weekendUp]
      let focusIndex = combined.findIndex(ev => inWindow(ev, thisThu, thisSun) && eventStatus(ev, now) !== 'past')
      if (focusIndex < 0) {
        // Nothing left this weekend: focus the last this-weekend event, else the first upcoming.
        for (let i = combined.length - 1; i >= 0; i--) {
          if (inWindow(combined[i], thisThu, thisSun)) { focusIndex = i; break }
        }
      }
      if (focusIndex < 0) focusIndex = Math.min(weekendPast.length, Math.max(0, combined.length - 1))
      rows.push({
        id: 'weekend',
        kind: 'weekend',
        label: 'This weekend',
        seeAll: true,
        past: weekendPast,
        upcoming: weekendUp.length ? weekendUp : ownerOrder(upAll).slice(0, MAX_ROW_UPCOMING),
        focusIndex,
      })
    }
  }

  // 2. Holiday rows near the top when they qualify:
  //    - New Year's Eve requires >= 4 upcoming events
  //    - Other upcoming holidays (e.g. Valentine's Day, or active upcoming_occasions) require >= 3 upcoming events
  const holidayCandidates = []
  const nyeAll = upAll.filter(isNyeEvent)
  const nyeUp = ownerOrder(nyeAll).slice(0, MAX_ROW_UPCOMING)
  if (nyeUp.length >= MIN_NYE_UPCOMING) {
    const soonest = startKey(nyeAll[0], today)
    if (dayDiffSimple(today, soonest) <= 45) {
      holidayCandidates.push({
        id: 'holiday-nye',
        kind: 'holiday',
        label: "New Year's Eve",
        seeAll: true,
        sortKey: soonest,
        past: NO_PAST,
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
        past: NO_PAST,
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
          past: NO_PAST,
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
      past: NO_PAST,
      upcoming: trendingUp,
    })
  }

  // 4. Dancehall (>= 3 upcoming)
  const dancehallUp = upAll.filter(isDancehallEvent).slice(0, MAX_ROW_UPCOMING)
  if (dancehallUp.length >= MIN_CATEGORY_UPCOMING) {
    rows.push({
      id: 'dancehall',
      kind: 'dancehall',
      label: 'Dancehall',
      seeAll: true,
      past: NO_PAST,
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
      return {
        key: v.key,
        label: v.label,
        count: v.upcoming.length,
        upcoming: v.upcoming.slice(0, MAX_ROW_UPCOMING),
        past: NO_PAST,
      }
    })
  if (qualifyingVenues.length > 0) {
    rows.push({
      id: 'venue',
      kind: 'venue',
      label: 'Venue',
      seeAll: true,
      venues: qualifyingVenues,
      past: NO_PAST,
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
      past: NO_PAST,
      upcoming: ownerOrder(upAll).slice(0, MAX_ROW_UPCOMING),
    })
  }

  if (prioritize) {
    for (const row of rows) {
      row.upcoming = ownerOrder(row.upcoming)
      if (row.venues) {
        for (const v of row.venues) v.upcoming = ownerOrder(v.upcoming)
        if (row.venues.length) row.upcoming = row.venues[0].upcoming
      }
    }
  }
  return rows
}

// Heading for a landing row, following the flyer currently in focus.
//   - New Year's Eve: scrolled back to an earlier year's celebration, the heading is that year ("2025").
//     A Jan 1 event belongs to the celebration that began the night before, so it counts as the previous year.
//   - This weekend: owner, Dec 28 2026: this weekend starts Thursday (Thu-Sun). Weeks run Monday-Sunday.
//     A focused flyer on Monday-Wednesday is during the week, so it reads "This week" / "Last week" / "Next week"
//     for its own week. A focused flyer on Thursday-Sunday reads "This weekend" / "Last weekend" / "Next weekend"
//     for its own week, unless that week has a lot of Monday-Wednesday events on this row, in which case it reads
//     "This week" / "Last week" / "Next week". Earlier weeks stay "Last ...", later weeks stay "Next ...".
//   - Other rows: keep the category name and add the year when the focused flyer is from a different year.

// "A lot" of during-the-week events, counted on this carousel row (row.past + row.upcoming):
// at least WEEKDAY_HEAVY_MIN events on Monday-Wednesday of that week, and at least as many Monday-Wednesday
// events as Thursday-Sunday events of that week.
export const WEEKDAY_HEAVY_MIN = 3

function mondayOfKey(dk) {
  const dow = new Date(dk.slice(0, 10) + 'T00:00:00Z').getUTCDay()
  return addDaysKey(dk, -((dow + 6) % 7))
}

// Monday, Tuesday, Wednesday. Thursday through Sunday are the weekend.
function isWeekdayKey(dk) {
  const d = new Date(dk.slice(0, 10) + 'T00:00:00Z').getUTCDay()
  return d >= 1 && d <= 3
}

function labelDayKey(ev, today) {
  const dk = (isMultiDate(ev) ? nextDay(ev, today) : dateKey(ev.event_date)) || dateKey(ev.event_date)
  if (!dk || !/^\d{4}-\d{2}-\d{2}/.test(dk)) return ''
  return dk.slice(0, 10)
}

function weekIsWeekdayHeavy(row, weekMonday, today) {
  const weekSunday = addDaysKey(weekMonday, 6)
  const seen = new Set()
  let weekdays = 0
  let weekend = 0
  for (const item of [...arr(row?.past), ...arr(row?.upcoming)]) {
    if (!item) continue
    if (item.id != null) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
    }
    const k = labelDayKey(item, today)
    if (!k || k < weekMonday || k > weekSunday) continue
    if (isWeekdayKey(k)) weekdays++
    else weekend++
  }
  return weekdays >= WEEKDAY_HEAVY_MIN && weekdays >= weekend
}

export function landingRowLabel(row, ev, today, now = new Date()) {
  const base = row?.label || ''
  if (!row || !ev) return base
  const dk = (isMultiDate(ev) ? nextDay(ev, today) : dateKey(ev.event_date)) || dateKey(ev.event_date)
  if (!dk || !/^\d{4}-\d{2}-\d{2}/.test(dk)) return base
  const day = dk.slice(0, 10)
  const t = String(today || '').slice(0, 10)
  if (row.id === 'weekend' || row.kind === 'weekend') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return base
    const weekMonday = mondayOfKey(day)
    const thisMonday = mondayOfKey(t)
    const when = weekMonday < thisMonday ? 'Last' : weekMonday > thisMonday ? 'Next' : 'This'
    const useWeek = isWeekdayKey(day) || weekIsWeekdayHeavy(row, weekMonday, today)
    return when + (useWeek ? ' week' : ' weekend')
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

const citySlug = (s) => String(s ?? '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[.'’]/g, '')
  .replace(/\btwp\b/g, 'township')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

// Cities present in the site's events, including new cities added by flyers.
export function eventCities(events) {
  const list = Array.isArray(events) ? events.filter(Boolean) : []
  const resolve = cityResolver(list)
  const out = new Set()
  for (const ev of list) {
    const b = resolve(ev)
    const display = resolve.displayCity(ev)
    if (display) {
      out.add(b.city)
      out.add(display)
    }
  }
  return [...out]
}

// ?city=<slug or name> -> picker city, 'all', or null when unknown.
export function parseCityParam(value, extraCities = []) {
  if (typeof value !== 'string') return null
  const v = clean(value)
  if (!v || v.length > 100) return null
  const parts = v.split(',')
  if (parts.length > 2) return null
  const state = parts.length === 2 ? stateCode(parts[1].trim()) : ''
  if (parts.length === 2 && !state) return null
  const want = citySlug(parts[0])
  if (!want) return null
  if (want === 'all' || want === 'all-cities') return parts.length === 1 ? 'all' : null

  for (const [name, st] of KNOWN_CITIES) {
    if (citySlug(name) === want && (!state || state === st)) return state ? cityBucket({ city: titleCity(name), state }).city : canonicalPickerCity(name)
  }
  for (const g of REGIONAL_CITY_GROUPS) {
    if (citySlug(g.city) === want && (!state || state === g.state)) return g.city
    for (const [name, st] of Object.entries(g.members)) {
      if (citySlug(name) === want && (!state || state === st)) return g.city
    }
  }
  for (const name of [...DETROIT_METRO_CITIES, ...DETROIT_GROUP_EXTRA]) {
    if (citySlug(name) === want) return cityBucket({ city: titleCity(name), state }).city
  }
  for (const name of extraCities || []) {
    if (name && citySlug(name) === want) {
      return state ? cityBucket({ city: name, state }).city : canonicalPickerCity(name)
    }
  }
  return null
}
