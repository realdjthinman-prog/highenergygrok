// "Add a flyer" on an existing event: what is sent, what the owner is told, and the read / compare flow. Run: node src/lib/addFlyer.test.mjs
import assert from 'node:assert/strict'
import { addFlyerPayload, addFlyerArgs, assessAddFlyer, discardAdded, flyerReadLines, hitOnEvent, readFlyerForEvent } from './addFlyer.js'

const analysis = {
  title: 'Night: DJ Kay', event_date: '2026-12-12', start_time: '23:00', end_time: '', venue: 'Club', venue_address: '1 Main St', city: 'Detroit', state: 'MI',
  entertainers: ['DJ Kay'], hosts: [], promoters: ['Promo Co'], sponsors: [], genre_tags: [], ig_tags: [], year_inferred: true,
  ticket_pricing_tiers: [{ name: '', price: 20 }], description: null,
  moderation: { level: 'low', flagged: [], read_id: '11111111-1111-1111-1111-111111111111' },
}
const media = { flyer_url: 'https://cdn.example/u/1/a.jpg', flyer_media_type: 'image', flyer_media_url: null, storage_paths: ['u/1/a.jpg'] }

// ── payload: mirrors the flyer; nothing invented ──
const mod = { level: 'low', readId: '11111111-1111-1111-1111-111111111111' }
const pl = addFlyerPayload(analysis, media, mod)
assert.equal(pl.p_event.title, 'Night: DJ Kay'); assert.equal(pl.p_event.start_time, '23:00'); assert.equal(pl.p_event.flyer_url, media.flyer_url)
assert.deepEqual(pl.p_event.performers, ['DJ Kay']); assert.equal(pl.p_event.moderation_read_id, mod.readId)
assert.ok(!('end_time' in pl.p_event) && !('description' in pl.p_event), 'what the flyer does not print is left out, not filled in')
assert.deepEqual(pl.p_event.ticket_pricing_tiers, [{ name: '', price: 20 }], 'an unlabeled price stays unlabeled (no "General Admission")')
assert.deepEqual(pl.p_people.map(p => [p.name, p.role]), [['DJ Kay', 'entertainer'], ['Promo Co', 'promoter']])
assert.equal(pl.p_extracted.ai.year_inferred, true, 'the whole reading (incl. the inferred-year note) is kept on the flyer')
assert.ok(!('moderation_read_id' in addFlyerPayload(analysis, media, { level: 'none', readId: null }).p_event))

// ── arguments: the same submit_flyer call Create makes for /create?event=<id>, choice add_promo ──
const ev = { id: 'e1', title: 'Night' }
const args = addFlyerArgs({ payload: pl, media, serverFp: { sha256: 'a'.repeat(64), v: 1 }, browserSha: null }, ev)
assert.deepEqual(args.p_choice, { action: 'add_promo', event_id: 'e1' }); assert.equal(args.p_venue, null); assert.deepEqual(args.p_corrections, [])
assert.equal(args.p_fp.sha256, 'a'.repeat(64)); assert.deepEqual(args.p_fp.storage_paths, ['u/1/a.jpg']); assert.equal(args.p_extracted, pl.p_extracted)
assert.equal(addFlyerArgs({ payload: pl, media, serverFp: null, browserSha: 'b'.repeat(64) }, ev).p_fp.sha256, 'b'.repeat(64), 'no signed fingerprint: the browser SHA, unverified (as Create does)')

// ── exact file already on this event ──
assert.equal(hitOnEvent([{ event_id: 'x' }, { event_id: 'e1', as: 'promo' }], 'e1').as, 'promo')
assert.equal(hitOnEvent([{ event_id: 'x' }], 'e1'), null); assert.equal(hitOnEvent(null, 'e1'), null)
let a = assessAddFlyer({ hit: { event_id: 'e1', as: 'primary' } })
assert.equal(a.kind, 'duplicate'); assert.equal(a.canAdd, false); assert.match(a.body, /main flyer/)
assert.match(assessAddFlyer({ hit: { as: 'promo' } }).body, /other flyers/)

