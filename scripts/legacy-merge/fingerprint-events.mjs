import { writeFileSync, readFileSync } from 'node:fs'
import { fingerprintEvent } from '../backfill_flyer_fingerprints.mjs'
const events = JSON.parse(readFileSync('' + (process.env.MERGE_DATA || '/workspace/high-energy/auth-dedup-pg/merge') + '/events.json', 'utf8')).filter(e => e.flyer_url)
const out = new Array(events.length); let next = 0
await Promise.all(Array.from({ length: 6 }, async () => { while (next < events.length) { const i = next++; const r = await fingerprintEvent(events[i]); out[i] = r.fp ? { id: events[i].id, fp: r.fp } : { id: events[i].id, error: r.error } } }))
writeFileSync('' + (process.env.MERGE_DATA || '/workspace/high-energy/auth-dedup-pg/merge') + '/fps.json', JSON.stringify(out))
console.log(out.length, out.filter(o => o.error).length)
