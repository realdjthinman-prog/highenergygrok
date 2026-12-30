import assert from 'node:assert/strict'
import {
  availableCities,
  buildCategoryLandingRows,
  eventCityBucket,
  matchesCity,
} from './categoryLanding.js'

const NOW = new Date('2026-12-26T17:00:00Z') // Saturday Dec 26, 2026 12:00 PM ET
const TODAY = '2026-12-26'

const ev = (overrides) => ({
  id: 'e-' + Math.random().toString(36).slice(2, 8),
  title: 'Test Event',
  event_date: '2026-12-26',
  start_time: '22:00',
  venue: 'Club Caribbean',
  venue_address: '15331 Fenkell Ave, Detroit, MI 48227',
  status: 'active',
  ...overrides,
})

// 1. City bucketing: Farmington Hills & Redford Township count as Detroit; Chicago stays separate
assert.deepEqual(eventCityBucket(ev({ venue_address: '15331 Fenkell Ave, Detroit, MI 48227' })), { city: 'Detroit', state: 'MI' })
assert.deepEqual(eventCityBucket(ev({ venue_address: '32523 Northwestern Hwy, Farmington Hills, MI 48334' })), { city: 'Detroit', state: 'MI' })
assert.deepEqual(eventCityBucket(ev({ venue_address: '27206 Grand River Ave, Redford Township, MI 48240' })), { city: 'Detroit', state: 'MI' })
assert.deepEqual(eventCityBucket(ev({ venue_address: '27206 GRAND RIVER AVE • REDFORD TOWNSHIP MI 48240' })), { city: 'Detroit', state: 'MI' })
assert.deepEqual(eventCityBucket(ev({ venue_address: '123 N Michigan Ave, Chicago, IL 60601' })), { city: 'Chicago', state: 'IL' })
assert.equal(matchesCity(ev({ venue_address: '123 N Michigan Ave, Chicago, IL 60601' }), 'Detroit'), false)
assert.equal(matchesCity(ev({ venue_address: '27206 Grand River Ave, Redford Township, MI 48240' }), 'Detroit'), true)
assert.equal(matchesCity(ev({ venue_address: '32523 Northwestern Hwy, Farmington Hills, MI 48334' }), 'Detroit'), true)

// 2. Public visibility gate: requires title, date, and venue (venue name OR street address)
const noVenue = ev({ id: 'no-venue', venue: '', venue_address: '' })
const addrOnly = ev({ id: 'addr-only', venue: '', venue_address: '16574 Braile St, Detroit, MI' })
const nameOnly = ev({ id: 'name-only', venue: 'Kola Lounge', venue_address: '' })
const noTitle = ev({ id: 'no-title', title: '' })
const rowsGate = buildCategoryLandingRows({
  events: [noVenue, addrOnly, nameOnly, noTitle, ev({ id: 'ok1' })],
  now: NOW,
  today: TODAY,
  city: 'Detroit',
})
const allIds = new Set(rowsGate.flatMap(r => r.upcoming.map(e => e.id)))
assert.equal(allIds.has('no-venue'), false, 'event missing both venue and address excluded')
assert.equal(allIds.has('no-title'), false, 'event missing title excluded')
assert.equal(allIds.has('addr-only'), true, 'event with street address only counts as having a venue')
assert.equal(allIds.has('name-only'), true, 'event with venue name only counts as having a venue')

