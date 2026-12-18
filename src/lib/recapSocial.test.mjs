import assert from 'node:assert/strict'
import {
  RECAP_SOCIAL_ENABLED, recapSocialOn, applyPreviewParam, validateCommentInput, sortComments,
  canDeleteComment, formatGoingCount, goingCountsMap, isRecapSocialSchemaMissing, commentErrorMessage,
  formatCommentTime, COMMENT_MAX_CHARS,
} from './recapSocial.js'

const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) } }

assert.equal(RECAP_SOCIAL_ENABLED, false, 'flag is off by default')
assert.equal(recapSocialOn({ search: '', storage: mem(), dev: false, hostname: 'highenergy.app' }), false)
assert.equal(recapSocialOn({ search: '?recapsocial=1', storage: mem(), dev: false, hostname: 'highenergy.app' }), false, 'preview param does nothing on the live site')
assert.equal(recapSocialOn({ search: '?recapsocial=1', storage: mem(), dev: true, hostname: 'localhost' }), true)
assert.equal(recapSocialOn({ search: '', storage: mem(), dev: false, hostname: 'localhost' }), false)
const s = mem()
assert.equal(applyPreviewParam('?recapsocial=1', s), true)
assert.equal(recapSocialOn({ search: '', storage: s, dev: false, hostname: 'localhost' }), true, 'preview sticks on the device')
assert.equal(recapSocialOn({ search: '', storage: s, dev: false, hostname: 'highenergy.app' }), false, 'stored preview never applies on live')
assert.equal(applyPreviewParam('?recapsocial=0', s), false)
assert.equal(recapSocialOn({ enabled: true, search: '', storage: mem(), dev: false, hostname: 'highenergy.app' }), true)
assert.equal(recapSocialOn({ env: true, search: '', storage: mem(), dev: false, hostname: 'highenergy.app' }), true)

assert.equal(validateCommentInput('   ').ok, false)
assert.equal(validateCommentInput('  Great night  ').value, 'Great night')
assert.equal(validateCommentInput('x'.repeat(COMMENT_MAX_CHARS + 1)).ok, false)

const sorted = sortComments([
  { id: 'b', body: 'second', created_at: '2026-12-02T00:00:00Z' },
  { id: 'a', body: 'first', created_at: '2026-12-01T00:00:00Z' },
  { id: 'c', body: '  ', created_at: '2026-12-03T00:00:00Z' },
  null,
])
assert.deepEqual(sorted.map(c => c.id), ['a', 'b'])

assert.equal(canDeleteComment({ user_id: 'u1' }, { userId: 'u1' }), true)
assert.equal(canDeleteComment({ user_id: 'u1' }, { userId: 'u2' }), false)
assert.equal(canDeleteComment({ user_id: 'u1' }, { userId: 'u2', isAdmin: true }), true)
assert.equal(canDeleteComment({ user_id: 'u1' }, { userId: 'u2', isEventOwner: true }), true)
assert.equal(canDeleteComment({ user_id: 'u1' }, { userId: null, isAdmin: true }), false)

assert.equal(formatGoingCount(0), null)
assert.equal(formatGoingCount(null), null)
assert.equal(formatGoingCount(1), '1 going')
assert.equal(formatGoingCount(1234), '1,234 going')
assert.deepEqual(goingCountsMap([{ event_id: 'e1', going_count: 5 }, { event_id: 'e2', going_count: '0' }, {}]), { e1: 5, e2: 0 })

assert.equal(isRecapSocialSchemaMissing({ code: 'PGRST202' }), true)
assert.equal(isRecapSocialSchemaMissing({ message: 'Could not find the function public.list_recap_comments(p_event_id) in the schema cache' }), true)
assert.equal(isRecapSocialSchemaMissing({ code: '42501', message: 'permission denied' }), false)
assert.equal(commentErrorMessage({ message: 'not_past: Comments open once the event has passed' }), 'Comments open once the event has passed')

const now = new Date('2026-12-18T12:00:00Z')
assert.equal(formatCommentTime('2026-12-18T11:30:00Z', now), '30m')
assert.equal(formatCommentTime('2026-12-18T09:00:00Z', now), '3h')
assert.equal(formatCommentTime('2026-12-16T09:00:00Z', now), '2d')

console.log('recapSocial tests passed')
