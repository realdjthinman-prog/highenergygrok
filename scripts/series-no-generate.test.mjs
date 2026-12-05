// Guard for the series hard rule: NOTHING creates event rows on its own. Occurrences are only ever real uploads.
// Static scan: fails if the series migration / cleanup SQL inserts into events, or if app code inserts event rows
// from anywhere other than the publish flow (rpc publish_event).
import assert from 'node:assert'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const read = p => readFileSync(join(root, p), 'utf8')
const stripSql = s => s.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
const walk = (d, out = []) => {
  for (const f of readdirSync(join(root, d))) {
    const p = join(d, f)
    if (statSync(join(root, p)).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

// 1. SQL: series migration + cleanup scripts never insert / copy event rows
const sqlFiles = ['supabase/migrations/20261207100000_series_auto_detect.sql']
// Task Runner owns generated-copy removal (supabase/optional on original-feed-rules). This branch has no cleanup SQL.
for (const f of sqlFiles) {
  const sql = stripSql(read(f))
  assert.ok(!/\binsert\s+into\s+(public\.)?events\b/i.test(sql), `${f} must not insert into events`)
  assert.ok(!/\bcopy\s+(public\.)?events\b/i.test(sql), `${f} must not copy events`)
  assert.ok(!/\bdelete\s+from\s+(public\.)?events\b/i.test(sql), `${f} must not delete events (hide, never delete)`)
  assert.ok(!/\bon\s+conflict\b[\s\S]{0,80}\bevents\b/i.test(sql), `${f} must not upsert events`)
}

// 2. the only writes the series SQL makes to events are updates of the series / hide columns
const mig = stripSql(read(sqlFiles[0]))
const updates = [...mig.matchAll(/update\s+public\.events\s+(?:e\s+)?set\s+([\s\S]*?)\s+(?:from|where)\b/gi)].map(m => m[1])
assert.ok(updates.length >= 5, 'scan found the migration updates')
const allowedCol = /^(recurring_group_id|series_match_\w+|series_matched_at|series_opt_out|is_hidden|hidden_\w+|is_recurring|recurring_\w+|updated_at|inserted_via)$/
for (const u of updates) {
  for (const m of u.matchAll(/(?:^|,)\s*(\w+)\s*=/g)) assert.ok(allowedCol.test(m[1]), `unexpected column write in series SQL: ${m[1]}`)
}
assert.ok(!/\b(flyer_url|performers|description|ticket_pricing_tiers|start_time|end_time)\s*=/i.test(updates.join(' ')), 'linking must never copy flyer / lineup / description / tickets / times between dates')

// 3. app code: no client-side event inserts or "next date" generators
for (const f of walk('src').filter(f => /\.(jsx?|mjs|ts)$/.test(f) && !f.endsWith('.test.mjs'))) {
  const src = read(f)
  assert.ok(!/from\(\s*['"]events['"]\s*\)\s*\.\s*(insert|upsert)\b/.test(src), `${f} inserts events from the client`)
  assert.ok(!/\b(createNextEvent|createNextOccurrence|generateOccurrences|generateNextDates|repeatEvent|duplicateEvent)\b/.test(src), `${f} looks like an occurrence generator`)
}
console.log('series no-generation guard OK')
