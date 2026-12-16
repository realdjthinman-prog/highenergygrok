// events.owner_id & co. are private (data lockdown): the column list in the browser code, the grant in the SQL and the call sites must agree.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { EVENT_COLUMNS, EVENT_PRIVATE_COLUMNS, EVENT_SELECT } from './eventColumns.js'

assert.equal(new Set(EVENT_COLUMNS).size, EVENT_COLUMNS.length, 'no duplicate columns')
assert.deepEqual(EVENT_COLUMNS.filter(c => EVENT_PRIVATE_COLUMNS.includes(c)), [], 'a private column is in the public list')
assert.equal(EVENT_SELECT, EVENT_COLUMNS.join(','))
for (const c of ['id', 'title', 'event_date', 'flyer_url', 'moderation_status', 'is_hidden', 'removed_at', 'primary_media_id', 'memorial_group_id', 'main_page_status']) assert.ok(EVENT_COLUMNS.includes(c), `${c} must stay readable`)
for (const c of ['owner_id', 'created_by', 'legacy_created_by', 'payee_stripe_account', 'legacy_extra', 'removed_by', 'moderated_by']) assert.ok(EVENT_PRIVATE_COLUMNS.includes(c), `${c} must stay private`)

// the SQL grant (part 2) names exactly EVENT_COLUMNS
const sql = readFileSync(new URL('../../supabase/migrations/20261231000001_data_lockdown_events.sql', import.meta.url), 'utf8')
const grant = sql.match(/grant select \(([\s\S]*?)\) on public\.events to anon, authenticated;/)
assert.ok(grant, 'events column grant found')
const granted = grant[1].split(',').map(s => s.trim()).filter(Boolean)
// part 2 granted rsvp_capacity; oversell.sql takes just that column back (host-only), so the browser list is the grant minus it
assert.deepEqual(granted.filter(c => c !== 'rsvp_capacity').sort(), [...EVENT_COLUMNS].sort(), 'SQL grant and src/lib/eventColumns.js differ')
assert.ok(!EVENT_COLUMNS.includes('rsvp_capacity') && EVENT_PRIVATE_COLUMNS.includes('rsvp_capacity'), 'the ticket total is host-only')
const over = readFileSync(new URL('../../supabase/deploy/oversell/oversell.sql', import.meta.url), 'utf8')
assert.match(over, /revoke select \(rsvp_capacity\) on public\.events from anon, authenticated/, 'oversell.sql hides the column')

// my_events() strips every private column except owner_id and ticket_tier_quantities (the caller's own row; 12_tier_quantity_private.sql)
const p1 = readFileSync(new URL('../../supabase/migrations/20261231000000_data_lockdown.sql', import.meta.url), 'utf8')
const stripped = (p1.match(/to_jsonb\(m\) - array\[([^\]]+)\]/) || [])[1]
assert.ok(stripped, 'my_events strip list found')
assert.deepEqual(stripped.split(',').map(s => s.trim().replace(/'/g, '')).sort(), EVENT_PRIVATE_COLUMNS.filter(c => c !== 'owner_id' && c !== 'ticket_tier_quantities' && c !== 'rsvp_capacity').sort(), 'my_events() must strip the private columns')

// no call site reads events with * or names a private column
const root = new URL('../../', import.meta.url).pathname
const files = []
const walk = (d) => { for (const n of readdirSync(d)) { if (n === 'node_modules' || n === 'dist' || n.startsWith('.')) continue; const p = join(d, n); const st = statSync(p); if (st.isDirectory()) walk(p); else if (/\.(js|jsx|mjs)$/.test(n) && !/\.test\.mjs$/.test(n)) files.push(p) } }
for (const d of ['src', 'api', 'scripts']) walk(join(root, d)); files.push(join(root, 'middleware.js'))
for (const f of files) {
  const s = readFileSync(f, 'utf8')
  assert.ok(!/from\(\s*['"`]events['"`]\s*\)\s*\.select\(\s*['"`]\*['"`]/.test(s), `${f}: select('*') on events (use EVENT_SELECT)`)
  assert.ok(!/\/events\?[^`'"\n]*select=\*/.test(s), `${f}: events?select=* (use EVENT_SELECT)`)
  for (const m of s.matchAll(/from\(\s*['"`]events['"`]\s*\)\s*\.select\(\s*['"`]([^'"`]+)['"`]/g)) {
    for (const c of m[1].split(',').map(x => x.trim())) assert.ok(!EVENT_PRIVATE_COLUMNS.includes(c), `${f}: selects private events.${c}`)
  }
}
console.log('eventColumns tests passed')
