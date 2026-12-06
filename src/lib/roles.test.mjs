import assert from 'node:assert/strict'
import {
  errorCode, roleErrorText, normalizeIgHandle, validateRequest, gateView, checkCustomBadge, normalizeBadges,
  toggleStandard, addCustom, moveBadge, chipRow, rolesByUser, rolesByPerson, publicProfile, idsOnCards, chunkIds, ROLES_PAGE, MAX_BADGES, when,
} from './roles.js'

// ---- error mapping: error.details wins; API JSON {code}; message fallbacks
assert.equal(errorCode({ code: '22023', message: 'Invalid Instagram handle', details: 'bad_ig_handle' }), 'bad_ig_handle')
assert.equal(errorCode({ code: '42501', message: 'x', details: 'he_cannot_create' }), 'he_cannot_create')
assert.equal(errorCode({ code: 'gate_unavailable' }), 'gate_unavailable')
assert.equal(errorCode({ code: '42501', message: 'Admins only' }), 'not_admin')
assert.equal(errorCode({ code: '22023', message: 'oops', details: null }), '')
assert.equal(errorCode(new TypeError('Failed to fetch')), 'network')
assert.equal(errorCode('request_pending'), 'request_pending')
assert.equal(errorCode(null), '')
for (const c of ['bad_ig_handle', 'request_pending', 'already_has_role', 'he_cannot_create', 'gate_unavailable', 'sign_in', 'not_pending', 'badge_limit', 'badge_blocked', 'badge_reserved', 'note_too_long', 'bad_role'])
  assert.ok(roleErrorText({ details: c }) !== 'Something went wrong. Try again.', c)
assert.equal(roleErrorText({ details: 'nope' }), 'Something went wrong. Try again.')
assert.equal(roleErrorText({}, 'Fallback'), 'Fallback')
assert.match(roleErrorText({ details: 'request_pending' }), /already have a request/)

// ---- IG handle mirror of request_role
assert.equal(normalizeIgHandle('@HighEnergy.Sound'), 'highenergy.sound')
assert.equal(normalizeIgHandle('  dj_kay '), 'dj_kay')
assert.equal(normalizeIgHandle('https://www.instagram.com/Some.Body/'), 'some.body')
assert.equal(normalizeIgHandle('instagram.com/club313?igsh=abc'), 'club313')
assert.equal(normalizeIgHandle('http://instagr.am/abc'), 'abc')
assert.equal(normalizeIgHandle(''), '')
assert.equal(normalizeIgHandle('@'), '')
assert.equal(normalizeIgHandle('has space'), '')
assert.equal(normalizeIgHandle('a'.repeat(31)), '')
assert.equal(normalizeIgHandle('a'.repeat(30)), 'a'.repeat(30))
assert.equal(normalizeIgHandle('https://facebook.com/someone'), '')
assert.equal(normalizeIgHandle('emoji🔥'), '')
assert.equal(validateRequest({ role: 'promoter', ig: '@x', note: '' }), '')
assert.equal(validateRequest({ role: 'admin', ig: '@x' }), 'bad_role')
assert.equal(validateRequest({ role: 'venue', ig: 'bad handle' }), 'bad_ig_handle')
assert.equal(validateRequest({ role: 'venue', ig: 'ok', note: 'x'.repeat(501) }), 'note_too_long')

// ---- gate view
assert.equal(gateView({ user: null, access: null }), 'signin')
assert.equal(gateView({ user: {}, access: null }), 'loading')
assert.equal(gateView({ user: {}, access: { can_create: true } }), 'create')
assert.equal(gateView({ user: {}, access: { can_create: false, pending_request: { id: 1 } } }), 'pending')
assert.equal(gateView({ user: {}, access: { can_create: false, pending_request: null, pending_requests: [{ id: 1 }] } }), 'pending')
assert.equal(gateView({ user: {}, access: { can_create: false, latest_request: { status: 'denied' } } }), 'denied')
assert.equal(gateView({ user: {}, access: { can_create: false, latest_request: { status: 'cancelled' } } }), 'request')

// ---- badge rules
assert.equal(checkCustomBadge('Selector'), '')
assert.equal(checkCustomBadge('  '), 'badge_empty')
assert.equal(checkCustomBadge('x'.repeat(25)), 'badge_too_long')
assert.equal(checkCustomBadge('x'.repeat(24)), '')
assert.equal(checkCustomBadge('-Lead'), 'badge_bad_chars')
assert.equal(checkCustomBadge('Hi <3'), 'badge_bad_chars')
assert.equal(checkCustomBadge("R&B / Neo-Soul"), '')
assert.equal(checkCustomBadge('Verified'), 'badge_reserved')
assert.equal(checkCustomBadge('Official DJ'), 'badge_reserved')
assert.equal(checkCustomBadge('Pr0moter'), 'badge_reserved')
assert.equal(checkCustomBadge('Bass Player'), '')
assert.equal(checkCustomBadge('Venue-ish'), 'badge_reserved')
assert.equal(checkCustomBadge('selector', [{ label: 'Selector' }]), 'duplicate')
const ten = Array.from({ length: MAX_BADGES }, (_, i) => ({ label: `B${i}`, kind: 'custom' }))
assert.equal(checkCustomBadge('New', ten), 'badge_limit')