// 3. Row qualification & fixed order:
//    This weekend (>=3), New Year's Eve (>=4), Trending (>=3), Dancehall (>=3), Venue (>=3)
const sample = [
  // Past events
  ev({ id: 'p-afrox', title: 'Afroxmas Party', event_date: '2026-12-18', venue: 'Club Caribbean' }),
  ev({ id: 'p-bash', title: 'Bashment Party', event_date: '2026-12-12', venue: 'Norwood', genres: ['dancehall'] }),
  ev({ id: 'p-nye25', title: "Best of 2025 New Year's Eve Celebration", event_date: '2025-12-31', venue: 'Club Caribbean' }),
  // Weekend (3 upcoming: Dec 26, Dec 26, Dec 27)
  ev({ id: 'w1', title: 'Christmas Done, Party Not Done', event_date: '2026-12-26', venue: 'Club Caribbean' }),
  ev({ id: 'w2', title: 'Old School Soul To Soul', event_date: '2026-12-26', venue: 'Braile Hall', genres: ['dancehall'] }),
  ev({ id: 'w3', title: 'Sunday Vibes', event_date: '2026-12-27', venue: 'Club Caribbean' }),
  // NYE (4 upcoming on Dec 31, including Farmington Hills -> Detroit)
  ev({ id: 'n1', title: "New Year's Eve Celebration", event_date: '2026-12-31', venue: 'Kola Lounge', venue_address: '32523 Northwestern Hwy, Farmington Hills, MI 48334' }),
  ev({ id: 'n2', title: "New Year's Eve Ball", event_date: '2026-12-31', venue: 'Club Caribbean' }),
  ev({ id: 'n3', title: 'NYE', event_date: '2026-12-31', venue: 'Libertad' }),
  ev({ id: 'n4', title: "New Year's Eve Party", event_date: '2026-12-31', venue: 'Chill Lounge' }),
  // Dancehall (w2 + 2 more = 3 upcoming)
  ev({ id: 'd2', title: 'Caribbean Dancehall Queen Invasion 2.0', event_date: '2027-01-02', venue: 'Club Caribbean' }),
  ev({ id: 'd3', title: 'Afro Plus Dancehall', event_date: '2027-01-07', venue: 'The Office Ultra Lounge' }),
  // Chicago event should NOT appear in Detroit rows
  ev({ id: 'chi1', title: 'Chicago NYE Party', event_date: '2026-12-31', venue: 'Chicago Club', venue_address: '200 N State St, Chicago, IL 60601' }),
]

const rows = buildCategoryLandingRows({ events: sample, now: NOW, today: TODAY, city: 'Detroit' })
assert.deepEqual(rows.map(r => r.label), ['This weekend', "New Year's Eve", 'Trending', 'Dancehall', 'Venue'])

// Chicago event excluded from every Detroit row
for (const r of rows) {
  assert.equal(r.upcoming.some(e => e.id === 'chi1'), false, 'Chicago event must not appear in Detroit')
  if (r.id === 'weekend') {
    assert.ok(r.past.length >= 1, 'This weekend keeps past events so scrolling back shows last weekend')
  } else {
    assert.equal(r.past.length, 0, r.label + ' should show only upcoming events, no past events')
    for (const v of r.venues || []) assert.equal(v.past.length, 0, v.label + ' venue chip should show only upcoming events')
  }
}
// Past events that used to lead the NYE and Dancehall rows are gone from those rows.
const pastIds = new Set(['p-afrox', 'p-bash', 'p-nye25'])
for (const r of rows.filter(r => r.id !== 'weekend')) {
  assert.equal(r.upcoming.some(e => pastIds.has(e.id)), false, r.label + ' upcoming list has no past events')
}
const weekendRow = rows.find(r => r.id === 'weekend')
assert.ok(weekendRow.past.some(e => e.id === 'p-afrox'), 'This weekend still carries last weekend')
// Venue row has Club Caribbean with 4 upcoming events (w1, w3, n2, d2) and its past events
const venueRow = rows.find(r => r.label === 'Venue')
assert.equal(venueRow.venues.length, 1)
assert.equal(venueRow.venues[0].label, 'Club Caribbean')
assert.equal(venueRow.venues[0].count, 4)

// 4. NYE threshold: 3 NYE events is NOT enough (needs >= 4)
const only3Nye = sample.filter(e => e.id !== 'n4')
const rows3Nye = buildCategoryLandingRows({ events: only3Nye, now: NOW, today: TODAY, city: 'Detroit' })
assert.equal(rows3Nye.some(r => r.label === "New Year's Eve"), false, 'NYE with only 3 upcoming must not show')

// 5. availableCities lists Detroit first, then Chicago
const cities = availableCities(sample, NOW)
assert.equal(cities[0].city, 'Detroit')
assert.equal(cities[1].city, 'Chicago')
assert.equal(cities[1].count, 1)

console.log('categoryLanding tests passed')

