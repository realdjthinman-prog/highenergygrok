import assert from 'node:assert/strict'
import { dow, weekStart, weekOf, shiftWeek, shortRange, presets, sameRange, inRange, pickRangeDay, groupByDay, countIn, calendarScope, firstUpcomingDay, daysBetweenMonths, weekStartsBetweenMonths, lastOfMonth } from './calendarRange.js'
import { eventsByDay, applyFilters, filterOptions } from './calendarData.js'

// ---- week math: Sunday first, across month and year edges
assert.equal(dow('2026-03-22'), 0) // a Sunday
assert.equal(weekStart('2026-03-27'), '2026-03-22')
assert.equal(weekStart('2026-03-22'), '2026-03-22')
assert.deepEqual(weekOf('2026-03-28'), ['2026-03-22', '2026-03-23', '2026-03-24', '2026-03-25', '2026-03-26', '2026-03-27', '2026-03-28'])
assert.deepEqual(weekOf('2026-12-31'), ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
assert.equal(weekOf('2026-03-01')[0], '2026-03-01')
assert.equal(shiftWeek('2026-03-27', 1), '2026-04-03')
assert.equal(shiftWeek('2026-03-02', -1), '2026-02-23')
assert.equal(lastOfMonth('2028-02'), '2028-02-29')
assert.equal(lastOfMonth('2027-02'), '2027-02-28')

// ---- labels
assert.equal(shortRange('2026-03-22', '2026-03-28'), 'Mar 22 – 28')
assert.equal(shortRange('2026-03-29', '2026-04-04'), 'Mar 29 – Apr 4')
assert.equal(shortRange('2026-03-05', '2026-03-05'), 'Mar 5')
assert.equal(shortRange('2026-03-05', null), 'Mar 5')

// ---- presets
const p = presets('2026-03-24') // a Tuesday
assert.deepEqual(p.upcoming, { start: '2026-03-24', end: null })
assert.deepEqual(p.week, { start: '2026-03-22', end: '2026-03-28' }) // Sunday to Saturday
assert.deepEqual(p.month, { start: '2026-03-01', end: '2026-03-31' })
assert.deepEqual(presets('2028-02-10').month, { start: '2028-02-01', end: '2028-02-29' })
assert.deepEqual(presets('2026-03-22').week, { start: '2026-03-22', end: '2026-03-28' }) // today = Sunday
assert.deepEqual(presets('2026-03-28').week, { start: '2026-03-22', end: '2026-03-28' }) // today = Saturday
assert.ok(sameRange(p.upcoming, { start: '2026-03-24', end: null }))
assert.ok(!sameRange(p.upcoming, p.week))
assert.ok(!sameRange(null, p.week))

// ---- inRange (open end = upcoming)
assert.ok(inRange('2026-03-22', p.week) && inRange('2026-03-28', p.week))
assert.ok(!inRange('2026-03-21', p.week) && !inRange('2026-03-29', p.week))
assert.ok(inRange('2030-01-01', p.upcoming) && !inRange('2026-03-23', p.upcoming))
assert.ok(!inRange('2026-03-23', null))

// ---- range picker taps
let s = pickRangeDay({ range: null, pickingEnd: false }, '2026-03-14')
assert.deepEqual(s, { range: { start: '2026-03-14', end: '2026-03-14' }, pickingEnd: true })
s = pickRangeDay(s, '2026-03-28')
assert.deepEqual(s, { range: { start: '2026-03-14', end: '2026-03-28' }, pickingEnd: false })
s = pickRangeDay(s, '2026-04-02') // third tap starts over
assert.deepEqual(s, { range: { start: '2026-04-02', end: '2026-04-02' }, pickingEnd: true })
s = pickRangeDay(s, '2026-03-30') // an earlier end day swaps the ends
assert.deepEqual(s, { range: { start: '2026-03-30', end: '2026-04-02' }, pickingEnd: false })
s = pickRangeDay({ range: p.upcoming, pickingEnd: false }, '2025-12-31') // the picker may cover past dates
assert.deepEqual(s.range, { start: '2025-12-31', end: '2025-12-31' })
s = pickRangeDay({ range: { start: '2026-03-14', end: '2026-03-14' }, pickingEnd: true }, '2026-03-14') // same day twice = a one-day range
assert.deepEqual(s, { range: { start: '2026-03-14', end: '2026-03-14' }, pickingEnd: false })

// ---- grouped list
const evs = [
  { id: 'a', title: 'A', event_date: '2026-03-14', performers: 'Dj Traxtion, High Energy Sound' },
  { id: 'b', title: 'B', event_date: '2026-03-21', performers: 'High Energy Sound' },
  { id: 'c', title: 'C', event_date: '2026-03-21', performers: 'Dj Traxtion' },
  { id: 'd', title: 'D', event_date: '2026-04-02', performers: 'Dj Traxtion' },
  { id: 'e', title: 'E', event_date: '2026-04-11', end_date: '2026-04-12', performers: 'Dj Traxtion' }, // two days
  { id: 'f', title: 'F', event_date: '2026-06-06', performers: 'Mixology Sound' },
]
const g = groupByDay(evs, { start: '2026-03-15', end: null })
assert.deepEqual(g.map(x => x.day), ['2026-03-21', '2026-04-02', '2026-04-11', '2026-04-12', '2026-06-06'])
assert.deepEqual(g[0].events.map(e => e.id), ['b', 'c'])
assert.equal(countIn(g), 6) // the two-day event counts once per day it is on
assert.deepEqual(groupByDay(evs, { start: '2026-03-14', end: '2026-03-21' }).map(x => x.day), ['2026-03-14', '2026-03-21'])
assert.deepEqual(groupByDay(evs, { start: '2026-04-12', end: '2026-04-12' }).map(x => x.events[0].id), ['e'])
assert.deepEqual(groupByDay(evs, { start: '2027-01-01', end: null }), [])
assert.deepEqual(groupByDay([], { start: '2026-01-01', end: null }), [])
assert.deepEqual(groupByDay(null, { start: '2026-01-01', end: null }), [])

// ---- the filter bug: a DJ filter lists ALL their upcoming events, not just the selected day's
const today = '2026-03-24'
const dj = filterOptions(evs).dj.find(o => o.name === 'Dj Traxtion').key
const filtered = applyFilters(evs, { dj })
assert.deepEqual(eventsByDay(filtered).get(today) || [], []) // nothing on the selected day (what the old list showed)
const scope = calendarScope({ view: 'month', range: null, filtered: true, today })
assert.deepEqual(scope, { kind: 'range', start: today, end: null, auto: true })
assert.deepEqual(groupByDay(filtered, scope).map(x => x.day), ['2026-04-02', '2026-04-11', '2026-04-12']) // upcoming only: Mar 14 and 21 are past
assert.equal(countIn(groupByDay(filtered, scope)), 3)
assert.equal(firstUpcomingDay(evs, { dj }, today), '2026-04-02')
assert.equal(firstUpcomingDay(evs, { dj }, '2026-12-01'), null)
assert.equal(firstUpcomingDay(evs, {}, '2026-03-15'), '2026-03-21')
assert.equal(firstUpcomingDay([], {}, today), null)
// a chosen range may include past days
assert.deepEqual(groupByDay(filtered, { start: '2026-03-01', end: '2026-03-31' }).map(x => x.day), ['2026-03-14', '2026-03-21'])

// ---- scope choice
assert.equal(calendarScope({ view: 'month', range: null, filtered: false, today }), null)
assert.deepEqual(calendarScope({ view: 'week', range: null, filtered: true, today }), { kind: 'week' })
assert.deepEqual(calendarScope({ view: 'day', range: null, filtered: false, today }), { kind: 'day' })
assert.deepEqual(calendarScope({ view: 'month', range: p.week, filtered: true, today }), { kind: 'range', start: '2026-03-22', end: '2026-03-28' })
assert.deepEqual(calendarScope({ view: 'month', range: p.upcoming, filtered: false, today }), { kind: 'range', start: today, end: null })

// ---- carousel item lists
const days = daysBetweenMonths('2026-02', '2026-03')
assert.equal(days.length, 28 + 31)
assert.equal(days[0], '2026-02-01'); assert.equal(days.at(-1), '2026-03-31')
const weeks = weekStartsBetweenMonths('2026-03', '2026-03')
assert.equal(weeks[0], '2026-03-01') // a Sunday
assert.equal(weeks.at(-1), '2026-03-29')
assert.equal(weekStartsBetweenMonths('2026-04', '2026-04')[0], '2026-03-29') // week containing Apr 1 starts in March
assert.ok(weeks.every(w => dow(w) === 0))
console.log('calendarRange: ok')
