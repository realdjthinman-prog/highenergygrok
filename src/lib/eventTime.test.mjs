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
// DATE ONLY (the original site): the end time is ignored, and an event is 'past' only from midnight Detroit
const n2 = new Date('2026-12-04T06:00:00Z') // 1 AM Dec 4 Detroit
const spill = mk('2026-12-03','22:00','04:00',{ starts_at:'2026-12-04T03:00:00Z', ends_at:'2026-12-04T09:00:00Z', event_tz:'America/Detroit' })
assert.equal(T.eventStatus(spill, n2), 'past')
assert.equal(T.eventStatus(mk('2026-12-03','10:00','14:00'), new Date('2026-12-04T04:30:00Z')), 'live') // 11:30 PM Dec 3 Detroit: still tonight, even though it 'ended' at 2 PM
assert.equal(T.eventStatus(mk('2026-12-03','10:00','14:00'), new Date('2026-12-04T05:30:00Z')), 'past') // 12:30 AM Dec 4
// 12-hour times parse with AM/PM (rows like '9:00 PM' used to read as 9 AM); from Web Dev's fix/series-collapse-visibility
assert.equal(T.hm('9:00 PM'), 21 * 60); assert.equal(T.hm('10pm'), 22 * 60); assert.equal(T.hm('12 am'), 0)
assert.equal(T.hm('TBD'), null); assert.equal(T.hm('9'), null); assert.equal(T.hm('22:00'), 22 * 60)
assert.equal(T.eventStatus(mk('2026-12-03','9:00 PM',null), now), 'upcoming') // noon: 9 PM has not started (was 'live' when read as 9 AM)
// ordering + initial index
const evs = T.sortChronological([mk('2026-12-12','21:00',null,{id:'c'}), mk('2026-11-05','21:00',null,{id:'a'}), mk('2026-12-03','21:00',null,{id:'b'}), mk('2026-12-03','10:00',null,{id:'x'})])
assert.deepEqual(evs.map(e=>e.id), ['a','x','b','c'])
assert.equal(evs[T.initialIndex(evs, new Date('2026-12-03T15:00:00Z'))].id, 'x') // 10 AM-3 PM live at 10:00 Detroit
assert.equal(evs[T.initialIndex(evs, now)].id, 'x')
assert.equal(evs[T.initialIndex(evs, new Date('2026-12-03T21:00:00Z'))].id, 'x') // 4 PM Detroit: x started at 10 AM and tonight is still today (date only)
assert.equal(T.addDays('2026-03-01', -1), '2026-02-28')
console.log('eventTime tests OK')

// glance + ticket price
assert.equal(T.ticketPriceLabel({ ticket_price: 10 }), '$10')
assert.equal(T.ticketPriceLabel({ ticket_price: 0 }), '') // a bare 0 is the old default for "no price", not FREE
assert.equal(T.ticketPriceLabel({ ticket_price: 0, ticket_price_raw: 'FREE' }), 'Free')
assert.equal(T.ticketPriceLabel({ ticket_pricing_tiers: [{ name: 'GA', price: null }] }), '')
assert.equal(T.ticketPriceLabel({ ticket_pricing_tiers: [{ price: 20 }, { price: 40 }] }), '$20–40')
assert.equal(T.ticketPriceLabel({ ticket_pricing_tiers: [{ price: 0 }, { price: 25 }] }), 'Free–$25')
assert.equal(T.ticketPriceLabel({}), '')
const g = T.glanceWhen({ event_date: '2026-12-04', start_time: '22:00', event_tz: 'America/Detroit' }, now) // now is Thu noon Dec 3 Detroit in this file? check

const gTomorrow = T.glanceWhen({ event_date: '2026-12-04', start_time: '22:00', event_tz: 'America/Detroit' }, now)
assert.equal(gTomorrow.lead, 'Tomorrow'); assert.equal(gTomorrow.start, '10 PM')
const gToday = T.glanceWhen({ event_date: '2026-12-03', start_time: '22:00', event_tz: 'America/Detroit' }, now)
assert.equal(gToday.lead, 'Tonight'); assert.equal(gToday.start, '10 PM')
const gMorning = T.glanceWhen({ event_date: '2026-12-03', start_time: '14:00', event_tz: 'America/Detroit' }, now)
assert.equal(gMorning.lead, 'Today')
const gTonight = T.glanceWhen({ event_date: '2026-12-03', start_time: '22:00', event_tz: 'America/Detroit' }, new Date('2026-12-04T01:00:00Z'))
assert.equal(gTonight.lead, 'Tonight')
const gSoon = T.glanceWhen({ event_date: '2026-12-03', start_time: '12:30', event_tz: 'America/Detroit' }, now)
assert.equal(gSoon.lead, 'Starting soon'); assert.ok(gSoon.soon)
const gFar = T.glanceWhen({ event_date: '2026-12-12', start_time: '21:00', event_tz: 'America/Detroit' }, now)
assert.equal(gFar.lead, 'Sat, Dec 12'); assert.equal(gFar.start, '9 PM')
assert.equal(T.minutesUntilStart({ event_date: '2026-12-03', start_time: '13:00', event_tz: 'America/Detroit' }, now), 60)
console.log('eventTime glance/price OK')

// original-style date line + proximity
assert.equal(T.formatTimeShort('22:00'), '10PM'); assert.equal(T.formatTimeShort('21:30'), '9:30PM'); assert.equal(T.formatTimeShort('00:00'), '12AM')
assert.equal(T.formatTimeRangeShort('22:00', '02:00'), '10PM–2AM')
assert.equal(T.cardDateLine({ event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00', end_time: null }), 'Sat, Dec 12 · 9PM')
assert.equal(T.cardDateLine({ event_date: '2026-12-12' }), 'Sat, Dec 12')
const tz = (d, t) => T.proximityTone({ event_date: d, start_time: t, event_tz: 'America/Detroit' }, now)
assert.equal(tz('2026-12-03', '22:00'), 'today'); assert.equal(tz('2026-12-04', '22:00'), 'tomorrow'); assert.equal(tz('2026-12-08', '22:00'), 'week'); assert.equal(tz('2026-12-20', '22:00'), 'later'); assert.equal(tz('2026-12-01', '22:00'), 'past')
console.log('eventTime card date OK')

// Date-only: no start time in the info, never shown as a time, stays "upcoming" all day.
assert.equal(T.formatTime(null), ''); assert.equal(T.formatTime(''), ''); assert.equal(T.formatTime('TBD'), '')
assert.equal(T.formatTimeRangeShort(null, '02:00'), '')
assert.equal(T.cardDateLine({ event_date: '2025-02-05T00:00:00+00:00', start_time: null, end_time: null }), 'Wed, Feb 5')
assert.equal(T.eventStatus({ event_date: '2026-12-03', start_time: null }, now), 'upcoming', 'today with no start time is not live')
assert.equal(T.minutesUntilStart({ event_date: '2026-12-03', start_time: null, event_tz: 'America/Detroit' }, now), null)
const gNone = T.glanceWhen({ event_date: '2026-12-12', start_time: null, event_tz: 'America/Detroit' }, now)
assert.equal(gNone.start, '')
console.log('date-only eventTime tests passed')