// This weekend stays even with fewer than 3 upcoming this weekend, leads the rows, spans last weekend -> next weekend,
// and focuses the first this-weekend event.
{
  const few = [
    ev({ id: 'lw', title: 'Last Weekend Party', event_date: '2026-12-19', venue: 'Club Caribbean' }),
    ev({ id: 'tw', title: 'This Weekend Party', event_date: '2026-12-26', venue: 'Club Caribbean' }),
    ev({ id: 'mid', title: 'NYE Party', event_date: '2026-12-31', venue: 'Club Caribbean' }),
    ev({ id: 'nw', title: 'Next Weekend Party', event_date: '2027-01-02', venue: 'Club Caribbean' }),
    ev({ id: 'later', title: 'Later Party', event_date: '2027-01-16', venue: 'Club Caribbean' }),
  ]
  const rr = buildCategoryLandingRows({ events: few, now: NOW, today: TODAY, city: 'Detroit' })
  assert.equal(rr[0].label, 'This weekend', 'This weekend is the first row even with one upcoming this weekend')
  const wk = rr[0]
  assert.deepEqual(wk.past.map(e => e.id), ['lw'])
  assert.deepEqual(wk.upcoming.map(e => e.id), ['tw', 'mid', 'nw'])
  assert.equal(wk.past.length + 0, wk.focusIndex, 'focus is the first this-weekend event')
  console.log('weekend all-carousel checks passed')
}

// Row headings follow the focused flyer.
{
  const { landingRowLabel } = await import('./categoryLanding.js')
  const today = '2026-12-26'
  const now = new Date('2026-12-26T18:00:00Z')
  const nye = { id: 'holiday-nye', kind: 'holiday', label: "New Year's Eve", upcoming: [{ event_date: '2026-12-31' }] }
  assert.equal(landingRowLabel(nye, { event_date: '2026-12-31' }, today, now), "New Year's Eve")
  assert.equal(landingRowLabel(nye, { event_date: '2027-01-01' }, today, now), "New Year's Eve", 'Jan 1 2027 is this celebration')
  assert.equal(landingRowLabel(nye, { event_date: '2025-12-31' }, today, now), '2025', "last year's New Year's Eve reads 2025")
  assert.equal(landingRowLabel(nye, { event_date: '2025-01-02' }, today, now), '2025')
  assert.equal(landingRowLabel(nye, { event_date: '2024-12-30' }, today, now), '2024')
  const wk = { id: 'weekend', kind: 'weekend', label: 'This weekend' }
  assert.equal(landingRowLabel(wk, { event_date: '2026-12-26' }, today, now), 'This weekend')
  assert.equal(landingRowLabel(wk, { event_date: '2026-12-18' }, today, now), 'Last weekend')
  assert.equal(landingRowLabel(wk, { event_date: '2027-01-02' }, today, now), 'Next weekend')
  const dh = { id: 'dancehall', kind: 'dancehall', label: 'Dancehall' }
  assert.equal(landingRowLabel(dh, { event_date: '2026-12-12' }, today, now), 'Dancehall')
  console.log('landing row label checks passed')
}

// Fallback Upcoming row (small city, fewer than 3 upcoming) also has no past events.
{
  const small = [
    ev({ id: 'sp', title: 'Past Small', event_date: '2026-12-19', venue: 'Small Club', venue_address: '1 Main St, Toledo, OH 43604' }),
    ev({ id: 'su', title: 'Next Small', event_date: '2026-12-30', venue: 'Small Club', venue_address: '1 Main St, Toledo, OH 43604' }),
  ]
  const sr = buildCategoryLandingRows({ events: small, now: NOW, today: TODAY, city: 'Toledo' })
  for (const r of sr.filter(r => r.id !== 'weekend')) assert.equal(r.past.length, 0, r.label + ' fallback has no past events')
  console.log('small-city fallback checks passed', sr.map(r => r.id + ':' + r.past.length).join(','))
}

