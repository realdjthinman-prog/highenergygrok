#!/usr/bin/env node
// Event generation, stage 2: find patterns in the event history and have Grok pitch concept events. Admin tool. Docs: docs/event-generation/README.md
//
//   XAI_API_KEY=... node scripts/generate_event_ideas.mjs [--count 12] [--horizon 90] [--model grok-4.3] [--today YYYY-MM-DD]
//        [--source source.json | SUPABASE_SERVICE_ROLE_KEY=...] [--sql supabase/deploy/event-generation/event_ideas_data.sql]
//        [--patterns-out docs/event-generation/patterns.json] [--write-db] [--dry-run]
//
// Source data = admin_event_idea_source(2): with SUPABASE_SERVICE_ROLE_KEY it is fetched directly, otherwise pass --source <file> with that
// function's jsonb (e.g. exported from the SQL editor: `select public.admin_event_idea_source(2)`).
// Every venue / person / style reference Grok returns is checked against that data (api/_lib/eventIdeas.js validateConcepts); the
// database checks again (he_event_ideas_validate trigger). Output: an SQL file calling admin_insert_event_ideas (paste or run with the
// connector), or --write-db (service key) to insert directly. --dry-run stops after the patterns (no Grok call).
// The keys are only read from the environment and only ever sent as Authorization headers; nothing secret is written.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { computePatterns, buildIdeaRequest, parseConcepts, validateConcepts, DEFAULT_MODEL, localDate, LEAD_DAYS } from '../api/_lib/eventIdeas.js'
import { topUpSkeletons, fillTopUp } from '../api/_lib/ideaSeed.js'
import { makeGrok } from '../api/_lib/grok.js'

const SUPABASE_URL = 'https://amcigukirevotwxzjlxq.supabase.co'
const argv = process.argv.slice(2)
const has = (n) => argv.includes('--' + n)
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d }
const sqlStr = (s) => s == null ? 'null' : `'${String(s).replace(/'/g, "''")}'`

async function serviceRpc(key, fn, body) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const t = await r.text()
  if (!r.ok) throw new Error(`${fn} failed: ${r.status} ${t.slice(0, 200)}`)
  return JSON.parse(t)
}

