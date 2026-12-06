// Run with: node src/lib/multiDate.test.mjs   (also part of `npm test`)
// One event printed on several dates (earliest -> latest): the funeral program flyer (Sun Dec 6 viewing, Mon Dec 7 family hour + service).
import assert from 'node:assert/strict'
import * as T from './eventTime.js'
import { collapseSeries } from './feed.js'
import { buildTabs, tabForIndex } from './timelineTabs.js'
import { buildIcs } from './calendar.js'
import { buildEventShare } from './eventShare.js'
import { partIsCurrent } from './memorial.js'
import { addDateRow, datesList, editPatch, editRequest, fullFormFromEvent, removeDateRow, validateEventForm } from './myEvents.js'

// Detroit is UTC-5 in December. at('12-06 09:00') = 9 AM EST.
const at = (md, hm) => new Date(`2026-${md}T${hm}:00-05:00`)
const funeral = {
  id: 'f4e93137', title: 'Celebrating the life of Monica Brownin Yvette', event_date: '2026-12-06T00:00:00+00:00', end_date: '2026-12-07',
  start_time: '16:00', end_time: '19:00', event_tz: 'America/Detroit', starts_at: '2026-12-06T21:00:00Z', venue: 'Kemp Funeral Home',
  event_dates: [
    { date: '2026-12-06', start_time: '16:00', end_time: '19:00', label: 'Viewing' },
    { date: '2026-12-07', start_time: '10:00', end_time: null, label: 'Family Hour' },
    { date: '2026-12-07', start_time: '11:00', end_time: null, label: 'Service' },
  ],
}
const single = { id: 's', title: 'Night', event_date: '2026-12-06T00:00:00+00:00', start_time: '22:00', end_time: '02:00', event_tz: 'America/Detroit', starts_at: '2026-12-07T03:00:00Z' }
const plain = { id: 'r', title: 'Fest', event_date: '2026-12-05', end_date: '2026-12-07', start_time: '20:00', event_tz: 'America/Detroit' } // a plain range, one printed time, no list

// ---- days, range, lines ----
assert.equal(T.firstDay(funeral), '2026-12-06'); assert.equal(T.lastDay(funeral), '2026-12-07'); assert.ok(T.isMultiDate(funeral))
assert.ok(!T.isMultiDate(single)); assert.equal(T.lastDay(single), '2026-12-06'); assert.deepEqual(T.eventDays(single), ['2026-12-06'])
assert.deepEqual(T.eventDays(funeral), ['2026-12-06', '2026-12-07'])
assert.deepEqual(T.eventDays(plain), ['2026-12-05', '2026-12-06', '2026-12-07'], 'a plain range is every day from first to last')
assert.deepEqual(T.eventDays({ ...funeral, event_dates: [{ date: '2026-12-06' }, { date: '2026-12-19' }], end_date: '2026-12-19' }), ['2026-12-06', '2026-12-19'], 'a list is only its dates')
const now = at('12-06', '09:00')
assert.equal(T.formatDateRange(funeral, now), 'Sun, Dec 6 – Mon, Dec 7')
assert.equal(T.formatDateRange(single, now), 'Sun, Dec 6', 'a single date reads exactly as before')
assert.equal(T.cardDateLine(funeral, now), 'Sun, Dec 6 – Mon, Dec 7', 'the card shows the range, no mixed time')
assert.equal(T.cardDateLine(plain, now), 'Sat, Dec 5 – Mon, Dec 7 · 8PM', 'a range with one printed time keeps it')
assert.equal(T.cardDateLine(single, now), 'Sun, Dec 6 · 10PM–2AM')
assert.deepEqual(T.dateLines(funeral, now).map(l => l.text), ['Sun, Dec 6 · Viewing · 4 PM – 7 PM', 'Mon, Dec 7 · Family Hour · 10 AM', 'Mon, Dec 7 · Service · 11 AM'])
assert.deepEqual(T.dateLines(single, now), []); assert.deepEqual(T.dateLines(plain, now), [])
assert.equal(T.dateParts({ event_dates: [{ date: 'junk' }, { date: '2026-12-07' }, { date: '2026-12-06' }] })[0].date, '2026-12-06', 'invalid rows dropped, earliest first')
assert.equal(T.dateParts({ event_dates: 'nope' }).length, 0)