// City scoping (owner, Dec 27 2026): other cities show only when picked; Toledo stays with Detroit.
{
  const { cityResolver } = await import('./categoryLanding.js')
  const list = [
    ev({ id: 'det', title: 'Detroit Party', event_date: '2027-01-02', venue: 'Club Caribbean', venue_id: 'v-cc', venue_address: '15331 Fenkell Ave, Detroit, MI 48227' }),
    ev({ id: 'det-partial', title: 'Street Only', event_date: '2027-01-02', venue: 'Club Caribbean', venue_id: 'v-cc', venue_address: '15331 Fenkell Ave' }),
    ev({ id: 'fh', title: 'NYE Celebration', event_date: '2026-12-31', venue: 'KOLA', venue_address: '32523 Northwestern Hwy, Farmington Hills, MI' }),
    ev({ id: 'red-twp', title: 'Red & Black', event_date: '2027-02-13', venue: 'Caribbean Chill & Grill', venue_address: '27206 Grand River Ave., Redford Twp., MI' }),
    ev({ id: 'red-partial', title: 'NYE Party', event_date: '2026-12-31', venue: 'Caribbean Chill and Grill', venue_address: '27206 Grand River Ave.', primary_extracted: { ai: { city: 'Redford Twp.', state: 'MI' } } }),
    ev({ id: 'tol', title: "OLD YEAR'S EVE LADIES Takeover", event_date: '2026-12-31', venue: 'NUH APOLOGY LOUNGE', venue_address: '4216 Airport Highway, Toledo, OH' }),
    ev({ id: 'chi', title: 'First Fridays Reggae Night', event_date: '2027-01-01', venue: 'THE PARK BAR & GRILL', venue_id: 'v-park', venue_address: null }),
    ev({ id: 'laurel', title: 'unWrap Di Vibes', event_date: '2026-12-26', venue: 'The Caribe', venue_address: '338 Main St Laurel MD, Laurel, MD' }),
    ev({ id: 'cle-full', title: 'Cleveland Party', event_date: '2026-12-30', venue: 'Ken Ferguson Party Center', venue_id: 'v-kf', venue_address: '4071 Lee Road, Cleveland, OH' }),
    ev({ id: 'cle-partial', title: 'Cleveland Street Only', event_date: '2026-12-30', venue: 'Ken Ferguson Party Center', venue_id: 'v-kf', venue_address: '4071 Lee Road' }),
    ev({ id: 'leam', title: 'Pre Valentine Party', event_date: '2027-01-03', venue: "Devon's House", venue_address: '70 Talbot Street. E, Leamington' }),
    ev({ id: 'atl', title: 'Atlanta Party', event_date: '2027-01-09', venue: 'ATL Lounge', venue_address: '100 Peachtree St', primary_extracted: { venue: { city: 'Atlanta', state: 'GA' } } }),
  ]
  const resolve = cityResolver(list)
  const bucket = (id) => resolve(list.find(e => e.id === id)).city
  for (const id of ['det', 'det-partial', 'fh', 'red-twp', 'red-partial', 'tol']) assert.equal(bucket(id), 'Detroit', id + ' belongs to the Detroit landing')
  assert.equal(bucket('chi'), 'Chicago', 'Park Bar & Grill is Chicago even with no stored address')
  assert.equal(bucket('laurel'), 'Baltimore', 'Laurel, MD groups under Baltimore (owner, Dec 30)')
  assert.equal(bucket('cle-partial'), 'Cleveland', 'missing city filled from the same venue\'s known record')
  assert.equal(bucket('leam'), 'Detroit', 'Leamington (no state printed) groups under Detroit (owner, Dec 30)')
  assert.equal(bucket('atl'), 'Atlanta', 'city filled from the saved flyer extraction')

  const cities = availableCities(list, NOW).map(c => c.city)
  assert.equal(cities[0], 'Detroit')
  assert.equal(cities.includes('Toledo'), false, 'Toledo is not a separate picker city')
  assert.equal(cities.includes('Redford Twp.'), false, 'Redford Twp. is not a separate picker city')
  for (const c of ['Chicago', 'Cleveland', 'Atlanta']) assert.ok(cities.includes(c), c + ' appears in the picker from event data')

  const ids = (city) => new Set(buildCategoryLandingRows({ events: list, now: NOW, today: TODAY, city }).flatMap(r => [...(r.past || []), ...(r.upcoming || []), ...(r.venues || []).flatMap(v => [...(v.past || []), ...(v.upcoming || [])])]).map(e => e.id))
  const det = ids('Detroit')
  for (const id of ['det', 'det-partial', 'fh', 'red-twp', 'red-partial', 'tol']) assert.ok(det.has(id), id + ' shows on the Detroit landing')
  for (const id of ['chi', 'laurel', 'cle-full', 'cle-partial', 'atl']) assert.equal(det.has(id), false, id + ' must not leak into the Detroit landing')
  const chi = ids('Chicago')
  assert.ok(chi.has('chi'))
  assert.equal(chi.has('det'), false)
  assert.equal(chi.has('tol'), false)
  console.log('city scoping checks passed', cities.join(', '))
}

