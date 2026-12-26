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
  assert.ok(r.past.length >= 1, r.label + ' should have at least one past event for left peek / scroll-back')
}
// NYE past event is the previous NYE event
const nyeRow = rows.find(r => r.label === "New Year's Eve")
assert.equal(nyeRow.past.at(-1).id, 'p-nye25')
// Dancehall past event is Bashment Party
const dhRow = rows.find(r => r.label === 'Dancehall')
assert.equal(dhRow.past.at(-1).id, 'p-bash')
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