// ── what differs ──
const sibling = { material: [{ field: 'start_time', before: '21:00', after: '23:00' }], additive: [{ field: 'entertainer', add: ['DJ Kay'] }] }
a = assessAddFlyer({ diff: sibling })
assert.equal(a.kind, 'sibling'); assert.equal(a.canAdd, true); assert.equal(a.addLabel, 'Add as another flyer for this event'); assert.match(a.body, /entertainers \/ starts/)
assert.deepEqual(a.rows.map(r => [r.label, r.after]), [['Starts', '11 PM'], ['Entertainers', '+ DJ Kay']])
assert.match(a.note, /stays with this flyer only/)
a = assessAddFlyer({ diff: { material: [{ field: 'event_date', before: '2026-12-12', after: '2026-12-19' }], additive: [] } })
assert.equal(a.kind, 'different_event'); assert.match(a.title, /different date/); assert.match(a.addLabel, /add it anyway/); assert.equal(a.canAdd, true)
assert.equal(assessAddFlyer({ diff: { material: [{ field: 'event_date' }, { field: 'venue', before: 'A', after: 'B' }], additive: [] } }).title, 'This flyer shows a different date and venue')
a = assessAddFlyer({ diff: { material: [], additive: [] } })
assert.equal(a.kind, 'nothing_new'); assert.equal(a.canAdd, true); assert.equal(a.rows.length, 0)
a = assessAddFlyer({ diff: { material: [], additive: [{ field: 'ticket_url', before: null, after: 'https://t.example' }] } })
assert.equal(a.kind, 'extra'); assert.equal(a.rows.length, 1)
a = assessAddFlyer({ diff: { material: [{ field: 'status', before: 'active', after: 'cancelled' }], additive: [] } })
assert.equal(a.kind, 'extra', 'a flyer that says CANCELLED is the same event, not a different one')
assert.equal(assessAddFlyer({}).kind, 'nothing_new')

// ── what the flyer says: straight from the reading ──
assert.deepEqual(flyerReadLines(analysis), [['Title', 'Night: DJ Kay'], ['Date', '2026-12-12 (year inferred)'], ['Starts', '23:00'], ['Entertainers', 'DJ Kay'], ['Venue', 'Club']])
assert.deepEqual(flyerReadLines({ title: ' ', entertainers: [{ name: 'A' }, 'B'] }), [['Entertainers', 'A, B']]); assert.deepEqual(flyerReadLines(null), [])

// ── the flow (fakes for the browser parts) ──
const calls = []
function deps(over = {}) {
  const supabase = { rpc: async (name, a) => { calls.push([name, a]); return name === 'reread_flyer' ? { data: { diff: sibling }, error: null } : { data: null, error: null } } }
  return {
    supabase, auth: { accessToken: 'jwt', userId: 'u1' },
    prepareFlyerMedia: async () => ({ kind: 'image', analyseKind: 'image', frames: [{ base64: 'xx', mimeType: 'image/jpeg' }], duration: null, uploadFile: null }),
    uploadFlyerMedia: async () => media,
    serverFingerprint: async () => ({ sha256: 'a'.repeat(64) }),
    sha256OfBlob: async () => 'b'.repeat(64),
    precheckDuplicate: async () => [],
    analyse: async ({ body, accessToken }) => { calls.push(['analyse', { body, accessToken }]); return analysis },
    ...over,
  }
}
const file = { name: 'a.jpg', type: 'image/jpeg', size: 10 }
const steps = []
let r = await readFlyerForEvent({ file, ev, deps: deps(), onStep: s => steps.push(s) })
assert.equal(r.stage, 'ready'); assert.equal(r.assessment.kind, 'sibling'); assert.deepEqual(r.diff, sibling)
assert.deepEqual(steps, ['Preparing the flyer', 'Uploading', 'Checking for duplicates', 'Reading the flyer', 'Comparing with the event'])
const an = calls.find(c => c[0] === 'analyse')[1]
assert.equal(an.body.event_id, 'e1', 'the event rides along so its owner passes the role gate'); assert.equal(an.accessToken, 'jwt')
const dry = calls.find(c => c[0] === 'reread_flyer')[1]
assert.equal(dry.p_apply, false, 'comparing never writes'); assert.equal(dry.p_event_id, 'e1'); assert.equal(dry.p_event.flyer_url, media.flyer_url)
assert.ok(!calls.some(c => c[0] === 'submit_flyer'), 'nothing is saved while reading')