// Nearby-city grouping (owner, Dec 28 2026): Upper Darby -> Philadelphia, Cleveland Heights -> Cleveland,
// Silver Spring / Waldorf / Jessup -> Washington. Detroit grouping unchanged; Chicago and Grandville separate.
{
  const { canonicalPickerCity } = await import('./categoryLanding.js')
  const b = (venue_address) => eventCityBucket(ev({ venue_address }))
  assert.deepEqual(b('48 Garrett Rd, Upper Darby, PA'), { city: 'Philadelphia', state: 'PA' })
  assert.deepEqual(b('48 Garrett Rd, Upper Darby Township, PA 19082'), { city: 'Philadelphia', state: 'PA' })
  assert.deepEqual(b('1209 Vine St, Philadelphia, PA'), { city: 'Philadelphia', state: 'PA' })
  assert.deepEqual(b('2785 Euclid Heights Blvd, Cleveland Heights, OH 44106'), { city: 'Cleveland', state: 'OH' })
  assert.deepEqual(b('2456 Lakeside Avenue East, Cleveland, OH 44114'), { city: 'Cleveland', state: 'OH' })
  assert.deepEqual(b('8131 Georgia Ave, Silver Spring, MD'), { city: 'Washington', state: 'DC' })
  assert.deepEqual(b('2056 Crain Highway, Waldorf, MD 20601'), { city: 'Washington', state: 'DC' })
  assert.deepEqual(b('8844 Washington Blvd, Jessup, MD'), { city: 'Baltimore', state: 'MD' })
  assert.deepEqual(b('620 T Street Northwest, Washington, DC 20001'), { city: 'Washington', state: 'DC' })
  // Unchanged groupings
  assert.deepEqual(b('32523 Northwestern Hwy, Farmington Hills, MI 48334'), { city: 'Detroit', state: 'MI' })
  assert.deepEqual(b('27206 Grand River Ave, Redford Township, MI 48240'), { city: 'Detroit', state: 'MI' })
  assert.deepEqual(b('4216 Airport Highway, Toledo, OH'), { city: 'Detroit', state: 'MI' })
  assert.deepEqual(b('123 N Michigan Ave, Chicago, IL 60601'), { city: 'Chicago', state: 'IL' })
  assert.deepEqual(b('3055 Red Mill Avenue, Grandville, MI'), { city: 'Grand Rapids', state: 'MI' })
  // Same name in another state is not grouped
  assert.deepEqual(b('1 Main St, Silver Spring, PA'), { city: 'Silver Spring', state: 'PA' })

  const list = [
    ev({ id: 'g-det', event_date: '2027-01-02', venue_address: '15331 Fenkell Ave, Detroit, MI 48227' }),
    ev({ id: 'g-fh', event_date: '2027-01-02', venue_address: '32523 Northwestern Hwy, Farmington Hills, MI' }),
    ev({ id: 'g-chi', event_date: '2027-01-02', venue_address: '950 W Fulton St, Chicago, IL' }),
    ev({ id: 'g-phl', event_date: '2027-01-02', venue_address: '1209 Vine St, Philadelphia, PA' }),
    ev({ id: 'g-ud', event_date: '2027-01-23', venue: 'SA Lounge', venue_address: '48 Garrett Rd, Upper Darby, PA' }),
    ev({ id: 'g-cle', event_date: '2027-03-27', venue_address: '2456 Lakeside Avenue East, Cleveland, OH 44114' }),
    ev({ id: 'g-ch', event_date: '2027-01-30', venue: 'B Side Lounge', venue_address: '2785 Euclid Heights Blvd, Cleveland Heights, OH 44106' }),
    ev({ id: 'g-dc', event_date: '2027-01-09', venue_address: '1400 I Street Northwest, Washington, DC 20005' }),
    ev({ id: 'g-ss', event_date: '2027-01-09', venue_address: '8131 Georgia Ave, Silver Spring, MD' }),
    ev({ id: 'g-wal', event_date: '2027-01-02', venue_address: '2056 Crain Highway, Waldorf, MD 20601' }),
    ev({ id: 'g-jes', event_date: '2026-12-31', venue_address: '8844 Washington Blvd, Jessup, MD' }),
    ev({ id: 'g-gv', event_date: '2027-01-23', venue: 'The Ayo Place', venue_address: '3055 Red Mill Avenue, Grandville, MI' }),
  ]
  const cities = availableCities(list, NOW).map(c => c.city)
  for (const c of ['Upper Darby', 'Cleveland Heights', 'Silver Spring', 'Waldorf', 'Jessup']) assert.equal(cities.includes(c), false, c + ' is not a separate picker city')
  for (const c of ['Detroit', 'Chicago', 'Philadelphia', 'Cleveland', 'Washington', 'Grand Rapids']) assert.ok(cities.includes(c), c + ' appears in the picker')
  // Membership by the same city filter the landing rows use (rows themselves only show a date window).
  const { cityResolver: resolverG } = await import('./categoryLanding.js')
  const resolveG = resolverG(list)
  const ids = (city) => new Set(list.filter(e => matchesCity(e, city, resolveG)).map(e => e.id))
  const phl = ids('Philadelphia')
  assert.ok(phl.has('g-phl') && phl.has('g-ud'), 'Upper Darby shows under Philadelphia')
  const cle = ids('Cleveland')
  assert.ok(cle.has('g-cle') && cle.has('g-ch'), 'Cleveland Heights shows under Cleveland')
  const dc = ids('Washington')
  for (const id of ['g-dc', 'g-ss', 'g-wal']) assert.ok(dc.has(id), id + ' shows under Washington')
  assert.ok(ids('Baltimore').has('g-jes'), 'Jessup shows under Baltimore')
  assert.equal(dc.has('g-jes'), false, 'Jessup does not show under Washington')
  const det = ids('Detroit')
  assert.ok(det.has('g-det') && det.has('g-fh'))
  for (const id of ['g-chi', 'g-phl', 'g-ud', 'g-cle', 'g-ch', 'g-dc', 'g-ss', 'g-wal', 'g-jes', 'g-gv']) assert.equal(det.has(id), false, id + ' must not leak into Detroit')
  assert.equal(ids('Chicago').has('g-chi'), true)
  assert.equal(ids('Grandville').has('g-gv'), true)
  assert.equal(matchesCity(ev({ venue_address: '48 Garrett Rd, Upper Darby, PA' }), 'Philadelphia'), true)
  assert.equal(canonicalPickerCity('Upper Darby'), 'Philadelphia')
  assert.equal(canonicalPickerCity('Cleveland Heights'), 'Cleveland')
  assert.equal(canonicalPickerCity('Silver Spring'), 'Washington')
  assert.equal(canonicalPickerCity('Waldorf'), 'Washington')
  assert.equal(canonicalPickerCity('Jessup'), 'Baltimore')
  assert.equal(canonicalPickerCity('Grandville'), 'Grand Rapids')
  assert.equal(canonicalPickerCity('all'), 'all')
  console.log('nearby-city grouping checks passed', cities.join(', '))
}