assert.deepEqual(normalizeBadges(['dj', { label: 'Selector' }, 'DJ', '  Sound  Engineer ']), [
  { label: 'DJ', kind: 'standard' }, { label: 'Selector', kind: 'custom' }, { label: 'Sound Engineer', kind: 'custom' },
])
let r = toggleStandard([], 'DJ'); assert.deepEqual(r.badges, [{ label: 'DJ', kind: 'standard' }])
r = toggleStandard(r.badges, 'dj'); assert.deepEqual(r.badges, [])
r = toggleStandard(ten, 'Host'); assert.equal(r.error, 'badge_limit'); assert.equal(r.badges.length, 10)
r = addCustom([], 'poet'); assert.deepEqual(r.badges, [{ label: 'Poet', kind: 'standard' }]) // a standard name typed in snaps to it
r = addCustom([{ label: 'DJ', kind: 'standard' }], 'Saxophone'); assert.deepEqual(r.badges.map(b => b.label), ['DJ', 'Saxophone'])
r = addCustom([], 'Staff'); assert.equal(r.error, 'badge_reserved')
r = addCustom(ten, 'Eleven'); assert.equal(r.error, 'badge_limit')
assert.deepEqual(moveBadge(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b'])
assert.deepEqual(moveBadge(['a', 'b'], 0, 5), ['a', 'b'])

// chip row: roles first (gold), then badges; 3 shown then +N
let c = chipRow(['venue', 'promoter'], ['DJ', 'Host', 'Poet'])
assert.deepEqual(c.shown.map(x => x.label), ['Promoter', 'Venue', 'DJ'])
assert.equal(c.shown[0].verified, true); assert.equal(c.shown[2].verified, false)
assert.equal(c.more, 2)
c = chipRow([], ['DJ']); assert.equal(c.more, 0); assert.equal(c.shown.length, 1)

// ---- public roles (3ec9869 shapes)
const m = rolesByUser([
  { user_id: 'u1', badges: [{ label: 'Host', kind: 'standard', sort: 0 }], roles: ['promoter'] },
  { user_id: 'u2', badges: [], roles: [] },
  { user_id: 'u3', badges: [], roles: ['promoter', 'venue'] },
  { user_id: 'u4', badges: [], roles: ['admin'] }, // never public, but never trusted either
])
assert.deepEqual([...m.keys()], ['u1', 'u3'])
assert.deepEqual(m.get('u3'), ['promoter', 'venue'])
assert.deepEqual(publicProfile({ badges: [{ label: 'B', sort: 1 }, { label: 'A', sort: 0 }], roles: ['venue'] }), { badges: [{ label: 'A', sort: 0 }, { label: 'B', sort: 1 }], roles: ['venue'] })
assert.deepEqual(publicProfile({ badges: [], roles: [] }), { badges: [], roles: [] })
assert.deepEqual(publicProfile(null), { badges: [], roles: [] })
const byPerson = rolesByPerson([
  { person_id: 'p1', roles: ['venue'], badges: [] },
  { person_id: 'p2', roles: [], badges: [{ label: 'DJ', kind: 'standard', sort: 0 }] },
  { person_id: 'p3', roles: ['admin'] },
  { person_id: 'p4', roles: ['promoter', 'venue'], badges: [] },
])
assert.deepEqual([...byPerson.keys()].sort(), ['p1', 'p4'])
assert.deepEqual(byPerson.get('p4'), ['promoter', 'venue'])
const ids = idsOnCards([
  { performers: [{ id: 'p1', name: 'A' }, 'B'], organizer_people: [{ id: 'p2', name: 'Org' }] },
  { performers: 'C, D', people_users: [{ user_id: 'u9' }] },
  { performers: [{ id: 'p1', name: 'A' }] },
])
assert.deepEqual(ids.personIds.sort(), ['p1', 'p2'])
assert.equal(ids.userIds, undefined)
const many = Array.from({ length: ROLES_PAGE + 1 }, (_, i) => `n${i}`)
const chunks = chunkIds(['a', 'a', null, ...many.slice(1)], ROLES_PAGE)
assert.equal(chunks.length, 2)
assert.equal(chunks[0].length, ROLES_PAGE)
assert.equal(chunks[1].length, 1)
assert.deepEqual(chunkIds([]), [])

// ---- when()
const now = Date.parse('2026-12-06T21:00:00Z')
assert.equal(when('2026-12-06T20:59:40Z', now), 'just now')
assert.equal(when('2026-12-06T18:00:00Z', now), '3h ago')
assert.equal(when('2026-12-04T21:00:00Z', now), '2d ago')
assert.equal(when('2026-11-01T21:00:00Z', now), 'Nov 1')
assert.equal(when(null, now), '')

console.log('roles tests passed')
