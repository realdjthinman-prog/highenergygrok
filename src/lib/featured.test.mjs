// Featured events: day counting, caps / rotation, pin insertion, the opening card and the ?focus= exception, headings with pins.
import assert from 'node:assert/strict'
import { featureDays, featureQuote, rangeProblem, defaultRange, rotatePick, insertPins, openingIndex, realIndexOf, slideKey, tabsWithPins,
  calendarFeatured, SWIPER_CAP, CALENDAR_DAY_CAP, FEATURED_TAB_ID, detroitToday } from './featured.js'
import { sortChronological, initialIndex } from './eventTime.js'
import { buildTabs } from './timelineTabs.js'
import { headingNeighbors } from './headingNav.js'

// ---- day counting: whole Detroit calendar days, both ends included, no partial days ----
assert.equal(featureDays('2026-12-18', '2026-12-20'), 3)            // Fri..Sun = 3
assert.equal(featureDays('2026-12-14', '2026-12-14'), 1)            // one day
assert.equal(featureDays('2026-12-31', '2027-01-01'), 2)            // across a year
assert.equal(featureDays('2027-03-13', '2027-03-15'), 3)            // across the DST change (Mar 14, 2027): still whole days
assert.equal(featureDays('2026-11-01', '2026-11-02'), 2)            // DST end
assert.equal(featureDays('2026-12-20', '2026-12-18'), 0)            // backwards = invalid
assert.equal(featureDays('', '2026-12-18'), 0)
assert.equal(featureDays('2026-12-1', '2026-12-18'), 0)
assert.deepEqual(featureQuote('2026-12-18', '2026-12-20', 0), { days: 3, pricePerDayCents: 0, totalCents: 0, free: true })
assert.deepEqual(featureQuote('2026-12-18', '2026-12-20', 1000), { days: 3, pricePerDayCents: 1000, totalCents: 3000, free: false })
assert.equal(featureQuote('2026-12-18', '2026-12-20', -5).totalCents, 0)
// buying in the afternoon still counts today as a full day: the day is the Detroit calendar date, not hours left
assert.equal(detroitToday(new Date('2026-12-14T21:30:00Z')), '2026-12-14')   // 4:30 PM Detroit
assert.equal(detroitToday(new Date('2026-12-15T04:30:00Z')), '2026-12-14')   // 11:30 PM Detroit, still the 14th
assert.equal(detroitToday(new Date('2026-12-15T05:30:00Z')), '2026-12-15')   // 00:30 Detroit
// range rules
assert.equal(rangeProblem('2026-12-14', '2026-12-16', { today: '2026-12-14', eventLastDay: '2026-12-20' }), '')
assert.match(rangeProblem('2026-12-13', '2026-12-16', { today: '2026-12-14' }), /past/)
assert.match(rangeProblem('2026-12-14', '2026-12-21', { today: '2026-12-14', eventLastDay: '2026-12-20' }), /after the event/)
assert.match(rangeProblem('2026-12-16', '2026-12-14', { today: '2026-12-14' }), /before/)
assert.match(rangeProblem('2026-12-14', '2027-03-01', { today: '2026-12-14' }), /60 days/)
assert.deepEqual(defaultRange('2026-12-14', '2026-12-19', '2026-12-20'), { first: '2026-12-19', last: '2026-12-20' })
assert.deepEqual(defaultRange('2026-12-14', '2026-12-01', '2026-12-14'), { first: '2026-12-14', last: '2026-12-14' })

// ---- caps and rotation ----
assert.deepEqual(rotatePick(['b', 'a'], 2, 0.3), ['a', 'b'])                    // under the cap: all of them
const many = ['e1', 'e2', 'e3', 'e4', 'e5']
const pick = (s) => rotatePick(many, SWIPER_CAP, s)
assert.equal(pick(0.1).length, 2)
assert.deepEqual(pick(0.1), pick(0.1))                                          // stable for one seed (one app open)
assert.deepEqual(rotatePick([...many].reverse(), 2, 0.1), pick(0.1))            // input order does not matter
const seen = new Set(); for (let i = 0; i < 200; i++) pick(i / 200).forEach(x => seen.add(x))
assert.equal(seen.size, many.length)                                            // every featured event gets its turn
const counts = Object.fromEntries(many.map(x => [x, 0])); for (let i = 0; i < 1000; i++) pick((i + 0.5) / 1000).forEach(x => counts[x]++)
for (const x of many) assert.ok(counts[x] > 250 && counts[x] < 550, `fair share for ${x}: ${counts[x]}`)
const day = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }]
assert.equal(calendarFeatured(day, new Set(['a', 'b', 'c', 'd', 'e']), { seed: 0.4 }).size, CALENDAR_DAY_CAP)
assert.deepEqual([...calendarFeatured(day, ['b', 'x'])], ['b'])
assert.equal(calendarFeatured(day, new Set()).size, 0)

