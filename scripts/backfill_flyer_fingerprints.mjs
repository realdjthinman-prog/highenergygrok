#!/usr/bin/env node
// Backfill flyer fingerprints for existing events. READ ONLY against Supabase: it reads public event rows with the
// anon key and downloads the public flyer images (our flyers bucket, or highenergy.app for legacy rows). It writes
// two local files and changes nothing in the database:
//
//   supabase/deploy/backfill_flyer_fingerprints.sql   paste in the SQL editor AFTER 20261209010000_flyer_fingerprints.sql
//   docs/auth-flyer-dedup/backfill-report.md          collisions, near-duplicates and same-series distances (calibration)
//
// Usage: node scripts/backfill_flyer_fingerprints.mjs [--limit N] [--concurrency 6] [--out-sql path] [--out-report path]
// Uses the same fingerprint module as api/fingerprint.js (api/_lib/fingerprint.js), so the hashes are comparable.
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { fingerprintImage, hamming } from '../api/_lib/fingerprint.js'
import { flyerAbsolute, SUPABASE_FLYERS } from '../src/lib/flyer.js'
import { EVENT_SELECT } from '../src/lib/eventColumns.js'

const SUPABASE_URL = 'https://amcigukirevotwxzjlxq.supabase.co'
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'
const THRESHOLD = 10

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def }
const LIMIT = Number(arg('limit', 0)) || Infinity
const CONC = Number(arg('concurrency', 6))
const OUT_SQL = arg('out-sql', 'supabase/deploy/backfill_flyer_fingerprints.sql')
const OUT_REPORT = arg('out-report', 'docs/auth-flyer-dedup/backfill-report.md')

export const sqlStr = (s) => s == null ? 'null' : `'${String(s).replace(/'/g, "''")}'`