async function main() {
  const apiKey = process.env.XAI_API_KEY || process.env.GROK_API_KEY
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  const count = Math.min(30, Math.max(1, Number(arg('count', 12))))
  const horizon = Math.min(180, Math.max(14, Number(arg('horizon', 90))))
  const model = arg('model', process.env.GROK_MODEL || DEFAULT_MODEL)
  const today = arg('today', localDate(new Date().toISOString()))
  const sqlOut = arg('sql', 'supabase/deploy/event-generation/event_ideas_data.sql')
  const patternsOut = arg('patterns-out', '')
  if (has('write-db') && !serviceKey) { console.error('--write-db needs SUPABASE_SERVICE_ROLE_KEY in the environment.'); process.exit(2) }

  const sourceFile = arg('source', '')
  let src
  if (sourceFile) src = JSON.parse(readFileSync(sourceFile, 'utf8'))
  else if (serviceKey) src = await serviceRpc(serviceKey, 'admin_event_idea_source', { p_style_years: 2 })
  else { console.error('Pass --source <file> (admin_event_idea_source output) or set SUPABASE_SERVICE_ROLE_KEY.'); process.exit(2) }
  if (src?.source) src = src.source

  const patterns = computePatterns(src, { today, horizon })
  console.log(`source: ${patterns.counts.events} events (${patterns.counts.past} past), ${patterns.counts.lineups} lineup rows, ${patterns.counts.styles} described flyers | patterns: ` +
    `${patterns.pairs.length} lineup pairs, ${patterns.venueFit.length} venues, ${patterns.recurring.length} recurring due, ${patterns.seasonal.length} seasons | today ${today}, horizon ${horizon}d`)
  if (patternsOut) { mkdirSync(dirname(patternsOut), { recursive: true }); writeFileSync(patternsOut, JSON.stringify(patterns, null, 1)) }
  if (has('dry-run')) return
  if (!apiKey) { console.error('XAI_API_KEY (or GROK_API_KEY) is not set in the environment.'); process.exit(2) }

  const t0 = Date.now()
  let accepted = [], rejected = [], usedUp = [], lastRejected = [], openPairs = []
  for (let attempt = 0; attempt < 4 && accepted.length < count; attempt++) {
    const res = await fetch('https://api.x.ai/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(buildIdeaRequest(patterns, { count: Math.min(30, count + 6 - accepted.length), model, leadDays: LEAD_DAYS,
        avoid: attempt ? { accepted: accepted.map(a => ({ title: a.title, date: a.idea_date, venue_id: a.venue_id })), usedUp, openPairs, rejected: lastRejected } : null })), signal: AbortSignal.timeout(300_000) })
    const text = await res.text()
    if (!res.ok) throw new Error(`Grok API ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 200)}`)
    const fresh = parseConcepts(JSON.parse(text))
    const v = validateConcepts([...accepted.map(a => ({ ...a, pattern_keys: a.inputs.pattern_keys })), ...fresh], src, patterns, { count, leadDays: LEAD_DAYS })
    accepted = v.accepted; usedUp = v.usedUp; openPairs = v.openPairs || []; lastRejected = v.rejected; rejected.push(...v.rejected)
    console.log(`attempt ${attempt + 1}: Grok returned ${fresh.length}, ${accepted.length} accepted so far`)
  }
  // Top-up: when Grok stops short, build the missing ideas from open real pairs (a venue they played, its usual night,
  // at least LEAD_DAYS out) and let Grok fill only the title, themes, references and why.
  if (accepted.length < count) {
    const sk = topUpSkeletons(openPairs, patterns, accepted, count - accepted.length, { leadDays: LEAD_DAYS })
    if (sk.length) {
      const before = accepted.length
      try {
        const f = await fillTopUp({ skeletons: sk, accepted, src, patterns, callGrok: makeGrok({ key: apiKey }), model, count, leadDays: LEAD_DAYS, timeoutMs: 300_000 })
        accepted = f.accepted; rejected.push(...f.rejected)
        console.log(`top-up: ${sk.length} skeletons, ${accepted.length - before} accepted`)
      } catch (e) { console.log(`top-up skipped: ${String(e?.message || e).slice(0, 160)}`) }
    }
  }
  console.log(`Grok ${model}: ${((Date.now() - t0) / 1000).toFixed(0)}s, accepted ${accepted.length}, rejected ${rejected.length}`)
  for (const r of rejected) console.log(`  rejected "${r.title}": ${r.problems.join('; ')}`)
  const people = new Map(src.people.map(p => [p.id, p.name])), venues = new Map(src.venues.map(v => [v.id, v.name]))
  for (const a of accepted) {
    const warn = a.inputs.unsupported_numbers?.length ? `  [check numbers: ${a.inputs.unsupported_numbers.join(', ')}]` : ''
    console.log(`- ${a.idea_date} ${a.title} @ ${venues.get(a.venue_id)} | ${a.lineup.map(id => people.get(id)).join(', ')} | ${a.why}${warn}`)
  }
  if (!accepted.length) { process.exitCode = 1; return }
  const batch = `gen-${new Date().toISOString().slice(0, 16)}`
  mkdirSync(dirname(sqlOut), { recursive: true })
  writeFileSync(sqlOut, `-- Generated by scripts/generate_event_ideas.mjs on ${new Date().toISOString()} (${accepted.length} concepts, model ${model}).\n` +
    `-- Run after 20261225000000_event_ideas.sql. Inserts new ideas (status 'new'); running it twice inserts them twice.\n` +
    `select public.admin_insert_event_ideas(${sqlStr(JSON.stringify(accepted))}::jsonb, ${sqlStr(batch)}, ${sqlStr(model)}) as inserted;\n`)
  console.log(`SQL: ${sqlOut}`)
  if (has('write-db')) console.log(`inserted ${await serviceRpc(serviceKey, 'admin_insert_event_ideas', { p_ideas: accepted, p_batch: batch, p_model: model })} ideas`)
}

main().catch(e => { console.error(String(e?.message || e)); process.exit(1) })
