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
console.log('eventTime tests OK')

// glance + ticket price
assert.equal(T.ticketPriceLabel({ ticket_price: 10 }), '$10')
assert.equal(T.ticketPriceLabel({ ticket_price: 0 }), 'Free')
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