// ---- relative labels count to the earliest date that has not passed ----
const rel = (ev, d) => T.relativeLabel(ev, T.eventStatus(ev, d), d)
assert.equal(rel(funeral, at('12-04', '12:00')), 'In 2 days')
assert.equal(rel(funeral, at('12-05', '12:00')), 'Tomorrow')
assert.equal(rel(funeral, at('12-06', '09:00')), 'Today')
assert.equal(rel(funeral, at('12-06', '18:00')), 'Happening now')
assert.equal(rel(funeral, at('12-07', '01:00')), 'Today', 'Dec 6 has passed: counts to Monday, not "Yesterday"')
assert.equal(rel(funeral, at('12-07', '12:00')), 'Happening now')
assert.equal(rel(funeral, at('12-08', '01:00')), 'Yesterday', 'once over it counts from the last date')
assert.equal(rel(single, at('12-05', '12:00')), 'Tomorrow')
// glance (the card's lead text)
assert.equal(T.glanceWhen(funeral, at('12-05', '12:00')).lead, 'Tomorrow')
assert.equal(T.glanceWhen(funeral, at('12-04', '12:00')).lead, 'Sun, Dec 6 – Mon, Dec 7', 'far off: the range')
assert.equal(T.glanceWhen(funeral, at('12-04', '12:00')).start, '4 PM', 'the first date\'s own time')
assert.equal(T.glanceWhen(funeral, at('12-07', '01:00')).start, '10 AM', 'the next date\'s own time once the first has passed')
assert.equal(T.glanceWhen(funeral, at('12-06', '15:00')).lead, 'Starting soon', 'within 90 minutes of the viewing')
assert.equal(T.proximityTone(funeral, at('12-07', '01:00')), 'today'); assert.equal(T.proximityTone(funeral, at('12-08', '01:00')), 'past')
assert.equal(T.minutesUntilStart(funeral, at('12-07', '08:00')), 120, 'counts to Monday 10 AM, not the Sunday starts_at')
assert.equal(T.minutesUntilStart(single, at('12-06', '21:00')), 60, 'single date still uses starts_at')

