import assert from 'node:assert'
import { addDays } from './eventTime.js'
import { normalizeFilter, applyFilter, facetOptions, matchesFilter, weekendRange, activeChips, removeChip, toggleId, validateFilter,
  cityLabel, presetRange, presetFilter, PRESETS, toggleSelected, selectAll, roundupWeekend, nextBatch, moveItem, postKind, platformProblem, MAX_SET } from './adminShareFilters.js'
import { buildCaption, printedTicketLine } from './adminShareCaption.js'
import { zipStore, crc32 } from './zip.js'
import { slideLayout } from './adminShareSlides.js'
import { explainError, parseErrorCode, publicSlideUrl } from './adminShareErrors.js'

const C = (id, date, venue, promoters = [], djs = []) => ({ id, title: id.toUpperCase(), event_date: date, venue_id: venue && `v-${venue}`, venue,
  promoters: promoters.map(p => ({ id: `p-${p}`, name: p })), entertainers: djs.map(d => ({ id: `d-${d}`, name: d })) })
const cards = [
  C('a', '2026-12-11', 'Club Caribbean', ['HES'], ['Pressure', 'Chike']),
  C('b', '2026-12-12', 'Club Caribbean', ['Tropix'], ['Pressure']),
  C('c', '2026-12-12', 'Leland', ['HES'], ['Yung D']),
  C('d', '2026-12-19', 'Leland', [], ['Chike']),
  C('e', '2026-12-01', 'Leland', ['HES'], ['Pressure']), // past
  C('f', '2026-12-13', null, ['HES'], []),
]
const today = '2026-12-05'
const ids = (f) => applyFilter(cards, f, today).map(c => c.id)

// No filter: today onward (past e dropped), date then title.
assert.deepEqual(ids({}), ['a', 'b', 'c', 'f', 'd'])
// OR within a dimension.
assert.deepEqual(ids({ venue_ids: ['v-Club Caribbean', 'v-Leland'] }), ['a', 'b', 'c', 'd'])
// AND across dimensions: Club Caribbean AND promoter HES -> only a.
assert.deepEqual(ids({ venue_ids: ['v-Club Caribbean'], promoter_ids: ['p-HES'] }), ['a'])
// AND across three: HES AND (Pressure OR Yung D) AND Leland -> c.
assert.deepEqual(ids({ venue_ids: ['v-Leland'], promoter_ids: ['p-HES'], dj_ids: ['d-Pressure', 'd-Yung D'] }), ['c'])
// Dates inclusive, combined with a DJ.
assert.deepEqual(ids({ dj_ids: ['d-Chike'], date_from: '2026-12-11', date_to: '2026-12-11' }), ['a'])
assert.deepEqual(ids({ date_from: '2026-12-12', date_to: '2026-12-13' }), ['b', 'c', 'f'])
// An explicit past start date shows past events.
assert.deepEqual(ids({ date_from: '2026-12-01', date_to: '2026-12-01' }), ['e'])
// An event with no venue never matches a venue filter.
assert.equal(matchesFilter(cards[5], { venue_ids: ['v-Leland'] }, today), false)
assert.equal(validateFilter({ date_from: '2026-12-13', date_to: '2026-12-12' }), 'The start date is after the end date.')
assert.equal(validateFilter({ date_from: '2026-12-12', date_to: '2026-12-12' }), '')

// Facets: counts on a dimension respect the OTHER filters only.
const fo = facetOptions(cards, { venue_ids: ['v-Leland'] }, today)
assert.deepEqual(fo.venues.map(v => [v.name, v.count]), [['Club Caribbean', 2], ['Leland', 2]]) // own filter skipped
assert.deepEqual(fo.djs.map(v => [v.name, v.count]), [['Chike', 1], ['Yung D', 1]]) // Leland only
assert.deepEqual(fo.promoters.map(v => [v.name, v.count]), [['HES', 1]])

