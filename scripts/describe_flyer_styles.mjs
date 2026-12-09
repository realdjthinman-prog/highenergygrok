#!/usr/bin/env node
// Event generation, stage 1: have Grok vision describe each flyer's look (palette, layout, typography, themes ...).
// Admin tool, run by hand on a machine that has the xAI key. Docs: docs/event-generation/README.md
//
//   XAI_API_KEY=... node scripts/describe_flyer_styles.mjs [--limit 20] [--diverse] [--years 2] [--concurrency 3]
//        [--model grok-4.3] [--out docs/event-generation/flyer-styles.ndjson] [--sql supabase/deploy/event-generation/flyer_styles_data.sql]
//        [--write-db] [--redo] [--include-hidden] [--include-memorial] [--dry-run]
//
// Reads events (anon key by default, or SUPABASE_SERVICE_ROLE_KEY when set), keeps those whose coalesce(starts_at, event_date)
// is within the last --years (default 2) or upcoming, with an image flyer that is not hidden / removed.
// Idempotent: an event already in --out (and, with a service key, already in public.flyer_styles) is skipped unless --redo.
// Results are appended to --out (ndjson, one line per flyer) and written as an upsert SQL file for the SQL editor / MCP.
// --write-db upserts straight into public.flyer_styles and needs SUPABASE_SERVICE_ROLE_KEY (never printed or stored).
// The keys are only read from the environment and only ever sent as Authorization headers.
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { buildStyleRequest, parseStyle, inWindow, isDescribable, isMemorial, pickDiverse, styleSql, mapLimit, DEFAULT_MODEL, DEFAULT_YEARS, STYLE_SCHEMA_VERSION } from './flyerStyle.mjs'

const SUPABASE_URL = 'https://amcigukirevotwxzjlxq.supabase.co'
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'
const COLS = 'id,title,venue,category,event_date,starts_at,flyer_url,flyer_media_type,recurring_group_id,is_hidden,removed_at,flyer_designer,memorial_group_id'

const argv = process.argv.slice(2)
const has = (n) => argv.includes('--' + n)
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d }

export async function fetchEvents({ key, fetchImpl = fetch }) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/events?select=${COLS}&order=id.asc`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${from}-${from + 999}`, 'Range-Unit': 'items' } })
    if (!r.ok) throw new Error(`events read failed: ${r.status}`)
    const page = await r.json()
    rows.push(...page)
    if (page.length < 1000) break
  }
  return rows
}

