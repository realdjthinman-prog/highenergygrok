#!/usr/bin/env node
// Test helper (supabase/tests/run_r2_media.sh).
//   node scripts/r2-keys-parity.mjs history <export dir>   -> SQL inserting the legacy flyer_history rows (local test DB only)
//   node scripts/r2-keys-parity.mjs compare <file>         -> checks JS legacySource == SQL he_private.media_source
//        <file>: one JSON object per line {v, key, src, alt, origin} produced by psql from the SQL function
import { readFileSync } from 'node:fs'
import { legacySource } from '../src/lib/mediaKeys.js'
import { parseCsv } from './r2-inventory.mjs'

const [mode, arg] = process.argv.slice(2)
const lit = v => (v == null || v === '' ? 'null' : `'${String(v).replace(/'/g, "''")}'`)
if (mode === 'history') {
  const rows = parseCsv(readFileSync(`${arg}/extra_flyer_history.csv`, 'utf8'))
  console.log('insert into public.flyer_history (legacy_id, url, original_url, archived_at) values')
  console.log(rows.map(r => `(${lit(r.id)}, ${lit(r.flyer_url)}, ${lit(r.flyer_url)}, ${lit(r.archived_at)})`).join(',\n') + '\non conflict do nothing;')
} else if (mode === 'compare') {
  let n = 0, mapped = 0; const bad = []
  for (const line of readFileSync(arg, 'utf8').split('\n').filter(Boolean)) {
    const s = JSON.parse(line); n++
    const j = legacySource(s.v)
    const sql = s.key ? { key: s.key, src: s.src, alt: s.alt ?? null, origin: s.origin } : null
    if (j) mapped++
    if (JSON.stringify(j) !== JSON.stringify(sql)) bad.push({ v: s.v, js: j, sql })
  }
  if (bad.length) { console.error(JSON.stringify(bad.slice(0, 5), null, 1)); console.error(`FAIL parity: ${bad.length} of ${n} differ`); process.exit(1) }
  console.log(`   key parity: JS == SQL on ${n} values (${mapped} are our files)`)
} else { console.error('usage: history <dir> | compare <file>'); process.exit(2) }
