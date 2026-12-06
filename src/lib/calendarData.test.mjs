import assert from 'node:assert/strict'
import { eventsByDay, filterOptions, applyFilters, suggestions } from './calendarData.js'

const now = new Date('2026-12-06T17:00:00Z')
const evs = [
  { id: 'a', title: 'Best of the Best', event_date: '2026-12-12', venue: 'Club Caribbean', performers: 'High Energy Sound, Killaface', organizers: ['High Energy Sound'] },
  { id: 'b', title: 'Christmas Bash', event_date: '2026-12-03', venue: 'The Office Ultra Lounge', performers: 'Killaface, Betta Links' },
  { id: 'c', title: 'Fest', event_date: '2026-12-19', end_date: '2026-12-20', venue: 'Club Caribbean', promoter: 'Kola Lounge' },
]
const byDay = eventsByDay(evs)
assert.deepEqual(byDay.get('2026-12-12').map(e => e.id), ['a'])
assert.deepEqual(byDay.get('2026-12-20').map(e => e.id), ['c']) // multi-day: on each day
const opts = filterOptions(evs)
assert.equal(opts.venue[0].name, 'Club Caribbean'); assert.equal(opts.venue[0].count, 2)
assert.equal(opts.dj[0].name, 'Killaface')
assert.deepEqual(opts.promoter.map(p => p.name).sort(), ['High Energy Sound', 'Kola Lounge'])
assert.deepEqual(applyFilters(evs, { venue: opts.venue[0].key }).map(e => e.id), ['a', 'c'])
assert.deepEqual(applyFilters(evs, { venue: opts.venue[0].key, dj: opts.dj[0].key }).map(e => e.id), ['a'])
assert.equal(applyFilters(evs, {}), evs)
// suggestions: upcoming, unsaved, followed DJ; past and saved are skipped
const s = suggestions(evs, new Set(), { djs: new Set(['killaface']) }, now)
assert.deepEqual(s.map(x => [x.ev.id, x.why]), [['a', 'Killaface']])
assert.deepEqual(suggestions(evs, new Set(['a']), { djs: new Set(['killaface']) }, now), [])
assert.deepEqual(suggestions(evs, new Set(), {}, now), [])
console.log('calendarData: ok')