// ---- pins: copies just before today's card, originals untouched ----
const now = new Date('2026-12-03T17:00:00Z') // Thu 12:00 PM Detroit
const E = (id, date, start = '22:00', end = '02:00') => ({ id, event_date: date, start_time: start, end_time: end, event_tz: 'America/Detroit' })
const ev = sortChronological([E('p1', '2026-11-27'), E('p2', '2026-12-02'), E('t1', '2026-12-03', '21:00'), E('f1', '2026-12-05'), E('f2', '2026-12-10'), E('f3', '2026-12-18'), E('z', '2027-01-02')], now)
const home0 = initialIndex(ev, now)
assert.equal(ev[home0].id, 't1')
// nothing featured: list and opening card unchanged
const none = insertPins(ev, new Set(), { now })
assert.equal(none.list, ev); assert.equal(none.pinCount, 0)
assert.equal(openingIndex(none.list, { now }), home0)
// one featured
const one = insertPins(ev, new Set(['f2']), { now })
assert.equal(one.pinCount, 1); assert.equal(one.pinStart, home0)
assert.equal(one.list.length, ev.length + 1)
assert.equal(one.list[home0].id, 'f2'); assert.equal(one.list[home0].__pin, true)
assert.equal(one.list[home0 + 1].id, 't1')                                      // today's card right after the pin
assert.equal(one.list.filter(e => e.id === 'f2').length, 2)                     // still in its normal date spot too
assert.equal(one.list.filter(e => e.id === 'f2' && !e.__pin).length, 1)
assert.deepEqual(one.list.filter(e => !e.__pin).map(e => e.id), ev.map(e => e.id)) // nothing hidden or reordered
assert.equal(ev.some(e => e.__pin), false)                                      // the input list is not mutated
assert.equal(openingIndex(one.list, { now }), home0)                            // opens on the first pin
// over the cap: 2 pins, in date order, rotating
const three = insertPins(ev, new Set(['f1', 'f2', 'f3']), { now, seed: 0.2 })
assert.equal(three.pinCount, SWIPER_CAP)
const pins = three.list.filter(e => e.__pin)
assert.equal(pins.length, 2)
assert.ok(pins[0].event_date <= pins[1].event_date)
assert.equal(three.list[three.pinStart + 2].id, 't1')
// past featured events are never pinned
assert.equal(insertPins(ev, new Set(['p2']), { now }).pinCount, 0)
// keys: a pin and its original never share a React key
assert.equal(slideKey(one.list[home0]), 'pin-f2'); assert.equal(slideKey(ev[0]), 'p1')
assert.equal(new Set(one.list.map(slideKey)).size, one.list.length)

// ---- the ?focus= exception: a shared link opens its own event, never the pin copy ----
assert.equal(one.list[openingIndex(one.list, { focusId: 'f2', now })].__pin, undefined)
assert.equal(one.list[openingIndex(one.list, { focusId: 'f2', now })].id, 'f2')
assert.equal(one.list[openingIndex(one.list, { focusId: 'p1', now })].id, 'p1')
assert.equal(openingIndex(one.list, { focusId: 'missing', now }), home0)        // unknown id: falls back to the first pin
assert.equal(one.list[realIndexOf(one.list, 'f2')].__pin, undefined)            // search jumps go to the real card

// ---- headings: the pins get their own "featured" heading; the others keep their cards ----
const tabs = tabsWithPins(buildTabs(ev, now), one.pinStart, one.pinCount)
const fh = headingNeighbors(tabs, home0)
assert.equal(fh.current?.id, FEATURED_TAB_ID)
assert.equal(headingNeighbors(tabs, home0 + 1).current?.label, 'Tonight')       // swipe on: back to the normal date heading
assert.equal(fh.next?.first, home0 + 1)
assert.equal(one.list[fh.prev.first].id, 'p2')
const all = tabs.flatMap(t => t.items).sort((a, b) => a - b)
assert.deepEqual(all, [...new Set(all)])                                        // no card in two headings
assert.ok(tabs.filter(t => t.id !== 'upcoming').every(t => t.items.every(i => i >= 0 && i < one.list.length)))
assert.equal(tabsWithPins(buildTabs(ev, now), -1, 0).length, buildTabs(ev, now).length)

console.log('featured tests passed')