// Owner, Dec 28 2026: this weekend starts Thursday. Monday Dec 28, 2026.
// This weekend = Thu Dec 31 - Sun Jan 3; last weekend = Thu Dec 24 - Sun Dec 27; next weekend = Thu Jan 7 - Sun Jan 10.
{
  const { landingRowLabel } = await import('./categoryLanding.js')
  const today = '2026-12-28'
  const now = new Date('2026-12-28T15:00:00Z')
  const wk = { id: 'weekend', kind: 'weekend', label: 'This weekend', past: [], upcoming: [] }
  assert.equal(landingRowLabel(wk, { event_date: '2026-12-31' }, today, now), 'This weekend', 'Thu Dec 31 is this weekend')
  assert.equal(landingRowLabel(wk, { event_date: '2027-01-02' }, today, now), 'This weekend', 'Sat Jan 2 is this weekend')
  assert.equal(landingRowLabel(wk, { event_date: '2027-01-03' }, today, now), 'This weekend', 'Sun Jan 3 is this weekend')
  assert.equal(landingRowLabel(wk, { event_date: '2026-12-26' }, today, now), 'Last weekend', 'Sat Dec 26 is last weekend')
  assert.equal(landingRowLabel(wk, { event_date: '2026-12-24' }, today, now), 'Last weekend', 'Thu Dec 24 starts last weekend')
  assert.equal(landingRowLabel(wk, { event_date: '2027-01-07' }, today, now), 'Next weekend', 'Thu Jan 7 starts next weekend')
  assert.equal(landingRowLabel(wk, { event_date: '2026-12-29' }, today, now), 'This week', 'Tue Dec 29 is during this week')
  assert.equal(landingRowLabel(wk, { event_date: '2026-12-28' }, today, now), 'This week', 'Mon Dec 28 is during this week')
  assert.equal(landingRowLabel(wk, { event_date: '2027-01-05' }, today, now), 'Next week', 'Tue Jan 5 is during next week')
  assert.equal(landingRowLabel(wk, { event_date: '2026-12-22' }, today, now), 'Last week', 'Tue Dec 22 is during last week')
  assert.equal(landingRowLabel(wk, { event_date: '2026-12-19' }, today, now), 'Last weekend', 'earlier weekend keeps Last weekend')
  assert.equal(landingRowLabel(wk, { event_date: '2027-01-15' }, today, now), 'Next weekend', 'later weekend keeps Next weekend')

  // A lot of during-the-week events: >= 3 Mon-Wed events in that week, and at least as many as its Thu-Sun events.
  const heavy = {
    id: 'weekend', kind: 'weekend', label: 'This weekend',
    past: [],
    upcoming: [
      { id: 'wd1', event_date: '2026-12-28' },
      { id: 'wd2', event_date: '2026-12-29' },
      { id: 'wd3', event_date: '2026-12-30' },
      { id: 'we1', event_date: '2026-12-31' },
      { id: 'we2', event_date: '2027-01-02' },
    ],
  }
  assert.equal(landingRowLabel(heavy, { id: 'we1', event_date: '2026-12-31' }, today, now), 'This week', 'weekday-heavy week reads This week')

  const notEnough = {
    ...heavy,
    upcoming: heavy.upcoming.filter(e => e.id !== 'wd3'),
  }
  assert.equal(landingRowLabel(notEnough, { id: 'we1', event_date: '2026-12-31' }, today, now), 'This weekend', 'two weekday events is not a lot')

  const weekendMore = {
    ...heavy,
    upcoming: [...heavy.upcoming, { id: 'we3', event_date: '2027-01-01' }, { id: 'we4', event_date: '2027-01-03' }],
  }
  assert.equal(landingRowLabel(weekendMore, { id: 'we1', event_date: '2026-12-31' }, today, now), 'This weekend', 'weekday events fewer than weekend events is not a lot')

  // Focus opens on Thursday of this weekend.
  const focusEvents = [
    ev({ id: 'f-prev', title: 'Last Weekend Party', event_date: '2026-12-26' }),
    ev({ id: 'f-thu', title: 'NYE Thursday', event_date: '2026-12-31' }),
    ev({ id: 'f-fri', title: 'Friday Party', event_date: '2027-01-01' }),
    ev({ id: 'f-next', title: 'Next Weekend Party', event_date: '2027-01-08' }),
  ]
  const fr = buildCategoryLandingRows({ events: focusEvents, now, today, city: 'Detroit' })
  const fwk = fr.find(r => r.id === 'weekend')
  const fcombined = [...fwk.past, ...fwk.upcoming]
  assert.equal(fcombined[fwk.focusIndex]?.id, 'f-thu', 'opening focus is Thursday Dec 31, the start of this weekend')
  console.log('thursday weekend label checks passed')
}

