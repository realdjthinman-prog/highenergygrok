import * as T from './eventTime.js'
import assert from 'node:assert'
// Off-by-one: formatDay must not shift for a date-only value, in any process TZ
const now = new Date('2026-12-03T17:00:00Z') // 12:00 PM Detroit
assert.equal(T.formatDay('2026-12-12', now), 'Sat, Dec 12')
assert.equal(T.formatDay('2026-12-12T00:00:00.000Z', now), 'Sat, Dec 12')
assert.equal(T.formatDay('2025-12-12', now), 'Fri, Dec 12, 2025')
assert.equal(T.formatTimeRange('21:00', '02:00'), '9 PM – 2 AM')
assert.equal(T.formatTime('09:30'), '9:30 AM'); assert.equal(T.formatTime('00:00'), '12 AM')
const mk = (date, s, e, extra={}) => ({ event_date: date, start_time: s, end_time: e, ...extra })
// wall-clock fallback: 12:00 PM Dec 3 Detroit
assert.equal(T.eventStatus(mk('2026-12-02','21:00',null), now), 'past')
assert.equal(T.eventStatus(mk('2026-12-03',null,null), now), 'upcoming')
assert.equal(T.eventStatus(mk('2026-12-03','21:00','02:00'), now), 'upcoming')
assert.equal(T.eventStatus(mk('2026-12-03','10:00','14:00'), now), 'live')
assert.equal(T.eventStatus(mk('2026-12-04','10:00','14:00'), now), 'upcoming')
// instants: live, and spill past midnight stays live
const n2 = new Date('2026-12-04T06:00:00Z') // 1 AM Dec 4 Detroit
const spill = mk('2026-12-03','22:00','04:00',{ starts_at:'2026-12-04T03:00:00Z', ends_at:'2026-12-04T09:00:00Z', event_tz:'America/Detroit' })
assert.equal(T.eventStatus(spill, n2), 'live')
// ordering + initial index
const evs = T.sortChronological([mk('2026-12-12','21:00',null,{id:'c'}), mk('2026-11-05','21:00',null,{id:'a'}), mk('2026-12-03','21:00',null,{id:'b'}), mk('2026-12-03','10:00',null,{id:'x'})])
assert.deepEqual(evs.map(e=>e.id), ['a','x','b','c'])
assert.equal(evs[T.initialIndex(evs, new Date('2026-12-03T15:00:00Z'))].id, 'x') // 10 AM-3 PM live at 10:00 Detroit
assert.equal(evs[T.initialIndex(evs, now)].id, 'x')
assert.equal(evs[T.initialIndex(evs, new Date('2026-12-03T21:00:00Z'))].id, 'b') // 4 PM Detroit: x (10 AM + 5h default) is over
assert.equal(T.addDays('2026-03-01', -1), '2026-02-28')
// 12-hour times parse with AM/PM (rows like '9:00 PM' used to read as 9 AM)
assert.equal(T.hm('9:00 PM'), 21 * 60); assert.equal(T.hm('10pm'), 22 * 60); assert.equal(T.hm('12 am'), 0)
assert.equal(T.hm('TBD'), null); assert.equal(T.hm('9'), null); assert.equal(T.hm('22:00'), 22 * 60)
assert.equal(T.eventStatus(mk('2026-12-03','9:00 PM',null), now), 'upcoming')
// last night 10 PM - 2 AM, no instants: live at 1 AM, past at 3 AM
assert.equal(T.eventStatus(mk('2026-12-03','22:00','02:00'), new Date('2026-12-04T06:00:00Z')), 'live')
assert.equal(T.eventStatus(mk('2026-12-03','22:00','02:00'), new Date('2026-12-04T08:00:00Z')), 'past')
assert.equal(T.eventStatus(mk('2026-12-03',null,null), new Date('2026-12-04T06:00:00Z')), 'past')
// series label
assert.equal(T.seriesLabel({ series_count: 33, recurring_frequency: 'weekly', event_date: '2026-12-04T00:00:00+00:00' }), 'Every Friday · 33 dates')
assert.equal(T.seriesLabel({ series_count: 14, recurring_frequency: 'monthly', event_date: '2027-01-02' }), 'Monthly · 14 dates')
assert.equal(T.seriesLabel({ series_count: 1, recurring_frequency: 'weekly', event_date: '2027-01-02' }), '')
assert.equal(T.seriesLabel({ event_date: '2027-01-02' }), '')
console.log('eventTime tests OK')