// ---- visible (upcoming or live) until the last date ends ----
assert.equal(T.eventStatus(funeral, at('12-05', '12:00')), 'upcoming')
assert.equal(T.eventStatus(funeral, at('12-06', '09:00')), 'upcoming')
assert.equal(T.eventStatus(funeral, at('12-06', '16:30')), 'live')
assert.equal(T.eventStatus(funeral, at('12-06', '23:00')), 'live', 'date only, like the original site: current until midnight')
assert.equal(T.eventStatus(funeral, at('12-07', '00:30')), 'upcoming', 'between the dates it is waiting for the next one')
assert.equal(T.eventStatus(funeral, at('12-07', '10:30')), 'live')
assert.equal(T.eventStatus(funeral, at('12-07', '23:59')), 'live')
assert.equal(T.eventStatus(funeral, at('12-08', '00:01')), 'past')
assert.equal(T.eventStatus(single, at('12-07', '00:01')), 'past', 'a single date is past the day after, as before')
assert.equal(T.eventStatus(plain, at('12-06', '21:00')), 'live'); assert.equal(T.eventStatus(plain, at('12-07', '12:00')), 'upcoming'); assert.equal(T.eventStatus(plain, at('12-08', '01:00')), 'past')
// the feed
const rows = [funeral, single, { ...single, id: 'old', event_date: '2026-11-01T00:00:00+00:00' }]
let c = collapseSeries(rows, '2026-12-07')
assert.deepEqual(c.upcoming.map(e => e.id).sort(), ['f4e93137'], 'on Dec 7 the funeral program is still upcoming (its last date)')
assert.deepEqual(c.past.map(e => e.id).sort(), ['old', 's'])
c = collapseSeries(rows, '2026-12-08'); assert.deepEqual(c.upcoming, []); assert.ok(c.past.some(e => e.id === 'f4e93137'))
c = collapseSeries(rows, '2026-12-06'); assert.deepEqual(c.upcoming.map(e => e.id).sort(), ['f4e93137', 's'])
// a series keeps its next date even when one row is a multi-date event
const g = (id, date, extra = {}) => ({ id, event_date: date, recurring_group_id: 'grp', ...extra })
c = collapseSeries([g('a', '2026-12-06T00:00:00+00:00', { end_date: '2026-12-07' }), g('b', '2026-12-20T00:00:00+00:00')], '2026-12-07')
assert.deepEqual(c.upcoming.map(e => e.id), ['a'], 'the ongoing multi-date row is the next one'); assert.deepEqual(c.past, [])
// order and the date tabs
const sorted = T.sortChronological([single, funeral, { ...single, id: 'later', event_date: '2026-12-09' }], at('12-07', '12:00'))
assert.deepEqual(sorted.map(e => e.id), ['s', 'f4e93137', 'later'])
assert.deepEqual(T.sortChronological([funeral, single]).map(e => e.id), ['f4e93137', 's'], 'without now: by the first date')
const list = T.sortChronological([funeral, { ...single, id: 'x', event_date: '2026-12-10' }], at('12-07', '07:00'))
let tabs = buildTabs(list, at('12-07', '07:00'))
assert.equal(tabForIndex(tabs, 0), 'today', 'Monday: the event is in Today, not Yesterday')
tabs = buildTabs([funeral], at('12-05', '12:00')); assert.equal(tabForIndex(tabs, 0), 'tomorrow', 'counts to its first date')
tabs = buildTabs([funeral], at('12-09', '12:00')); assert.ok(tabs.every(t => t.section === 'then'), 'past: all tabs are "then"'); assert.ok(tabForIndex(tabs, 0), 'a finished multi-date event still has a tab')
// the calendar / day picker: the event is on each of its dates
const days = (ev) => ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'].filter(d => T.eventsOnDay([ev], d).length)
assert.deepEqual(days(funeral), ['2026-12-06', '2026-12-07']); assert.deepEqual(days(single), ['2026-12-06']); assert.deepEqual(days(plain), ['2026-12-05', '2026-12-06', '2026-12-07'])
assert.equal(T.eventsOnDay([funeral, single], '2026-12-07').length, 1)
const ics = buildIcs(funeral, now)
assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3, 'one calendar entry per printed part')
assert.match(ics, /DTSTART:20261206T160000/); assert.match(ics, /DTEND:20261206T190000/); assert.match(ics, /DTSTART:20261207T100000/); assert.match(ics, /SUMMARY:.*Service/)
assert.equal((buildIcs(single, now).match(/BEGIN:VEVENT/g) || []).length, 1); assert.match(buildIcs(single, now), /UID:s@highenergy/)
assert.equal((buildIcs(plain, now).match(/BEGIN:VEVENT/g) || []).length, 3, 'a plain range: one entry a day')
// share + memorial
const share = buildEventShare(funeral, now, 'https://x.test')
assert.match(share.text, /Sun, Dec 6 – Mon, Dec 7/); assert.match(share.text, /Mon, Dec 7 · Service · 11 AM/)
assert.equal(buildEventShare(single, now, 'https://x.test').text, 'Night\nSun, Dec 6 at 10 PM – 2 AM')
assert.ok(partIsCurrent(funeral, at('12-07', '20:00'))); assert.ok(!partIsCurrent(funeral, at('12-08', '00:30')))
assert.ok(!partIsCurrent({ ...single, starts_at: null, ends_at: null }, at('12-07', '00:30')), 'a single part: unchanged')