// Landing card city (date line "Thu, Dec 31 · 8PM · Detroit").
{
  const { cityResolver, eventDisplayCity } = await import('./categoryLanding.js')
  const list = [
    { id: 'c1', title: 'A', venue: 'Club Caribbean', venue_address: '15331 FENKELL AVE, DETROIT, MI 48227' },
    { id: 'c2', title: 'B', venue: 'NUH APOLOGY LOUNGE', venue_address: '4216 Airport Highway, Toledo, OH' },
    { id: 'c3', title: 'C', venue: 'Caribbean Chill & Grill', venue_address: '27206 Grand River Ave., Redford Twp., MI' },
    { id: 'c4', title: 'D', venue: 'KOLA', venue_address: '32523 Northwestern Hwy, Farmington Hills, MI' },
    { id: 'c5', title: 'E', venue: 'Masada', venue_address: '', primary_extracted: { venue: { city: 'CHICAGO' } } },
    { id: 'c6', title: 'First Fridays Reggae Night', venue: 'THE PARK BAR & GRILL', venue_address: null },
    { id: 'c7', title: 'Leslie', venue: 'Club Caribbean', venue_id: 'v1', venue_address: '15331 Fenkell Ave' },
    { id: 'c8', title: 'Club Caribbean night', venue: 'Club Caribbean', venue_id: 'v1', venue_address: '15331 Fenkell Ave, Detroit, MI' },
    { id: 'c9', title: 'Mystery night', venue: 'Unknown Hall', venue_address: '12 Nowhere Rd' },
  ]
  const resolve = cityResolver(list)
  assert.equal(eventDisplayCity(list[0], resolve), 'Detroit')
  assert.equal(eventDisplayCity(list[1], resolve), 'Toledo', 'own city, not the Detroit picker bucket')
  assert.equal(eventDisplayCity(list[2], resolve), 'Redford Township', 'Twp spelled out')
  assert.equal(eventDisplayCity(list[3], resolve), 'Farmington Hills', 'own city, not the Detroit picker bucket')
  assert.equal(eventDisplayCity(list[4], resolve), 'Chicago', 'city from the saved flyer extraction')
  assert.equal(eventDisplayCity(list[5], resolve), 'Chicago', 'owner-placed venue')
  assert.equal(eventDisplayCity(list[6], resolve), 'Detroit', 'filled from another event at the same venue')
  assert.equal(eventDisplayCity(list[8], resolve), '', 'no known city -> empty, never Unknown or the Detroit default')
  assert.equal(eventDisplayCity({ id: 's', venue_address: '123 Main St' }), '', 'a bare street is not a city')
  console.log('landing card city checks passed')
}

