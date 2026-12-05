import assert from 'node:assert/strict'
import { buildOutputs, sqlStr, bucketPath } from './backfill_flyer_fingerprints.mjs'
const fp = (sha, phash) => ({ v: 1, sha256: sha.repeat(64 / sha.length), phash, width: 100, height: 200, bytes: 5, mime: 'image/jpeg' })
const r = (id, date, f, extra = {}) => ({ ev: { id, event_date: date, title: "O'Night", flyer_url: '/storage/flyers/' + id + '.jpg', ...extra }, fp: f, paths: [] })
const results = [
  r('e1', '2026-01-02', fp('a', '0000000000000000'), { recurring_group_id: 'g' }),
  r('e2', '2026-01-02', fp('a', '0000000000000000')),           // same file same date -> hash skipped
  r('e3', '2026-01-09', fp('a', '0000000000000000')),           // same file other date
  r('e4', '2026-01-16', fp('b', '000000000000000f'), { recurring_group_id: 'g' }), // near (d=4), same series
  r('e5', '2026-01-16', fp('c', 'ffffffffffffffff')),
  { ev: { id: 'e6', event_date: '2026-01-01', flyer_url: '/x.jpg' }, error: 'HTTP 404' },
]
const { sql, report, stats } = buildOutputs(results, { now: new Date('2026-12-04T00:00:00Z') })
assert.deepEqual(stats, { read: 6, ok: 5, failed: 1, sameDate: 1, otherDate: 1, near: 3, seriesPairs: 1 })
assert.ok(sql.includes("flyer_hash = null") && sql.split('\n').filter(l => l.includes("id = 'e2'"))[0].includes('flyer_hash = null'), 'later same-date dup gets no hash')
assert.ok(sql.split('\n').filter(l => l.includes("id = 'e1'"))[0].includes(`flyer_hash = '${'a'.repeat(64)}'`))
assert.ok(sql.includes('exception when unique_violation'), 'each row guarded')
assert.ok(sql.includes("flyer_url = '/storage/flyers/e1.jpg' and flyer_hash is null"), 'only unchanged, unfilled rows')
assert.match(report, /d=4 .*same series/); assert.match(report, /HTTP 404/)
assert.equal(sqlStr("O'N"), "'O''N'"); assert.equal(sqlStr(null), 'null')
assert.equal(bucketPath('https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/u/x/a.jpg'), 'u/x/a.jpg')
assert.equal(bucketPath('https://highenergy.app/storage/flyers/a.jpg'), null, 'legacy files are never listed for cleanup')
console.log('backfill tests passed')
