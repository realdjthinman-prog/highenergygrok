#!/usr/bin/env node
// Read-only inventory of every media file the app references, for the move to Cloudflare R2.
//   node scripts/r2-inventory.mjs [--extra <dir with the legacy export CSVs>] [--out docs/r2-media]
// Reads the live tables the public anon key can see (events, people, venues, approved event_media via
// list_event_media) and, with --extra, the legacy export for tables the anon key cannot read (all event_media,
// flyer_history, flyer_corrections). For each distinct R2 key it probes the source (GET with Range: bytes=0-0, so
// nothing big is downloaded) and, when that fails, the alternate host. Writes inventory.csv and inventory.md.
// No writes anywhere except the two report files.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { legacySource } from '../src/lib/mediaKeys.js'

const SUPABASE_URL = 'https://amcigukirevotwxzjlxq.supabase.co'
const ANON = (readFileSync(new URL('../src/lib/supabase.js', import.meta.url), 'utf8').match(/eyJ[\w.-]+/) || [])[0]
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? a.push([v.slice(2), all[i + 1]]) : 0, a), []))
const OUT = args.out || 'docs/r2-media'
const FREE_GB = 10

async function rest(path, init = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'content-type': 'application/json', ...(init.headers || {}) } })
  if (!r.ok) throw new Error(`${path}: ${r.status}`)
  return r.json()
}

export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c }
    else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (c !== '\r') cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  const [head, ...body] = rows
  return body.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
}

async function probe(url) {
  if (!url) return null
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-0', 'user-agent': 'HighEnergyInventory/1.0' }, redirect: 'follow', signal: AbortSignal.timeout(20000) })
    const cr = r.headers.get('content-range') || ''
    const size = Number((cr.match(/\/(\d+)$/) || [])[1] || (r.status === 200 ? r.headers.get('content-length') : 0) || 0)
    const type = (r.headers.get('content-type') || '').split(';')[0]
    try { await r.body?.cancel() } catch {}
    const ok = (r.status === 200 || r.status === 206) && !/^text\/html/i.test(type)
    return { status: r.status, type, size, ok }
  } catch (e) { return { status: 0, type: '', size: 0, ok: false, error: String(e.name || e) } }
}