// ---- edit form: the dates list ----
const base = fullFormFromEvent(funeral)
assert.equal(base.dates.length, 3); assert.equal(base.dates[0].label, 'Viewing'); assert.equal(base.end_date, '2026-12-07')
assert.deepEqual(editPatch(funeral, base), {}, 'opening and saving without a change sends nothing')
assert.deepEqual(validateEventForm(base), {})
let p = editPatch(funeral, { ...base, dates: base.dates.map((r, i) => (i === 2 ? { ...r, start_time: '11:30' } : r)) })
assert.deepEqual(Object.keys(p), ['event_dates']); assert.equal(p.event_dates[2].start_time, '11:30')
p = editPatch(funeral, { ...base, dates: [{ ...base.dates[0], date: '2026-12-05' }, ...base.dates.slice(1)] })
assert.equal(p.event_date, '2026-12-05', 'the earliest row drives the event date'); assert.equal(p.end_date, undefined); assert.equal(p.starts_at, '2026-12-05T21:00:00.000Z'); assert.equal(p.ends_at, '2026-12-06T00:00:00.000Z')
p = editPatch(funeral, { ...base, dates: [...base.dates, { date: '2026-12-09', start_time: '', end_time: '', label: 'Repast' }] })
assert.equal(p.end_date, '2026-12-09', 'the latest row is the last date'); assert.equal(p.event_dates.length, 4); assert.equal(p.event_dates[3].start_time, null)
p = editPatch(funeral, removeDateRow(removeDateRow(base, 2), 1)) // down to one row: an ordinary single-date event
assert.equal(p.event_dates, null); assert.equal(p.end_date, null); assert.equal(p.event_date, undefined); assert.equal(p.start_time, undefined)
// a single-date event grows a second date
const sf = fullFormFromEvent({ ...single, event_date: '2026-12-06' })
assert.deepEqual(sf.dates, []); assert.deepEqual(editPatch({ ...single, event_date: '2026-12-06' }, sf), {})
const grown = addDateRow(sf); assert.equal(grown.dates.length, 2); assert.equal(grown.dates[0].date, '2026-12-06'); assert.equal(grown.dates[0].start_time, '22:00')
assert.equal(validateEventForm(grown).dates, undefined, 'a blank row is ignored')
assert.equal(validateEventForm({ ...grown, dates: [grown.dates[0], { ...grown.dates[1], label: 'Brunch' }] }).dates, 'Pick a date for every row')
const filled = { ...grown, dates: [grown.dates[0], { date: '2026-12-08', start_time: '11:00', end_time: '', label: 'Brunch' }] }
const req = editRequest({ ...single, event_date: '2026-12-06' }, filled)
assert.deepEqual(validateEventForm(filled), {}); assert.equal(req.patch.end_date, '2026-12-08'); assert.equal(req.patch.event_dates.length, 2); assert.equal(req.patch.event_date, undefined); assert.equal(req.patch.starts_at, undefined, 'the first date did not change')
assert.equal(datesList([{ date: '2026-12-06' }]).length, 0, 'one row is not a list')
assert.match(validateEventForm({ ...sf, end_date: '2026-12-01' }).end_date, /before the first/)
assert.match(validateEventForm({ ...base, dates: base.dates.map((r, i) => (i ? r : { ...r, start_time: '4pm' })) }).dates, /time/)
assert.equal(validateEventForm({ ...base, dates: [...base.dates, ...Array(20).fill({ date: '2026-12-10', start_time: '', end_time: '', label: '' })] }).dates, 'Up to 20 dates')
// a plain range keeps its last date through an edit and can be cleared
const pf = fullFormFromEvent(plain)
assert.deepEqual(editPatch(plain, pf), {}); assert.equal(editPatch(plain, { ...pf, end_date: '' }).end_date, null)

console.log('multiDate tests passed')
