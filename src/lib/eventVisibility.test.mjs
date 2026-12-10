// Admin Hide / Archive helpers. Run: node src/lib/eventVisibility.test.mjs
import assert from 'node:assert/strict'
import { isHidden, isArchived, visibilityBadgesFor, adminVisibilityActions, applyVisibility, statusSummaryWithVisibility } from './eventVisibility.js'

const owner = { userId: 'u1', isAdmin: false }
const admin = { userId: 'a1', isAdmin: true }
const stranger = { userId: 'u2', isAdmin: false }
const ev = { id: 'e', owner_id: 'u1' }

assert.equal(isHidden({ is_hidden: true }), true); assert.equal(isHidden({ is_hidden: true, removed_at: 'x' }), false, 'a removed event is not "hidden"')
assert.equal(isArchived({ is_discontinued: true }), true); assert.equal(isArchived({}), false)

// badges: owner and admin only
assert.deepEqual(visibilityBadgesFor({ ...ev, is_hidden: true }, owner).map(b => b.label), ['Hidden'])
assert.deepEqual(visibilityBadgesFor({ ...ev, is_discontinued: true }, admin).map(b => b.label), ['Archived'])
assert.deepEqual(visibilityBadgesFor({ ...ev, is_hidden: true, is_discontinued: true }, admin).map(b => b.label), ['Hidden', 'Archived'])
assert.deepEqual(visibilityBadgesFor({ ...ev, is_hidden: true }, stranger), [])
assert.deepEqual(visibilityBadgesFor({ ...ev, is_discontinued: true }, stranger).map(b => b.note), ['This event has been archived.'], 'archived is shown to link visitors')
assert.deepEqual(visibilityBadgesFor({ ...ev, is_hidden: true, is_discontinued: true }, {}).map(b => b.label), ['Archived'])
assert.deepEqual(visibilityBadgesFor({ ...ev, is_hidden: true }, {}), [])
assert.deepEqual(visibilityBadgesFor(ev, admin), [])
assert.deepEqual(visibilityBadgesFor({ owner_id: null, is_hidden: true }, { userId: null }), [], 'no owner + signed out is not the owner')

// buttons: toggles with undo
let a = adminVisibilityActions(ev)
assert.deepEqual(a.map(x => [x.key, x.label]), [['hidden', 'Hide'], ['archived', 'Archive']])
assert.deepEqual(a[0].args, { p_hidden: true, p_discontinued: null }); assert.deepEqual(a[1].args, { p_hidden: null, p_discontinued: true })
a = adminVisibilityActions({ ...ev, is_hidden: true, is_discontinued: true })
assert.deepEqual(a.map(x => x.label), ['Unhide', 'Unarchive'])
assert.deepEqual(a[0].args, { p_hidden: false, p_discontinued: null }); assert.deepEqual(a[1].args, { p_hidden: null, p_discontinued: false })
assert.deepEqual(adminVisibilityActions({ ...ev, removed_at: 'x' }), [], 'removed events are restored, not hidden')
assert.deepEqual(adminVisibilityActions(null), [])

// applying the RPC answer
assert.deepEqual(applyVisibility({ ...ev, title: 'T' }, { is_hidden: true, is_discontinued: false, hidden_reason: null }), { ...ev, title: 'T', is_hidden: true, is_discontinued: false, hidden_reason: null })
assert.equal(applyVisibility(ev, null), ev)

assert.equal(statusSummaryWithVisibility('On', ev), 'On')
assert.equal(statusSummaryWithVisibility('Cancelled', { ...ev, is_hidden: true, is_discontinued: true }), 'Cancelled · Hidden · Archived')
{ // owner known only through my_event_ids (the feed row has no owner_id)
  const hidden = { id: 'h1', is_hidden: true }
  assert.deepEqual(visibilityBadgesFor(hidden, { userId: 'u1', owned: new Set(['h1']) }).map(b => b.key), ['hidden'], 'owner sees Hidden via owned ids')
  assert.deepEqual(visibilityBadgesFor(hidden, { userId: 'u1', owned: new Set() }).map(b => b.key), [], 'not mine: no Hidden badge')
}
console.log('eventVisibility tests passed')
