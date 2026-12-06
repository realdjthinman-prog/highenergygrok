import assert from 'node:assert/strict'
import { parseDay, adminSearchArgs, pageInfo, visibilityBadges, moveItem, groupLineup, roleLabel } from './adminEvents.js'
import { editPatch, formFromEvent, reasonMissing } from './myEvents.js'

assert.equal(parseDay('2026-12-19'), '2026-12-19'); assert.equal(parseDay('12/9/2026'), '2026-12-09')
assert.equal(parseDay('2026-02-30'), null); assert.equal(parseDay('Club 2026'), null); assert.equal(parseDay(''), null)
assert.deepEqual(adminSearchArgs('  Lagos ', 'hidden', 2), { p_query: 'Lagos', p_day: null, p_filter: 'hidden', p_limit: 25, p_offset: 50 })
assert.deepEqual(adminSearchArgs('7/4/2025'), { p_query: null, p_day: '2025-07-04', p_filter: 'all', p_limit: 25, p_offset: 0 })
assert.deepEqual(adminSearchArgs(''), { p_query: null, p_day: null, p_filter: 'all', p_limit: 25, p_offset: 0 })
let pi = pageInfo(60, 1); assert.equal(pi.label, '26–50 of 60'); assert.ok(pi.hasPrev && pi.hasNext)
pi = pageInfo(60, 9); assert.equal(pi.page, 2); assert.equal(pi.label, '51–60 of 60'); assert.ok(!pi.hasNext)
assert.equal(pageInfo(0, 0).label, 'No events'); assert.equal(pageInfo(0, 0).pages, 1)
assert.deepEqual(visibilityBadges({ is_hidden: true, is_discontinued: true, owner_id: 'u' }), ['Hidden', 'Discontinued'])
assert.deepEqual(visibilityBadges({ is_hidden: true, removed_at: 'x', owner_id: 'u' }), [], 'removed rows show Removed only')
assert.deepEqual(visibilityBadges({}), ['No owner'])
assert.deepEqual(moveItem(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']); assert.deepEqual(moveItem(['a', 'b'], 0, 5), ['a', 'b'])
const g = groupLineup([{ role: 'host', raw_name: 'H', billing_order: 1 }, { role: 'entertainer', raw_name: 'B', billing_order: 2 }, { role: 'entertainer', raw_name: 'A', billing_order: 1 }])
assert.deepEqual(g.map(x => x.label), ['Performer', 'Host']); assert.deepEqual(g[0].list.map(x => x.raw_name), ['A', 'B'])
assert.equal(roleLabel('sponsor'), 'Sponsor')

// cancel / postpone reason
const ev = { id: 'e1', title: 'Night', event_date: '2026-12-12', status: 'active' }
const f = formFromEvent(ev); assert.equal(f.status_reason, '')
assert.ok(reasonMissing(ev, { ...f, status: 'cancelled' }), 'reason required to cancel')
assert.deepEqual(editPatch(ev, { ...f, status: 'cancelled', status_reason: ' Venue flooded ' }), { status: 'cancelled', status_reason: 'Venue flooded' })
const c = { ...ev, status: 'cancelled', status_reason: 'Venue flooded' }
assert.equal(formFromEvent(c).status_reason, 'Venue flooded'); assert.ok(!reasonMissing(c, formFromEvent(c)))
assert.deepEqual(editPatch(c, { ...formFromEvent(c), status_reason: 'Storm' }), { status_reason: 'Storm' }, 'reason can be edited alone')
assert.deepEqual(editPatch(c, { ...formFromEvent(c), status: 'active' }), { status: 'active' }, 'back on: reason not sent (the database clears it)')
console.log('admin events helper tests passed')
