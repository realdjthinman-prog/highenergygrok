import assert from 'node:assert/strict'
import { editPatch, formFromEvent, ownerState, EDIT_FIELDS } from './myEvents.js'
import { safeNext, authRedirectUrl, isEmail, friendlyAuthError, userLabel } from './authCore.js'

const ev = { id: 'e1', title: 'Night', event_date: '2026-12-12', start_time: '21:00:00', end_time: '02:00:00', venue: 'Club', city: 'Detroit', status: 'active', event_tz: 'America/Detroit' }
const f = formFromEvent(ev)
assert.equal(f.start_time, '21:00'); assert.equal(f.status, 'active'); assert.equal(f.ticket_url, '')
assert.deepEqual(editPatch(ev, f), {}, 'no change -> empty patch')
// time change recomputes the instants
let p = editPatch(ev, { ...f, start_time: '22:00' })
assert.equal(p.start_time, '22:00'); assert.equal(p.starts_at, '2026-12-13T03:00:00.000Z'); assert.ok(p.ends_at > p.starts_at, 'overnight end')
assert.ok(!('title' in p))
// blanking a field -> null; blanking the title is ignored
p = editPatch(ev, { ...f, city: '  ', title: '' }); assert.deepEqual(p, { city: null })
p = editPatch(ev, { ...f, status: 'cancelled' }); assert.deepEqual(p, { status: 'cancelled' })
assert.equal(ownerState({ status: 'removed' }), 'removed'); assert.equal(ownerState({ status: 'postponed' }), 'postponed'); assert.equal(ownerState({}), 'live')
assert.ok(EDIT_FIELDS.every(x => !['owner_id', 'flyer_url', 'id'].includes(x.key)))

// live rows: event_date is '2026-12-12T00:00:00+00:00'
const live = { ...ev, event_date: '2026-12-12T00:00:00+00:00' }
assert.equal(formFromEvent(live).event_date, '2026-12-12'); assert.deepEqual(editPatch(live, formFromEvent(live)), {}, 'no spurious date change')
assert.equal(editPatch(live, { ...formFromEvent(live), end_time: '03:00' }).ends_at, '2026-12-13T08:00:00.000Z')

// sign-in helpers
assert.equal(safeNext('/create'), '/create'); assert.equal(safeNext('//evil.com'), '/'); assert.equal(safeNext('https://evil.com'), '/'); assert.equal(safeNext('/\\evil'), '/')
assert.equal(authRedirectUrl('https://highenergygrok.vercel.app/', '/create?x=1'), 'https://highenergygrok.vercel.app/signin?next=%2Fcreate%3Fx%3D1')
assert.equal(authRedirectUrl('http://localhost:5173', '//x'), 'http://localhost:5173/signin?next=%2F')
assert.ok(isEmail('a@b.co') && !isEmail('a@b') && !isEmail(''))
assert.match(friendlyAuthError({ message: 'Unsupported provider: provider is not enabled' }), /email and password/)
assert.match(friendlyAuthError({ message: 'Sign in to post' }), /sign in again/i)
assert.equal(userLabel(null), 'Guest'); assert.equal(userLabel({ email: 'a@b.co', user_metadata: { full_name: 'Ann' } }), 'Ann')
console.log('myEvents + auth helper tests passed')
const cleared = editPatch(ev, { ...formFromEvent(ev), start_time: '', end_time: '' })
assert.equal(cleared.start_time, null)
assert.equal(cleared.end_time, null)
assert.equal(cleared.starts_at, null, 'clearing the start time does not invent midnight')
assert.equal(cleared.ends_at, null)
console.log('date-only editPatch tests passed')
