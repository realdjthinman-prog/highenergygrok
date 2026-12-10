// The edit form's model: pre-fill, validation, what is sent to edit_event, the analysed hints. Run: node src/lib/eventEdit.test.mjs
import assert from 'node:assert/strict'
import { fullFormFromEvent, validateEventForm, editRequest, hasChanges, analysedValues, applySaved, namesFromText, textFromNames, currentLineup, tiersOf, moveTier } from './myEvents.js'

const ev = {
  id: 'e1', title: 'Night', event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00:00', end_time: '02:00:00', event_tz: 'America/Detroit',
  venue: 'Club', venue_address: '1 Main St', city: 'Detroit', state: 'MI', ticket_url: 'https://tix.example/x', description: 'Doors at 9',
  age_restriction: '21+', dress_code: '', category: 'Party', status: 'active',
  performers: [{ id: 'p1', name: 'DJ One' }, { name: 'DJ Two' }], organizers: ['Promo Co'], promoter: 'Promo Co',
  ticket_pricing_tiers: [{ name: 'GA', price: 20 }, { name: '', price: 30, quantity: 50 }],
  primary_extracted: { event: { title: 'Night (edited)' }, ai: { title: 'NIGHT', event_date: '2026-12-12', start_time: '21:00', end_time: '', venue: 'Club', city: 'Detroit', promoter: 'Promo Co', entertainers: ['DJ One', 'DJ Two', 'DJ Three'], promoters: ['Promo Co'] } },
}

// pre-fill = what is saved (people win over the text columns)
const f = fullFormFromEvent(ev)
assert.equal(f.title, 'Night'); assert.equal(f.event_date, '2026-12-12'); assert.equal(f.start_time, '21:00'); assert.equal(f.end_time, '02:00')
assert.equal(f.entertainers, 'DJ One\nDJ Two'); assert.equal(f.promoters, 'Promo Co'); assert.equal(f.status, 'active')
assert.deepEqual(f.tiers, [{ name: 'GA', price: 20, notes: '', quantity: '' }, { name: '', price: 30, notes: '', quantity: 50 }])
assert.equal(fullFormFromEvent({ ...ev, ticket_pricing_tiers: [{ name: 'GA', price: 20, discount: 5 }] }).tiers[0].discount, 5, 'tier discount loads')
assert.equal(f.reserve_pay_later, false)
assert.equal(fullFormFromEvent({ ...ev, performers: '["A","B"]', organizers: undefined, promoter: 'X' }).entertainers, 'A\nB', 'JSON text column')
assert.equal(fullFormFromEvent({ ...ev, performers: 'A, B; C' }).entertainers, 'A\nB\nC', 'plain text column')
assert.equal(fullFormFromEvent({ ...ev, performers: 'Unnamed entertainer b84c7008' }).entertainers, '', 'migration placeholders are not names')
assert.equal(fullFormFromEvent(ev, { entertainers: ['From', 'People'], promoters: ['P'] }).entertainers, 'From\nPeople', 'event_people, when read, wins')
assert.deepEqual(tiersOf({ ticket_pricing_tiers: '[{"name":"Early","price":10}]' }), [{ name: 'Early', price: 10 }], 'tiers as json text')
assert.deepEqual(tiersOf({ ticket_pricing_tiers: 'not json' }), [])

// nothing changed -> nothing sent
let req = editRequest(ev, f)
assert.deepEqual(req.patch, {}); assert.equal(req.lineup, null); assert.equal(hasChanges(req), false)

// start time: change recomputes starts_at in the event's timezone; clearing sends nulls (never midnight)
req = editRequest(ev, { ...f, start_time: '22:00' })
assert.equal(req.patch.start_time, '22:00'); assert.equal(req.patch.starts_at, '2026-12-13T03:00:00.000Z'); assert.ok(req.patch.ends_at > req.patch.starts_at)
req = editRequest(ev, { ...f, start_time: '', end_time: '' })
assert.equal(req.patch.start_time, null); assert.equal(req.patch.starts_at, null); assert.equal(req.patch.ends_at, null); assert.equal(req.patch.end_time, null)
req = editRequest({ ...ev, start_time: null, end_time: null, starts_at: null }, { ...fullFormFromEvent({ ...ev, start_time: null, end_time: null }), event_date: '2026-12-13' })
assert.equal(req.patch.event_date, '2026-12-13'); assert.equal(req.patch.starts_at, null, 'a date-only event stays date-only when its date moves')
req = editRequest(ev, { ...f, event_date: '2026-07-04' })
assert.equal(req.patch.starts_at, '2026-07-05T01:00:00.000Z', 'summer date uses EDT (UTC-4) for 9 PM')
req = editRequest(ev, { ...f, city: '  ', description: 'New' })
assert.deepEqual(req.patch, { city: null, description: 'New' }, 'blank -> null, only changed fields')