// Metro grouping (Dec 29 2026): each suburb drives the picker and its metro view.
{
  const { canonicalPickerCity, parseCityParam, cityResolver } = await import('./categoryLanding.js')
  const groups = [
    ['Baltimore', 'MD', 'MD', ['Parkville','Randallstown','Towson','Owings Mills','Catonsville','Jessup','Columbia','Glen Burnie','Pikesville','Essex','Dundalk','Ellicott City']],
    ['Washington', 'DC', 'MD', ['Takoma Park','Silver Spring','Hyattsville','College Park','Bowie','Largo','Landover','Upper Marlboro','Oxon Hill','Bethesda']],
    ['Washington', 'DC', 'VA', ['Arlington','Alexandria']],
    ['Grand Rapids', 'MI', 'MI', ['Grandville','Wyoming','Kentwood']],
  ]
  for (const [metro, metroState, state, suburbs] of groups) {
    for (const suburb of suburbs) {
      const e = ev({ event_date: '2027-01-02', venue: 'Metro Test Venue', venue_address: '100 Main St, ' + suburb + ', ' + state + ' 20000' })
      assert.deepEqual(eventCityBucket(e), { city: metro, state: metroState }, suburb)
      assert.deepEqual(availableCities([e], NOW).map(c => c.city), ['Detroit', metro], suburb + ' picker')
      assert.equal(matchesCity(e, metro, cityResolver([e])), true, suburb)
      assert.equal(matchesCity(e, 'Detroit'), false, suburb + ' not Detroit')
      assert.equal(canonicalPickerCity(suburb), metro, suburb)
      assert.equal(parseCityParam(suburb + ', ' + state), metro, suburb)
    }
  }
  for (const [city, state] of [['Ann Arbor','MI'],['Lansing','MI'],['Cleveland','OH'],['Philadelphia','PA'],['Chicago','IL'],['South Euclid','OH'],['Parkville','MO'],['Columbia','SC'],['Arlington','TX'],['Wyoming','OH']]) {
    assert.deepEqual(eventCityBucket(ev({ venue_address: '100 Main St, ' + city + ', ' + state })), { city, state }, city + ', ' + state)
  }
  console.log('metro grouping checks passed')
}