async function dbDoneIds(serviceKey, fetchImpl = fetch) {
  const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/flyer_styles?select=event_id`, { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Range: '0-9999', 'Range-Unit': 'items' } })
  if (!r.ok) throw new Error(`flyer_styles read failed: ${r.status} (is the table created? supabase/migrations/20261224000000_flyer_styles.sql)`)
  return new Set((await r.json()).map(x => x.event_id))
}

async function describeOne(ev, { apiKey, model, fetchImpl = fetch, retries = 2 }) {
  let last
  for (let a = 0; a <= retries; a++) {
    if (a) await new Promise(r => setTimeout(r, 1500 * a))
    try {
      const res = await fetchImpl('https://api.x.ai/v1/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(buildStyleRequest({ imageUrl: ev.flyer_url, model })), signal: AbortSignal.timeout(120_000),
      })
      const text = await res.text()
      if (!res.ok) { last = new Error(`Grok API ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 200)}`); if (res.status === 429 || res.status >= 500) continue; throw last }
      const style = parseStyle(text.startsWith('{') ? JSON.parse(text) : text)
      if (!style) { last = new Error('unusable Grok output'); continue }
      return style
    } catch (e) { last = e; if (/Grok API 4(?!29)/.test(String(e.message))) break }
  }
  throw last
}

async function main() {
  const apiKey = process.env.XAI_API_KEY || process.env.GROK_API_KEY
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  const model = arg('model', process.env.GROK_MODEL || DEFAULT_MODEL)
  const years = Number(arg('years', DEFAULT_YEARS))
  const limit = Number(arg('limit', 0)) || Infinity
  const conc = Math.min(8, Math.max(1, Number(arg('concurrency', 3))))
  const out = arg('out', 'docs/event-generation/flyer-styles.ndjson')
  const sqlOut = arg('sql', 'supabase/deploy/event-generation/flyer_styles_data.sql')
  const dry = has('dry-run'), redo = has('redo'), writeDb = has('write-db')
  if (!dry && !apiKey) { console.error('XAI_API_KEY (or GROK_API_KEY) is not set in the environment. Nothing was run.'); process.exit(2) }
  if (writeDb && !serviceKey) { console.error('--write-db needs SUPABASE_SERVICE_ROLE_KEY in the environment.'); process.exit(2) }

  const events = await fetchEvents({ key: serviceKey || ANON })
  const now = new Date()
  const base = events.filter(e => inWindow(e, { years, now }) && isDescribable(e, { includeHidden: has('include-hidden') }))
  const memorial = base.filter(e => isMemorial(e))
  const eligible = has('include-memorial') ? base : base.filter(e => !isMemorial(e))
  console.log(`memorial flyers ${has('include-memorial') ? 'INCLUDED (--include-memorial)' : 'excluded'}: ${memorial.length}`)
  for (const e of memorial) console.log(`  memorial: ${String(e.starts_at || e.event_date).slice(0, 10)}  ${e.title}  [${isMemorial(e)}]${e.category ? ' category=' + e.category : ''}`)
  const done = new Set()
  if (!redo) {
    if (existsSync(out)) for (const l of readFileSync(out, 'utf8').split('\n')) { try { done.add(JSON.parse(l).event_id) } catch {} }
    if (serviceKey) for (const id of await dbDoneIds(serviceKey)) done.add(id)
  }
  const todo0 = eligible.filter(e => !done.has(e.id))
  const todo = has('diverse') ? pickDiverse(todo0, limit) : todo0.slice(0, limit)
  console.log(`events ${events.length} | in ${years}y window with image flyer ${eligible.length} | already described ${eligible.length - todo0.length} | to describe now ${todo.length} | model ${model} | concurrency ${conc}`)
  if (dry) { for (const e of todo) console.log(`  ${e.id}  ${String(e.starts_at || e.event_date).slice(0, 10)}  ${e.title}`); return }

  mkdirSync(dirname(out), { recursive: true }); mkdirSync(dirname(sqlOut), { recursive: true })
  const t0 = Date.now(), rows = [], failed = []
  const res = await mapLimit(todo, conc, async (ev) => {
    const s = Date.now()
    const style = await describeOne(ev, { apiKey, model })
    const row = { event_id: ev.id, title: ev.title, venue: ev.venue, category: ev.category, event_date: String(ev.starts_at || ev.event_date).slice(0, 10), schema_version: STYLE_SCHEMA_VERSION, model, flyer_url: ev.flyer_url, described_at: new Date().toISOString(), seconds: Math.round((Date.now() - s) / 100) / 10, style }
    appendFileSync(out, JSON.stringify(row) + '\n')
    console.log(`ok ${rows.push(row)}/${todo.length}  ${row.seconds}s  ${ev.title}`)
    return row
  })
  res.forEach((r, i) => { if (!r.ok) { failed.push(todo[i]); console.log(`FAILED  ${todo[i].title}: ${String(r.error?.message || r.error).slice(0, 200)}`) } })
  if (rows.length) {
    writeFileSync(sqlOut, `-- Generated by scripts/describe_flyer_styles.mjs on ${new Date().toISOString()} (${rows.length} flyers, model ${model}). Idempotent upsert into public.flyer_styles.\n` + styleSql(rows))
    if (writeDb) {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/flyer_styles?on_conflict=event_id`, { method: 'POST',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows.map(({ event_id, style, schema_version, model, flyer_url, described_at }) => ({ event_id, style, schema_version, model, flyer_url, described_at }))) })
      console.log(r.ok ? `wrote ${rows.length} rows to public.flyer_styles` : `DB write failed: ${r.status} ${(await r.text()).slice(0, 200)}`)
    }
  }
  const secs = (Date.now() - t0) / 1000
  console.log(`done: ${rows.length} described, ${failed.length} failed, ${secs.toFixed(0)}s total (${rows.length ? (secs / rows.length * conc).toFixed(1) : '-'}s per flyer per worker). Results: ${out}${rows.length ? ` | SQL: ${sqlOut}` : ''}`)
  if (failed.length) process.exitCode = 1
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(String(e?.message || e)); process.exit(1) })
