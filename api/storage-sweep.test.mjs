import assert from 'node:assert/strict'
import handler, { sweep, sweepParty, sweepPasses } from './storage-sweep.js'
const U = '00000000-0000-4000-a000-000000000001'
function mockFetch({ due, deleteOk = true }) {
  const calls = []
  const f = async (url, opts) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null })
    if (url.endsWith('/rpc/storage_cleanup_due')) return { ok: true, json: async () => due }
    if (url.endsWith('/rpc/storage_cleanup_done')) return { ok: true, json: async () => 1 }
    if (url.endsWith('/storage/v1/object/flyers')) return { ok: deleteOk, status: deleteOk ? 200 : 500, json: async () => [] }
    return { ok: false, status: 404 }
  }
  return { f, calls }
}
let m = mockFetch({ due: [{ id: 1, bucket: 'flyers', path: `u/${U}/old.jpg` }, { id: 2, bucket: 'flyers', path: 'storage/flyers/legacy.jpg' }, { id: 3, bucket: 'other', path: `u/${U}/x.jpg` }] })
let r = await sweep({ key: 'k', fetchImpl: m.f })
assert.deepEqual(r, { due: 1, deleted: 1 })
const del = m.calls.find(c => c.method === 'DELETE')
assert.deepEqual(del.body, { prefixes: [`u/${U}/old.jpg`] }, 'only safe paths in our own folders are deleted')
assert.deepEqual(m.calls.at(-1).body, { p_ids: [1] })
m = mockFetch({ due: [{ id: 5, bucket: 'flyers', path: `u/${U}/a.jpg` }], deleteOk: false })
r = await sweep({ key: 'k', fetchImpl: m.f }); assert.equal(r.deleted, 0); assert.match(m.calls.at(-1).body.p_error, /500/)
m = mockFetch({ due: [] }); r = await sweep({ key: 'k', fetchImpl: m.f }); assert.deepEqual(r, { due: 0, deleted: 0 }); assert.ok(!m.calls.some(c => c.method === 'DELETE'))
const res = () => ({ statusCode: 0, setHeader() {}, end(b) { this.body = b } })
let out = res(); await handler({ headers: {} }, out, { env: { CRON_SECRET: 's', SUPABASE_SERVICE_ROLE_KEY: 'k' } }); assert.equal(out.statusCode, 401)
out = res(); await handler({ headers: { authorization: 'Bearer s' } }, out, { env: { CRON_SECRET: 's' } }); assert.equal(out.statusCode, 500)
out = res(); await handler({ headers: { authorization: 'Bearer s' } }, out, { env: { CRON_SECRET: 's', SUPABASE_SERVICE_ROLE_KEY: 'k' }, fetch: mockFetch({ due: [] }).f }); assert.equal(out.statusCode, 200)
// Birthday package photos (private bucket): what the database says is due is deleted, and only then marked done
{
  const P = (n) => 'party/' + U.replace(/0$/, '2') + '/stamp-' + n + '-orig.jpg'
  const calls = []; const dels = []
  const f = async (url, opts) => {
    const body = opts.body ? JSON.parse(opts.body) : null; calls.push({ url, body })
    if (url.endsWith('/rpc/tkt_party_sweep')) return { ok: true, json: async () => ({ upload_keys: [P('a'), '../etc/passwd', 'party/x/y'], photos: [{ id: 'p1', keys: [P('b'), P('c')] }, { id: 'p2', keys: [P('d')] }, { id: 'bad', keys: ['u/not-party.jpg'] }] }) }
    if (url.endsWith('/rpc/tkt_party_sweep_done')) return { ok: true, json: async () => true }
    return { ok: false, status: 404 }
  }
  const r2 = { del: async (k) => { if (k === P('d')) throw new Error('r2 down'); dels.push(k) } }
  const out = await sweepParty({ key: 'k', fetchImpl: f, r2 })
  assert.deepEqual(dels, [P('a'), P('b'), P('c')], 'only well-formed party keys are deleted')
  assert.deepEqual(out, { uploads: 1, photos: 1, failed: 1 })
  assert.deepEqual(calls.at(-1).body, { p_upload_keys: [P('a')], p_party_ids: ['p1'] }, 'a photo whose delete failed stays for the next run')
  const none = await sweepParty({ key: 'k', fetchImpl: async () => ({ ok: false, status: 404 }), r2 })
  assert.equal(none, null, 'before birthday_packages.sql is applied there is nothing to do')
}
{ // promoter passes: reported only when something changed; an unapplied SQL (404) or a network error is silent
  const mk = (j, ok = true) => async (url) => (url.endsWith('/rpc/tkt_pass_sweep') ? { ok, status: ok ? 200 : 404, json: async () => j } : { ok: false, status: 404 })
  assert.deepEqual(await sweepPasses({ key: 'k', fetchImpl: mk({ closed: 2, orders_released: 3 }) }), { closed: 2, released: 3 })
  assert.equal(await sweepPasses({ key: 'k', fetchImpl: mk({ closed: 0, orders_released: 0 }) }), null, 'nothing changed: nothing reported')
  assert.equal(await sweepPasses({ key: 'k', fetchImpl: mk(null, false) }), null, 'before promoter_passes.sql is applied')
  assert.equal(await sweepPasses({ key: 'k', fetchImpl: async () => { throw new Error('down') } }), null)
}
console.log('storage-sweep tests passed')