async function main() {
  const refs = [] // {table, column, row_id, value, source}
  const add = (table, column, row_id, value, source) => { if (value) refs.push({ table, column, row_id, value, source }) }
  const events = await rest('events?select=id,flyer_url,flyer_original_url,flyer_media_url&order=id')
  for (const e of events) for (const c of ['flyer_url', 'flyer_original_url', 'flyer_media_url']) add('events', c, e.id, e[c], 'live')
  for (const p of await rest('people?select=id,image_url')) add('people', 'image_url', p.id, p.image_url, 'live')
  for (const v of await rest('venues?select=id,logo_url')) add('venues', 'logo_url', v.id, v.logo_url, 'live')
  let mediaLive = 0
  for (const e of events) {
    let list = []
    try { list = await rest('rpc/list_event_media', { method: 'POST', body: JSON.stringify({ p_event_id: e.id }) }) } catch { continue }
    for (const m of list) { mediaLive++; for (const c of ['url', 'poster_url', 'thumbnail_url']) add('event_media', c, m.id, m[c], 'live (approved)') }
  }
  if (args.extra) {
    const f = n => `${args.extra}/${n}`
    if (existsSync(f('event_media.csv'))) for (const m of parseCsv(readFileSync(f('event_media.csv'), 'utf8'))) { add('event_media', 'url', m.id, m.url, `export:${m.status}`); add('event_media', 'thumbnail_url', m.id, m.thumbnail_url, `export:${m.status}`) }
    if (existsSync(f('extra_flyer_history.csv'))) for (const h of parseCsv(readFileSync(f('extra_flyer_history.csv'), 'utf8'))) add('flyer_history', 'url', h.id, h.flyer_url, 'export')
    if (existsSync(f('flyer_corrections.csv'))) for (const c of parseCsv(readFileSync(f('flyer_corrections.csv'), 'utf8'))) add('flyer_corrections', 'flyer_url', c.id, c.flyer_url, 'export')
  }

  // group by key
  const byKey = new Map(); const skipped = new Map()
  for (const r of refs) {
    const s = legacySource(r.value)
    if (!s) { const h = (/^https?:\/\/([^/]+)/i.exec(r.value) || [, 'other'])[1].toLowerCase(); skipped.set(h, (skipped.get(h) || 0) + 1); continue }
    const host = (/^https?:\/\/([^/]+)/i.exec(r.value) || [, 'highenergy.app (relative path)'])[1].toLowerCase()
    const g = byKey.get(s.key) || { ...s, refs: [], hosts: new Set() }
    if (s.origin === 'replit' && g.origin !== 'replit') { /* keep the highenergy.app src */ } else if (!byKey.has(s.key)) Object.assign(g, s)
    if (s.origin === 'replit' && g.origin === 'replit' && !g.alt) g.alt = s.alt
    g.refs.push(r); g.hosts.add(host); byKey.set(s.key, g)
  }
  const items = [...byKey.values()]
  let i = 0
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < items.length) {
      const it = items[i++]
      it.p = await probe(it.src)
      if (!it.p?.ok && it.alt) { it.pAlt = await probe(it.alt); }
      if (!it.p?.ok && !it.alt && it.origin === 'replit') it.pAlt = await probe('https://highenergy.app' + it.key.slice(6))
    }
  }))

  const reach = it => it.p?.ok ? 'source' : it.pAlt?.ok ? 'alternate host' : 'dead'
  const size = it => (it.p?.ok ? it.p.size : it.pAlt?.ok ? it.pAlt.size : 0)
  const type = it => (it.p?.ok ? it.p.type : it.pAlt?.ok ? it.pAlt.type : it.p?.type || '')
  const csv = [['key', 'origin', 'hosts_in_db', 'refs', 'tables', 'src', 'status', 'content_type', 'bytes', 'alt', 'alt_status', 'reachable'].join(',')]
  for (const it of items.sort((a, b) => a.key.localeCompare(b.key))) {
    csv.push([it.key, it.origin, [...it.hosts].join(' '), it.refs.length, [...new Set(it.refs.map(r => `${r.table}.${r.column}`))].join(' '), it.src, it.p?.status ?? '', type(it), size(it), it.alt || '', it.pAlt?.status ?? '', reach(it)]
      .map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(','))
  }
  writeFileSync(`${OUT}/inventory.csv`, csv.join('\n') + '\n')

  // summary
  const refHost = new Map()
  for (const r of refs) { const s = legacySource(r.value); if (!s) continue; const h = (/^https?:\/\/([^/]+)/i.exec(r.value) || [, 'highenergy.app (relative path)'])[1].toLowerCase(); refHost.set(h, (refHost.get(h) || 0) + 1) }
  const tally = (f) => items.reduce((m, it) => (m[f(it)] = (m[f(it)] || 0) + 1, m), {})
  const total = items.reduce((s, it) => s + size(it), 0)
  const byType = items.reduce((m, it) => { const t = (type(it).split('/')[0] || 'unknown'); m[t] = m[t] || { n: 0, b: 0 }; m[t].n++; m[t].b += size(it); return m }, {})
  const biggest = [...items].sort((a, b) => size(b) - size(a)).slice(0, 5)
  const dead = items.filter(it => reach(it) === 'dead')
  const gb = b => (b / 1024 ** 3).toFixed(3)
  const md = `# R2 media inventory\n\nGenerated ${new Date().toISOString()} by \`node scripts/r2-inventory.mjs${args.extra ? ' --extra <legacy export>' : ''}\` (read-only).\n\n` +
    `Sources: live events (${events.length} rows: flyer_url, flyer_original_url, flyer_media_url), people.image_url, venues.logo_url, approved event_media via list_event_media (${mediaLive} rows)` +
    (args.extra ? `, plus the 2026-12-04 legacy export for tables the anon key cannot read (all event_media, flyer_history, flyer_corrections)` : '') + `.\n\n` +
    `## References by host (DB values that are our files)\n\n| host | refs |\n|---|---|\n${[...refHost].sort((a, b) => b[1] - a[1]).map(([h, n]) => `| ${h} | ${n} |`).join('\n')}\n\n` +
    `Not files (skipped): ${[...skipped].map(([h, n]) => `${h} ${n}`).join(', ') || 'none'}\n\n` +
    `## Distinct files (R2 keys): ${items.length}\n\n| origin | files |\n|---|---|\n${Object.entries(tally(it => it.origin)).map(([k, v]) => `| ${k} | ${v} |`).join('\n')}\n\n` +
    `| reachable | files |\n|---|---|\n${Object.entries(tally(reach)).map(([k, v]) => `| ${k} | ${v} |`).join('\n')}\n\n` +
    `| type | files | GB |\n|---|---|---|\n${Object.entries(byType).map(([k, v]) => `| ${k} | ${v.n} | ${gb(v.b)} |`).join('\n')}\n\n` +
    `**Total reachable size: ${gb(total)} GB of the ${FREE_GB} GB free tier (${(total / (FREE_GB * 1024 ** 3) * 100).toFixed(1)}%).**\n\n` +
    `Largest: ${biggest.map(it => `${it.key} (${(size(it) / 1024 ** 2).toFixed(1)} MB)`).join('; ')}\n\n` +
    `## One-time copy, R2 operations\n\nClass A (writes): ~${items.length} PutObject + a few list/head = well under 1,000,000/month.\nClass B (reads): ~${items.length} verify GetObject = well under 10,000,000/month.\n\n` +
    `## Dead (not reachable on any host): ${dead.length}\n\n${dead.length ? '| key | db hosts | src status | alt status | refs |\n|---|---|---|---|---|\n' + dead.map(it => `| ${it.key} | ${[...it.hosts].join(' ')} | ${it.p?.status} | ${it.pAlt?.status ?? '-'} | ${it.refs.map(r => `${r.table}.${r.column}`).join(' ')} |`).join('\n') : ''}\n`
  writeFileSync(`${OUT}/inventory.md`, md)
  console.log(md)
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1) })
