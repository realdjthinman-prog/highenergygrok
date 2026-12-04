import assert from 'node:assert/strict'
import handler, { sweep } from './storage-sweep.js'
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
console.log('storage-sweep tests passed')
