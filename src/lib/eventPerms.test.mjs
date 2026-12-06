// Who sees the Edit / cover controls. (The database enforces the same rule: supabase/tests/event_edit_test.sql.)
import assert from 'node:assert/strict'
import { canManageEvent } from './eventPerms.js'
const ev = { id: 'e', owner_id: 'u1', status: 'active' }
assert.equal(canManageEvent(ev, { userId: 'u1' }), true, 'owner')
assert.equal(canManageEvent(ev, { userId: 'u2' }), false, 'someone else')
assert.equal(canManageEvent(ev, { userId: 'u2', isAdmin: true }), true, 'admin')
assert.equal(canManageEvent(ev, {}), false, 'signed out')
assert.equal(canManageEvent(ev), false)
assert.equal(canManageEvent({ id: 'e', owner_id: null }, { userId: 'u1' }), false, 'a legacy event with no owner is admin-only')
assert.equal(canManageEvent({ id: 'e', owner_id: null }, { userId: null }), false, 'null never matches null')
assert.equal(canManageEvent({ id: 'e', owner_id: null }, { userId: 'u1', isAdmin: true }), true)
assert.equal(canManageEvent({ ...ev, status: 'removed' }, { userId: 'u1', isAdmin: true }), false, 'a removed event is not edited from the page')
assert.equal(canManageEvent({ ...ev, removed_at: '2026-12-01' }, { userId: 'u1' }), false)
assert.equal(canManageEvent(ev, { userId: 'u1', isAdmin: 'yes' }), true, 'owner still matches when isAdmin is junk')
assert.equal(canManageEvent(ev, { userId: 'u2', isAdmin: 'yes' }), false, 'only a real true counts as admin')
assert.equal(canManageEvent(null, { userId: 'u1', isAdmin: true }), false)
console.log('eventPerms tests passed')