export async function fetchEvents(fetchImpl = fetch, limit = Infinity) {
  const rows = []
  for (let from = 0; rows.length < limit; from += 1000) {
    const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/events?select=${EVENT_SELECT}&order=event_date.asc,id.asc`, {
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, Range: `${from}-${from + 999}`, 'Range-Unit': 'items' } })
    if (!r.ok) throw new Error(`events read failed: ${r.status}`)
    const page = await r.json()
    rows.push(...page)
    if (page.length < 1000) break
  }
  return rows.slice(0, limit)
}

// our bucket objects behind a URL (for flyer_storage_paths); legacy highenergy.app URLs are never ours to delete
export function bucketPath(url) { return typeof url === 'string' && url.startsWith(SUPABASE_FLYERS) ? url.slice(SUPABASE_FLYERS.length).split('?')[0] : null }

async function download(url, fetchImpl, tries = 2) {
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 25000)
      const r = await fetchImpl(url, { signal: ctl.signal, headers: { 'user-agent': 'HighEnergy-fingerprint-backfill/1' } }).finally(() => clearTimeout(t))
      if (!r.ok) { if (r.status === 404 || i === tries - 1) throw new Error(`HTTP ${r.status}`); continue }
      return Buffer.from(await r.arrayBuffer())
    } catch (e) { if (i === tries - 1) throw e }
  }
}

export async function fingerprintEvent(ev, fetchImpl = fetch) {
  const poster = flyerAbsolute(ev.flyer_url)
  if (!poster) return { ev, error: 'no flyer_url' }
  try {
    const buf = await download(poster, fetchImpl)
    const fp = await fingerprintImage(buf)
    const animated = ev.flyer_media_type && ev.flyer_media_type !== 'image' && ev.flyer_media_url
    if (animated) {
      const orig = await download(flyerAbsolute(ev.flyer_media_url), fetchImpl)
      fp.sha256 = createHash('sha256').update(orig).digest('hex'); fp.bytes = orig.length; fp.mime = ev.flyer_media_type === 'video' ? 'video/*' : fp.mime
    }
    const paths = [bucketPath(ev.flyer_url), animated ? bucketPath(ev.flyer_media_url) : null].filter(Boolean)
    return { ev, fp, paths }
  } catch (e) { return { ev, error: String(e?.message || e).slice(0, 200) } }
}

async function pool(items, n, fn, onDone) {
  const out = new Array(items.length); let next = 0, done = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); onDone?.(++done, items.length) }
  }))
  return out
}

const live = (ev) => !ev.removed_at && ev.status !== 'removed'

// -> { sql, report, stats }
export function buildOutputs(results, { now = new Date() } = {}) {
  const ok = results.filter(r => r.fp)
  const failed = results.filter(r => r.error)
  // exact collisions
  const bySha = new Map()
  for (const r of ok) { const k = r.fp.sha256; if (!bySha.has(k)) bySha.set(k, []); bySha.get(k).push(r) }
  const skipHash = new Set() // later events that would break the (flyer_hash, event_date) unique index
  const sameDate = [], otherDate = []
  for (const group of bySha.values()) {
    if (group.length < 2) continue
    const byDate = new Map()
    for (const r of group) { const d = String(r.ev.event_date).slice(0, 10); if (!byDate.has(d)) byDate.set(d, []); byDate.get(d).push(r) }
    for (const g of byDate.values()) {
      const lv = g.filter(r => live(r.ev))
      if (lv.length > 1) { sameDate.push(lv); lv.slice(1).forEach(r => skipHash.add(r.ev.id)) }
    }
    if (byDate.size > 1) otherDate.push(group)
  }
  // near duplicates (different file, same picture) and same-series distances
  const near = [], seriesD = [], crossD = []
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) {
    const a = ok[i], b = ok[j]
    if (a.fp.sha256 === b.fp.sha256) continue
    const d = hamming(a.fp.phash, b.fp.phash)
    const sameSeries = a.ev.recurring_group_id && a.ev.recurring_group_id === b.ev.recurring_group_id
    if (sameSeries) seriesD.push(d)
    else if ((i * 31 + j) % 97 === 0) crossD.push(d) // a deterministic ~1% sample of unrelated pairs
    if (d <= THRESHOLD) near.push({ a, b, d, sameDate: String(a.ev.event_date).slice(0, 10) === String(b.ev.event_date).slice(0, 10), sameSeries })
  }
  near.sort((x, y) => x.d - y.d)

  const lines = [
    '-- Generated by scripts/backfill_flyer_fingerprints.mjs on ' + now.toISOString() + '. Paste AFTER 20261209010000_flyer_fingerprints.sql.',
    '-- Only fills rows that have no fingerprint yet and whose flyer_url is unchanged. Each row is its own statement;',
    '-- a row that would collide with another live event on the same date is skipped with a NOTICE (see backfill-report.md).',
    "do $$ begin if to_regclass('public.storage_cleanup') is null then raise exception 'Run 20261209010000_flyer_fingerprints.sql first'; end if; end $$;",
  ]
  for (const r of ok) {
    const f = r.fp, id = r.ev.id
    const hash = skipHash.has(id) ? 'null' : sqlStr(f.sha256)
    lines.push(`do $$ begin update public.events set flyer_hash = ${hash}, flyer_phash = ${sqlStr(f.phash)}, flyer_width = ${f.width | 0}, flyer_height = ${f.height | 0}, ` +
      `flyer_bytes = ${f.bytes | 0}, flyer_mime = ${sqlStr(f.mime)}, flyer_fp_version = ${f.v | 0}, flyer_fp_verified = true` +
      (r.paths.length ? `, flyer_storage_paths = array[${r.paths.map(sqlStr).join(', ')}]::text[]` : '') +
      ` where id = ${sqlStr(id)} and flyer_url = ${sqlStr(r.ev.flyer_url)} and flyer_hash is null and flyer_phash is null; ` +
      `exception when unique_violation then raise notice 'skipped % (same flyer, same date as another event)', ${sqlStr(id)}; end $$;`)
  }
  lines.push("select count(*) filter (where flyer_phash is not null) as fingerprinted, count(*) filter (where flyer_phash is null and flyer_url is not null) as missing from public.events;")

  const hist = (ds) => { const h = {}; for (const d of ds) { const b = d <= 10 ? String(d) : d <= 16 ? '11-16' : d <= 24 ? '17-24' : '25+'; h[b] = (h[b] || 0) + 1 }; return h }
  const histTable = (h) => ['| distance | pairs |', '|---|---|', ...['0','1','2','3','4','5','6','7','8','9','10','11-16','17-24','25+'].filter(k => h[k]).map(k => `| ${k} | ${h[k]} |`)].join('\n')
  const evLabel = (r) => `${String(r.ev.event_date).slice(0, 10)} · ${String(r.ev.title || '(untitled)').slice(0, 60)} · \`${r.ev.id}\``
  const report = [
    '# Flyer fingerprint backfill report',
    '', `Generated ${now.toISOString()} (UTC) from public data. Threshold: dHash distance ≤ ${THRESHOLD}.`, '',
    `- events read: ${results.length}; fingerprinted: ${ok.length}; failed: ${failed.length}`,
    `- exact same file on the same date (duplicate events, flyer_hash left empty on the later ones): ${sameDate.length} group(s)`,
    `- exact same file on different dates (reused flyer; fine, different date = new event): ${otherDate.length} group(s)`,
    `- near-identical pictures with different files: ${near.length} pair(s) (${near.filter(n => n.sameDate).length} on the same date)`,
    '', '## Same file, same date (review: probably duplicate events)', '',
    ...(sameDate.length ? sameDate.map(g => '- ' + g.map(evLabel).join('\n  - ')) : ['none']),
    '', '## Same file, different dates', '',
    ...(otherDate.length ? otherDate.slice(0, 50).map(g => `- ${g.length} events: ` + g.map(r => String(r.ev.event_date).slice(0, 10)).join(', ') + ` (${String(g[0].ev.title || '').slice(0, 50)})`) : ['none']),
    '', '## Near-identical, different file (closest first, up to 100)', '',
    ...(near.length ? near.slice(0, 100).map(n => `- d=${n.d}${n.sameDate ? ' **same date**' : ''}${n.sameSeries ? ' (same series)' : ''}: ${evLabel(n.a)} ↔ ${evLabel(n.b)}`) : ['none']),
    '', '## Calibration: dHash distance between flyers of the SAME series (recurring_group_id)', '',
    'Weekly series often reuse a template, so small distances here are expected. The date gate stops them from merging.', '',
    seriesD.length ? histTable(hist(seriesD)) : 'no series pairs',
    '', '## Calibration: unrelated pairs (deterministic ~1% sample)', '', crossD.length ? histTable(hist(crossD)) : 'none',
    '', '## Failed downloads / unreadable files', '',
    ...(failed.length ? failed.map(r => `- \`${r.ev.id}\` ${r.ev.event_date}: ${r.error} (${String(r.ev.flyer_url || '').slice(0, 100)})`) : ['none']),
    '',
  ].join('\n')
  return { sql: lines.join('\n') + '\n', report, stats: { read: results.length, ok: ok.length, failed: failed.length, sameDate: sameDate.length, otherDate: otherDate.length, near: near.length, seriesPairs: seriesD.length } }
}

async function main() {
  const events = (await fetchEvents(fetch, LIMIT)).filter(e => e.flyer_url)
  process.stderr.write(`${events.length} events with a flyer\n`)
  const results = await pool(events, CONC, ev => fingerprintEvent(ev), (d, n) => { if (d % 50 === 0 || d === n) process.stderr.write(`  ${d}/${n}\n`) })
  const { sql, report, stats } = buildOutputs(results)
  for (const [p, body] of [[OUT_SQL, sql], [OUT_REPORT, report]]) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, body) }
  console.log(JSON.stringify(stats))
  console.log(`wrote ${OUT_SQL} and ${OUT_REPORT}`)
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1) })