// lineup: only when a list changed; order and removals carry through
req = editRequest(ev, { ...f, entertainers: 'DJ Two\nDJ One\nDJ Three' })
assert.deepEqual(req.lineup, { entertainers: ['DJ Two', 'DJ One', 'DJ Three'] }); assert.deepEqual(req.patch, {})
req = editRequest(ev, { ...f, entertainers: 'dj one\nDJ TWO' }); assert.equal(req.lineup, null, 'same names, different case: unchanged')
req = editRequest(ev, { ...f, promoters: '' }); assert.deepEqual(req.lineup, { promoters: [] }, 'clearing promoters is sent as an empty list')
assert.equal(hasChanges(req), true)
assert.deepEqual(editRequest(ev, { ...f, entertainers: 'X' }, { entertainers: ['X'], promoters: ['Promo Co'] }).lineup, null, 'compared with the lists read from event_people')

// tiers
let seq = 0
const rnd = () => ['abc123', 'abc123', 'zz9'][seq++ % 3]
req = editRequest(ev, { ...f, tiers: [{ name: 'GA', price: '25', quantity: '' }] }, {}, { rand: rnd })
assert.deepEqual(req.patch.ticket_pricing_tiers, [{ id: 'tabc123', name: 'GA', price: 25 }], 'a changed list: each tier gets an id')
// owner tiers: name, price, fine print; ids are kept; an untouched list (with ids, notes, currency) is not re-saved
const owned = { ...ev, ticket_pricing_tiers: [{ id: 'tearly', name: 'Early', price: 10, currency: 'USD', notes: 'This ticket only valid before 11PM' }, { name: 'VIP', price: 30 }] }
const of = fullFormFromEvent(owned)
assert.deepEqual(of.tiers[0], { id: 'tearly', name: 'Early', price: 10, currency: 'USD', notes: 'This ticket only valid before 11PM', quantity: '' })
assert.equal('ticket_pricing_tiers' in editRequest(owned, of).patch, false, 'untouched tiers are not re-saved')
seq = 1
req = editRequest(owned, { ...of, tiers: [of.tiers[1], { ...of.tiers[0], notes: '  Before 11PM ' }, { name: 'Door', price: '', notes: '', quantity: '', _new: true }] }, {}, { rand: rnd })
assert.deepEqual(req.patch.ticket_pricing_tiers, [
  { id: 'tabc123', name: 'VIP', price: 30 },
  { id: 'tearly', name: 'Early', price: 10, currency: 'USD', notes: 'Before 11PM' },
  { id: 'tzz9', name: 'Door', price: null },
], 'reordered, fine print edited, a tier with no price stays without one')
assert.equal(validateEventForm({ ...of, tiers: [{ name: '', price: '15', notes: '', _new: true }] }).tiers, 'Give each tier a name')
assert.equal(validateEventForm({ ...of, tiers: [{ name: '', price: '', notes: 'Before 11', }] }).tiers, 'Give each tier a name')
assert.deepEqual(validateEventForm({ ...of, tiers: [{ name: '', price: '15', notes: '' }] }), {}, 'a flyer tier with only a printed price stays valid')
assert.equal(validateEventForm({ ...of, tiers: [{ id: 't9e5f50', name: '', price: 5, notes: 'AT THE DOOR', currency: 'USD' }] }).tiers, undefined, 'a flyer tier: price + fine print, no name (Ugly Sweater) stays valid')
assert.match(validateEventForm({ ...of, tiers: [{ name: 'A', price: '', notes: 'x'.repeat(201) }] }).tiers, /Fine print/)
assert.match(validateEventForm({ ...of, tiers: Array.from({ length: 21 }, (_, i) => ({ name: `T${i}`, price: '' })) }).tiers, /Up to 20/)
assert.deepEqual(moveTier(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']); assert.deepEqual(moveTier(['a', 'b'], 0, -1), ['a', 'b'])
req = editRequest(ev, { ...f, tiers: [{ name: '', price: '', quantity: '' }] })
assert.deepEqual(req.patch.ticket_pricing_tiers, [], 'an empty row saves no tiers; none is invented')
req = editRequest({ ...ev, ticket_pricing_tiers: null }, fullFormFromEvent({ ...ev, ticket_pricing_tiers: null })); assert.equal('ticket_pricing_tiers' in req.patch, false)

// validation
assert.deepEqual(validateEventForm(f), {})
assert.ok(validateEventForm({ ...f, title: '  ' }).title)
assert.ok(validateEventForm({ ...f, event_date: '' }).event_date)
assert.ok(validateEventForm({ ...f, event_date: '2026-13-45' }).event_date)
assert.deepEqual(validateEventForm({ ...f, start_time: '', end_time: '' }), {}, 'start and end time are optional')
assert.ok(validateEventForm({ ...f, start_time: '9pm' }).start_time)
assert.ok(validateEventForm({ ...f, end_time: '25:00' }).end_time)
assert.deepEqual(validateEventForm({ ...f, ticket_url: '' }), {}); assert.deepEqual(validateEventForm({ ...f, ticket_url: 'posh.vip/e/x' }), {})
assert.ok(validateEventForm({ ...f, ticket_url: 'javascript:alert(1)' }).ticket_url)
assert.ok(validateEventForm({ ...f, tiers: [{ name: 'A', price: '-5' }] }).tiers)
assert.ok(validateEventForm({ ...f, tiers: [{ name: 'A', price: 'abc' }] }).tiers)
assert.ok(validateEventForm({ ...f, tiers: [{ name: 'A', price: '5', quantity: '0' }] }).tiers)
assert.deepEqual(validateEventForm({ ...f, tiers: [{ name: 'Free', price: '0' }] }), {}, 'a printed FREE (0) is valid')

// text <-> names
assert.deepEqual(namesFromText('A\n\n B \nA\nb'), ['A', 'B']); assert.deepEqual(namesFromText('A, B; C'), ['A', 'B', 'C']); assert.deepEqual(namesFromText('Smith, Jr.\nB'), ['Smith, Jr.', 'B'])
assert.equal(textFromNames([{ name: 'A' }, 'B', null]), 'A\nB'); assert.deepEqual(namesFromText(null), [])
assert.deepEqual(currentLineup({ promoter: 'Solo' }), { entertainers: [], promoters: ['Solo'] })

// what the flyer analysis said (events.primary_extracted.ai); the hint never comes from the user-edited `event`
const a = analysedValues(ev)
assert.equal(a.fields.title, 'NIGHT'); assert.equal(a.fields.event_date, '2026-12-12'); assert.equal(a.fields.start_time, '21:00')
assert.equal('end_time' in a.fields, false, 'nothing read -> no hint, no invented value'); assert.deepEqual(a.entertainers, ['DJ One', 'DJ Two', 'DJ Three']); assert.deepEqual(a.promoters, ['Promo Co'])
assert.equal(analysedValues({ ...ev, primary_extracted: null }), null, 'legacy event: no analysis kept'); assert.equal(analysedValues({ ...ev, primary_extracted: { event: { title: 'x' } } }), null)
assert.deepEqual(analysedValues({ primary_extracted: { ai: { title: 'T', promoter: 'P' } } }), { fields: { title: 'T' }, promoters: ['P'] }, 'posting-form shape')

// after a save the card's event row takes the saved values; the flyer / cover are untouched
const covered = { ...ev, flyer_url: 'cover.jpg', flyer_original: { flyer_url: 'main.jpg' }, primary_media_id: 'm1' }
const saved = applySaved(covered, { title: 'Night II', event_date: '2026-12-13T00:00:00+00:00', flyer_url: 'ROW-MAIN.jpg' }, { title: 'Night II', event_date: '2026-12-13' }, { entertainers: ['X', 'Y'], promoters: [] })
assert.equal(saved.title, 'Night II'); assert.equal(saved.event_date, '2026-12-13T00:00:00+00:00'); assert.equal(saved.flyer_url, 'cover.jpg', 'the chosen cover survives an edit')
assert.deepEqual(saved.performers, [{ name: 'X' }, { name: 'Y' }]); assert.deepEqual(saved.organizers, []); assert.equal(saved.promoter, null)
assert.equal(applySaved(ev, null, { city: null }, null).city, null)
console.log('eventEdit tests passed')