// Weekend chips: Thu–Sun. Sat Dec 5 -> this weekend = today..Sun 6; next = Thu 10..Sun 13.
assert.deepEqual(weekendRange('2026-12-05', 'this'), { date_from: '2026-12-05', date_to: '2026-12-06' })
assert.deepEqual(weekendRange('2026-12-05', 'next'), { date_from: '2026-12-10', date_to: '2026-12-13' })
assert.deepEqual(weekendRange('2026-12-08', 'this'), { date_from: '2026-12-10', date_to: '2026-12-13' }) // Tue
assert.deepEqual(weekendRange('2026-12-03', 'this'), { date_from: '2026-12-03', date_to: '2026-12-06' }) // Thu
assert.deepEqual(weekendRange('2026-12-04', 'this'), { date_from: '2026-12-04', date_to: '2026-12-06' }) // Fri, starts today
assert.deepEqual(weekendRange('2026-12-02', 'this'), { date_from: '2026-12-03', date_to: '2026-12-06' }) // Wed
assert.deepEqual(weekendRange('2026-12-06', 'this'), { date_from: '2026-12-06', date_to: '2026-12-06' }) // Sun
assert.deepEqual(weekendRange('2026-12-06', 'next'), { date_from: '2026-12-10', date_to: '2026-12-13' })

// Presets (Detroit dates): Today, This weekend (Thu–Sun, same window as the Tuesday roundup), Next month (next 30 days).
assert.deepEqual(PRESETS.map(p => p.key), ['today', 'weekend', 'month', 'custom'])
assert.deepEqual(presetRange('2026-12-10', 'today'), { date_from: '2026-12-10', date_to: '2026-12-10' })
assert.deepEqual(presetRange('2026-12-10', 'weekend'), { date_from: '2026-12-10', date_to: '2026-12-13' }) // Thu
assert.deepEqual(presetRange('2026-12-12', 'weekend'), { date_from: '2026-12-12', date_to: '2026-12-13' }) // Sat: the rest of it
assert.deepEqual(presetRange('2026-12-08', 'weekend'), { date_from: '2026-12-10', date_to: '2026-12-13' }) // Tue
for (const t of ['2026-12-08', '2026-12-09', '2026-12-10']) { // Tue..Thu: same window as the roundup
  const w = roundupWeekend(t), r = presetRange(t, 'weekend')
  assert.equal(r.date_from, w.weekend_start); assert.equal(r.date_to, addDays(w.weekend_start, 3))
}
assert.deepEqual(presetRange('2026-12-10', 'month'), { date_from: '2026-12-10', date_to: '2027-01-09' })
assert.deepEqual(presetRange('2026-12-31', 'month'), { date_from: '2026-12-31', date_to: '2027-01-30' }) // across the year
assert.deepEqual(presetRange('2026-12-10', 'custom'), { date_from: '', date_to: '' })
assert.deepEqual(presetFilter('2026-12-10', 'month'), { venue_ids: [], promoter_ids: [], dj_ids: [], cities: [], date_from: '2026-12-10', date_to: '2027-01-09' })
assert.equal(validateFilter(presetFilter('2026-12-10', 'month')), '')

// Chips: removable, one per id, dates as one chip with the quick label.
let f = toggleId(toggleId({}, 'venue_ids', 'v-Leland'), 'dj_ids', 'd-Chike')
f = { ...f, ...weekendRange(today, 'next') }
const names = new Map([['v-Leland', 'Leland'], ['d-Chike', 'Chike']])
const chips = activeChips(f, names, { today })
assert.deepEqual(chips.map(c => c.label), ['Leland', 'Chike', 'Next weekend'])
assert.equal(activeChips({ date_from: '2026-10-01', date_to: '2026-12-31' })[0].label, 'Oct 1 – Dec 31')
assert.equal(activeChips({ date_to: '2026-12-31' })[0].label, 'Until Dec 31')
f = removeChip(f, chips[0]); assert.deepEqual(f.venue_ids, [])
f = removeChip(f, chips[2]); assert.equal(f.date_from, ''); assert.deepEqual(f.dj_ids, ['d-Chike'])
assert.deepEqual(toggleId(f, 'dj_ids', 'd-Chike').dj_ids, [])

// Selection is capped at 10: the 11th tap is blocked, select-all keeps the overflow for a second set.
const many = Array.from({ length: 23 }, (_, i) => `e${i}`)
let sel = many.slice(0, 10)
assert.deepEqual(toggleSelected(sel, 'e10'), { selected: sel, blocked: true })
assert.equal(toggleSelected(sel, 'e3').selected.length, 9)
const all = selectAll(['e5'], many)
assert.equal(all.selected.length, MAX_SET); assert.equal(all.selected[0], 'e5')
assert.deepEqual(all.rest, many.filter(x => !all.selected.includes(x)))
assert.equal(all.rest.length, 13)
const b2 = nextBatch(all.rest)
assert.equal(b2.selected.length, 10); assert.equal(b2.rest.length, 3)
assert.deepEqual(nextBatch(b2.rest), { selected: b2.rest, rest: [] })
assert.deepEqual(selectAll([], ['x', 'y']), { selected: ['x', 'y'], rest: [] })

assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd'])
assert.deepEqual(moveItem(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b'])
assert.deepEqual(moveItem(['a', 'b'], 0, 5), ['a', 'b'])
assert.equal(postKind('instagram', 1), 'photo'); assert.equal(postKind('instagram', 4), 'carousel'); assert.equal(postKind('facebook', 4), 'album')
assert.equal(platformProblem([], 3), 'Pick Facebook, Instagram or both.')
assert.match(platformProblem(['instagram'], 12), /up to 10/)
assert.equal(platformProblem(['instagram', 'facebook'], 10), '')

// Caption: flyer fields only, ticket_price_raw verbatim, no invented or appended "Free", hashtags off by default.
const ev1 = { id: 'x1', title: 'Best of the Best', event_date: '2026-12-12', start_time: '21:00', end_time: '02:00', venue: 'Club Caribbean', city: 'Detroit',
  entertainers: [{ id: 'd1', name: 'DJ Pressure' }], promoters: [{ id: 'p1', name: 'High Energy Sound' }], ticket_pricing_tiers: [{ name: 'Early', price: 10 }, { name: '', price: 20 }] }
const ev2 = { id: 'x2', title: 'Slow Whine', event_date: '2026-12-13', venue: '', entertainers: [], promoters: [], ticket_price: 0, ticket_price_raw: '' }
const cap = buildCaption([ev1, ev2], { origin: 'https://he.test', now: new Date('2026-12-05T12:00:00Z') })
assert.equal(cap, '✨ Best of the Best\n📅 Sat, Dec 12 at 9 PM – 2 AM\n📍 Club Caribbean, Detroit\n🎧 DJ Pressure\n🎤 High Energy Sound\n🎟️ Early $10 · $20\n🔗 https://he.test/e/x1\n\n✨ Slow Whine\n📅 Sun, Dec 13\n🔗 https://he.test/e/x2\n\nSee you there! 🎉')
assert.ok(!/free/i.test(cap))
assert.equal(printedTicketLine({ ticket_pricing_tiers: [{ name: 'RSVP', price: 0 }] }), 'RSVP')
assert.equal(printedTicketLine({ ticket_price_raw: 'FREE BEFORE 10PM', ticket_pricing_tiers: [{ name: 'RSVP', price: 0 }] }), 'FREE BEFORE 10PM')
assert.equal(printedTicketLine({ ticket_pricing_tiers: [{ name: 'General Admission', price: 0, quantity: 100 }] }), '')
assert.equal(printedTicketLine({ ticket_price: 0, ticket_price_raw: 'FREE before 11' }), 'FREE before 11')
assert.ok(!/\(Free\)/.test(printedTicketLine({ ticket_pricing_tiers: [{ name: 'RSVP', price: 0 }] })))
assert.ok(buildCaption([ev1], { includeHashtags: true }).endsWith('#DetroitNightlife #ClubCaribbean #DJPressure #HighEnergySound'))
assert.ok(!buildCaption([ev1]).includes('#'), 'hashtags off by default')

// Error mapping: 409 and 422 codes, plus a rejected slide URL.
assert.equal(parseErrorCode('needs_review: hash drifted', 409), 'needs_review')
assert.equal(parseErrorCode('', 409), 'conflict')
assert.equal(parseErrorCode('', 422), 'no_flyer')
assert.match(explainError('needs_review'), /changed since this was drafted/)
assert.match(explainError('not_ready'), /Approve the roundup/)
assert.match(explainError('no_flyer'), /no flyer/)
assert.match(explainError('event_not_shareable'), /can’t be shared/)
assert.match(explainError('conflict', '', 409), /already/)
assert.equal(publicSlideUrl('https://pub.r2.dev/social/slides/a/ab-feed.jpg'), 'https://pub.r2.dev/social/slides/a/ab-feed.jpg')
assert.equal(publicSlideUrl('/api/social/slide?event_id=a&size=feed'), null)
assert.equal(publicSlideUrl(''), null)

// ZIP: valid signatures and CRC.
assert.equal(crc32(new TextEncoder().encode('hello')), 0x3610a686)
const z = zipStore([{ name: 'a.txt', data: 'hello' }, { name: 'b.bin', data: new Uint8Array([1, 2, 3]) }])
const dv = new DataView(z.buffer)
assert.equal(dv.getUint32(0, true), 0x04034b50)
assert.equal(dv.getUint32(z.length - 22, true), 0x06054b50)
assert.equal(dv.getUint16(z.length - 12, true), 2)

// Slides never crop or enlarge.
assert.deepEqual(slideLayout(1080, 1350), { x: 0, y: 0, w: 1080, h: 1350, scale: 1 })
const tall = slideLayout(1080, 1920); assert.equal(tall.h, 1350); assert.ok(tall.w < 1080)
const small = slideLayout(500, 500); assert.equal(small.w, 500); assert.equal(small.scale, 1)
// Roundup window is Thu–Sun (weekend_end = start + 3).
assert.deepEqual(roundupWeekend('2026-12-08'), { weekend_start: '2026-12-10', weekend_end: '2026-12-13', tuesday: '2026-12-08' })
assert.deepEqual(roundupWeekend('2026-12-05'), { weekend_start: '2026-12-03', weekend_end: '2026-12-06', tuesday: '2026-12-01' })
assert.equal(roundupWeekend('2026-12-07').weekend_start, '2026-12-03') // Monday still shows last Tuesday's weekend
console.log('adminShareFilters ok')

// ---- Cities (metro slugs) ----
const M = (id, date, slug, name) => ({ ...C(id, date, 'V'), metro_slug: slug, metro_name: name })
const mcards = [
  M('d1', '2026-12-31', 'detroit', 'Detroit'),
  M('d2', '2026-12-31', 'detroit', 'Detroit'), // Toledo / Redford grouped under Detroit by the server
  M('c1', '2026-12-31', 'chicago', 'Chicago'),
  M('b1', '2027-01-02', 'baltimore', 'Baltimore'),
  M('w1', '2027-01-02', 'washington-dc', 'Washington'),
]
const mids = (f) => applyFilter(mcards, f, '2026-12-31').map(c => c.id)
assert.deepEqual(mids({}), ['c1', 'd1', 'd2', 'b1', 'w1'])
assert.deepEqual(mids({ cities: [] }), ['c1', 'd1', 'd2', 'b1', 'w1'])
assert.deepEqual(mids({ cities: ['detroit'] }), ['d1', 'd2'])
assert.deepEqual(mids({ cities: ['chicago', 'baltimore'] }), ['c1', 'b1'])
assert.deepEqual(mids({ cities: ['Detroit'] }), ['d1', 'd2'])
assert.deepEqual(normalizeFilter({}).cities, [])
assert.deepEqual(normalizeFilter({ cities: ['detroit', 'detroit'] }).cities, ['detroit'])
const mf = facetOptions(mcards, {}, '2026-12-31')
assert.deepEqual(mf.cities.map(o => o.id).sort(), ['baltimore', 'chicago', 'detroit', 'washington-dc'])
assert.equal(mf.cities.find(o => o.id === 'detroit').count, 2)
const cityChips = activeChips({ cities: ['detroit', 'washington-dc'] }, new Map([['detroit', 'Detroit']]))
assert.deepEqual(cityChips.map(c => [c.key, c.label, c.group]), [['cities', 'Detroit', 'Cities'], ['cities', 'Washington, DC', 'Cities']])
assert.deepEqual(removeChip({ cities: ['detroit', 'chicago'] }, { key: 'cities', id: 'detroit' }).cities, ['chicago'])
assert.deepEqual(toggleId({ cities: ['detroit'] }, 'cities', 'chicago').cities, ['detroit', 'chicago'])
assert.equal(cityLabel({ cities: ['detroit', 'chicago'] }, new Map([['detroit', 'Detroit'], ['chicago', 'Chicago']])), 'Detroit & Chicago')
assert.equal(cityLabel({ cities: ['washington-dc'] }), 'Washington, DC')
assert.equal(cityLabel({}), '')
assert.deepEqual(presetFilter('2026-12-31', 'weekend').cities, [])
console.log('adminShareFilters cities ok')