// exact same file already on this event: stop before reading it (no AI call)
calls.length = 0
r = await readFlyerForEvent({ file, ev, deps: deps({ precheckDuplicate: async (_s, sha) => { assert.equal(sha, 'a'.repeat(64), 'the signed sha of the stored bytes'); return [{ event_id: 'e1', as: 'promo' }] } }) })
assert.equal(r.stage, 'duplicate'); assert.equal(r.assessment.canAdd, false); assert.ok(!calls.some(c => c[0] === 'analyse'))
// the same file on ANOTHER event is not this event's duplicate
r = await readFlyerForEvent({ file, ev, deps: deps({ precheckDuplicate: async () => [{ event_id: 'other', as: 'primary' }] }) })
assert.equal(r.stage, 'ready')
// no signed fingerprint: the browser SHA is used for the check and sent along
let seenSha
r = await readFlyerForEvent({ file, ev, deps: deps({ serverFingerprint: async () => null, precheckDuplicate: async (_s, sha) => { seenSha = sha; return [] } }) })
assert.equal(seenSha, 'b'.repeat(64)); assert.equal(r.browserSha, 'b'.repeat(64)); assert.equal(r.serverFp, null)
// a serverFingerprint that throws never blocks
r = await readFlyerForEvent({ file, ev, deps: deps({ serverFingerprint: async () => { throw new Error('down') } }) })
assert.equal(r.stage, 'ready')
// content rules: a high read stops here
r = await readFlyerForEvent({ file, ev, deps: deps({ analyse: async () => ({ blocked: true, moderation: { level: 'high', strikes: 1 } }) }) })
assert.equal(r.stage, 'blocked'); assert.equal(r.mod.strikes, 1); assert.ok(!r.payload)
// HEIC etc.: the converted file is the one uploaded
let uploadedWith
await readFlyerForEvent({ file, ev, deps: deps({ prepareFlyerMedia: async () => ({ kind: 'image', analyseKind: 'image', frames: [{ base64: 'xx', mimeType: 'image/jpeg' }], uploadFile: { name: 'a.jpg' } }), uploadFlyerMedia: async (_s, f) => { uploadedWith = f; return media } }) })
assert.equal(uploadedWith.name, 'a.jpg')
// failures after the upload say which file to give back
await assert.rejects(readFlyerForEvent({ file, ev, deps: deps({ analyse: async () => { throw Object.assign(new Error('timeout'), { status: 504 }) } }) }), e => e.uploaded === media && e.status === 504)
const sb = deps({ supabase: { rpc: async (n) => (n === 'reread_flyer' ? { data: null, error: { message: 'Only the event’s owner can re-read its flyer', code: '42501' } } : {}) } })
await assert.rejects(readFlyerForEvent({ file, ev, deps: sb }), e => e.uploaded === media && e.code === '42501')
await assert.rejects(readFlyerForEvent({ file, ev, deps: deps({ uploadFlyerMedia: async () => { throw new Error('storage down') } }) }), e => e.uploaded === undefined, 'nothing uploaded, nothing to give back')

// giving the file back
const given = []
await discardAdded({ rpc: async (n, a) => { given.push([n, a]) } }, { media })
assert.deepEqual(given, [['discard_uploads', { p_paths: ['u/1/a.jpg'] }]])
given.length = 0; await discardAdded({ rpc: async (n, a) => { given.push(n) } }, { media: { storage_paths: [] } }); await discardAdded({ rpc: async () => {} }, null)
assert.deepEqual(given, [], 'nothing to give back')
await discardAdded({ rpc: async () => { throw new Error('x') } }, { media }) // never throws
console.log('addFlyer tests passed')
