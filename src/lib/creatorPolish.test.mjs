import assert from 'node:assert/strict'
import { approvalTone, pickApprovalNote, approvalCard, isDjOnly, postingRow, starterSteps, showStarter, statChips, statIds, readDismissed, writeDismissed, STARTER_KEY } from './creatorPolish.js'

// ---- approval notes
const ok = { id: 'n1', kind: 'role_request_reviewed', title: 'Your promoter access is approved. You can post events now.', created_at: '2026-12-17T10:00:00Z', read_at: null }
const no = { id: 'n2', kind: 'role_request_reviewed', title: 'Your promoter access request was not approved.', created_at: '2026-12-17T11:00:00Z', read_at: null }
assert.equal(approvalTone(ok), 'approved'); assert.equal(approvalTone(no), 'declined'); assert.equal(approvalTone({ kind: 'follow_alert', title: 'x' }), null); assert.equal(approvalTone(null), null)
assert.equal(pickApprovalNote([ok, no, { ...ok, id: 'n3', read_at: 'x', created_at: '2026-12-18T00:00:00Z' }, { kind: 'event_pending', title: 'a' }]).id, 'n2', 'newest unread review note')
assert.equal(pickApprovalNote([]), null); assert.equal(pickApprovalNote(null), null)
let c = approvalCard(ok, { canCreate: true })
assert.equal(c.heading, "You're approved"); assert.equal(c.body, ok.title); assert.deepEqual(c.cta, { label: 'Post your first event', to: '/create' })
c = approvalCard(ok, { canCreate: false }); assert.equal(c.heading, 'Request reviewed', 'access not loaded yet: no promise of a button that is not there'); assert.equal(c.cta.to, '/profile')
c = approvalCard({ ...ok, title: "You're verified as a DJ. Your page is linked to your account." }, { canCreate: false }); assert.equal(c.tone, 'approved')
c = approvalCard(no); assert.equal(c.tone, 'declined'); assert.equal(c.heading, 'Update on your request')
assert.equal(approvalCard({ kind: 'social_roundup' }), null)

// ---- Profile row for a DJ
assert.equal(isDjOnly(['dj']), true); assert.equal(isDjOnly(['dj', 'promoter']), false); assert.equal(isDjOnly([]), false); assert.equal(isDjOnly(undefined), false)
assert.equal(postingRow({ roles: [], canCreate: true }), null)
assert.deepEqual(postingRow({ roles: [], canCreate: false, pending: false, denied: false }), { title: 'Posting access', hint: null, link: 'Request' })
assert.equal(postingRow({ roles: [], canCreate: false, pending: true }).link, 'Pending')
assert.equal(postingRow({ roles: [], canCreate: false, denied: true }).link, 'Request again')
const dj = postingRow({ roles: ['dj'], canCreate: false }); assert.match(dj.title, /own party/); assert.match(dj.hint, /DJ page is verified/)

// ---- checklist
const ev = (o = {}) => ({ id: 'e' + Math.random(), status: 'active', ...o })
let s = starterSteps([], {})
assert.deepEqual(s.steps.map((x) => x.done), [false, false, false, false]); assert.equal(s.done, 0); assert.equal(s.total, 4); assert.equal(s.complete, false)
s = starterSteps([ev()], {}); assert.deepEqual(s.steps.map((x) => x.done), [true, false, false, false])
s = starterSteps([ev({ genres: ['afrobeats'] })], {}); assert.equal(s.steps[1].done, true)
s = starterSteps([ev({ genres: [], occasions: [], themes: [] })], {}); assert.equal(s.steps[1].done, false, 'empty arrays are not categories')
assert.equal(starterSteps([ev({ rsvp_enabled: true })]).steps[2].done, true)
assert.equal(starterSteps([ev({ ticket_url: 'https://x.test' })]).steps[2].done, true)
assert.equal(starterSteps([ev({ ticket_url: '' })]).steps[2].done, false)
assert.equal(starterSteps([ev({ status: 'removed' })]).steps[0].done, false, 'a removed event does not count')
assert.equal(starterSteps([ev({ removed_at: 'x' })]).steps[0].done, false)
assert.equal(starterSteps([ev()], { a: { door: true } }).steps[3].done, true)
assert.equal(starterSteps([ev()], { a: { door: false, passes: 1 } }).steps[3].done, true)
assert.equal(starterSteps([ev()], { a: { door: null, passes: null } }).steps[3].done, false, 'unknown is not done')
s = starterSteps([ev({ genres: ['x'], rsvp_enabled: true })], { a: { door: true } }); assert.equal(s.complete, true); assert.equal(s.done, 4)

assert.equal(showStarter({ canCreate: true, isAdmin: false, eventCount: 12, dismissed: false, complete: false }), true, 'a non-admin creator sees it whatever the count')
assert.equal(showStarter({ canCreate: true, isAdmin: true, eventCount: 12, dismissed: false, complete: false }), false, 'an admin with many events does not')
assert.equal(showStarter({ canCreate: true, isAdmin: true, eventCount: 1, dismissed: false, complete: false }), true)
assert.equal(showStarter({ canCreate: false, isAdmin: false, eventCount: 0, dismissed: false, complete: false }), false)
assert.equal(showStarter({ canCreate: true, isAdmin: false, eventCount: 0, dismissed: true, complete: false }), false)
assert.equal(showStarter({ canCreate: true, isAdmin: false, eventCount: 3, dismissed: false, complete: true }), false)
const mem = {}; const store = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = v } }
assert.equal(readDismissed(store), false); writeDismissed(store); assert.equal(mem[STARTER_KEY], '1'); assert.equal(readDismissed(store), true)
assert.equal(readDismissed({ getItem() { throw new Error('blocked') } }), false); writeDismissed(null); assert.equal(readDismissed(null), false)

// ---- stats
assert.deepEqual(statChips(null), []); assert.deepEqual(statChips({ guests: 0, checked_in: 0, pass_claims: 0 }), [])
assert.deepEqual(statChips({ guests: 12, checked_in: 5, pass_claims: 3 }, {}).map((x) => x.n + ' ' + x.label), ['12 RSVPs', '5 checked in', '3 pass claims'])
assert.deepEqual(statChips({ guests: 1, checked_in: 0, pass_claims: null }, { sell_tickets: true }).map((x) => x.n + ' ' + x.label), ['1 ticket'])
assert.deepEqual(statChips({ guests: 1, pass_claims: 1 }).map((x) => x.label), ['RSVP', 'pass claim'])
const many = Array.from({ length: 40 }, (_, i) => ({ id: 'id' + i, rsvp_enabled: true }))
assert.equal(statIds(many).length, 25); assert.deepEqual(statIds([{ id: 'a' }, { id: 'b', rsvp_enabled: true }, { id: 'c', sell_tickets: true, status: 'removed' }, { id: 'd', sell_tickets: true }]), ['b', 'd'])
console.log('creator polish tests passed')
