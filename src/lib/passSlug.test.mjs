// Root short links (highenergy.app/<name>): the name rules shared by the New pass screen, the API, the middleware and the /:slug route.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { slugProblem, rootSlugOf, passPath, skeleton, RESERVED_SLUGS } from './passSlug.js'

// fine names
for (const s of ['afro-jan7', 'benga', 'dj-stiflah', 'nye2027', 'a1']) assert.equal(slugProblem(s), '', s)
// shape
for (const s of ['a', '-afro', 'afro-', 'af--ro', 'Afro Jan', 'x'.repeat(31), 'afro_jan', '']) assert.notEqual(slugProblem(s), '', JSON.stringify(s))
// every page of the site stays a page
for (const s of ['create', 'calendar', 'tickets', 'ticket', 'admin', 'api', 'assets', 'signin', 'profile', 'privacy', 'terms', 'this-weekend', 'e', 'p', 't', 'pay', 'claim', 'door', 'reserve', 'welcome', 'unsubscribe', 'rentals'])
  assert.match(slugProblem(s), s.length < 2 ? /letters/ : /page of the site/, s)
// names that would look like the site or a payment / account page
for (const s of ['highenergy-vip', 'high-energy', 'official-afro', 'verify-ticket', 'refund-now', 'support', 'cashapp-afro', 'admin-pass'])
  assert.notEqual(slugProblem(s), '', s)
assert.match(slugProblem('official-afro'), /looks official/)

// every top-level route in src/App.jsx is reserved (a new page added there without adding it here fails this test)
const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8')
const tops = [...app.matchAll(/path="\/([a-z][a-z0-9-]*)/g)].map((m) => m[1])
assert.ok(tops.length > 20, 'found the routes')
// (a one-letter route like /d/<token> can never clash: a name is 2+ characters, slugProblem says so)
for (const t of new Set(tops)) assert.ok(RESERVED_SLUGS.includes(t) || slugProblem(t) !== '', 'reserved: ' + t)
// public/ files at the root (robots.txt, sw...) are reserved by their base name
for (const f of ['robots', 'privacy', 'terms', 'favicon', 'og-default', 'push-sw']) assert.ok(RESERVED_SLUGS.includes(f), f)

// root paths
assert.equal(rootSlugOf('/afro-jan7'), 'afro-jan7')
assert.equal(rootSlugOf('/AFRO-JAN7/'), 'afro-jan7')
assert.equal(rootSlugOf('/calendar'), '')
assert.equal(rootSlugOf('/p/afro-jan7'), '')
assert.equal(rootSlugOf('/robots.txt'), '')
assert.equal(rootSlugOf('/'), '')
assert.equal(rootSlugOf('/e'), '')

// where a link lives: a name at the root, a one-person token under /p/
assert.equal(passPath('afro-jan7'), '/afro-jan7')
assert.equal(passPath('aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA'), '/p/aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA')
assert.equal(passPath('calendar'), '/p/calendar')

// lookalikes: digits for letters, i for l, dashes dropped (the database compares these too)
assert.equal(skeleton('afr0-jan7'), skeleton('afro-jan7'))
assert.equal(skeleton('b3nga'), skeleton('benga'))
assert.equal(skeleton('stifiah'), skeleton('stiflah'))
assert.notEqual(skeleton('afro-jan8'), skeleton('afro-jan7'))
// the SQL guard uses the same swap table: translate(lower(p), '01345789i-', 'oleastbgl')
const sql = readFileSync(new URL('../../supabase/migrations/20270110120000_pass_slug_guard.sql', import.meta.url), 'utf8')
assert.match(sql, /translate\(lower\(coalesce\(p, ''\)\), '01345789i-', 'oleastbgl'\)/)
const sqlTr = (p) => { const from = '01345789i-', to = 'oleastbgl'; return [...String(p).toLowerCase()].map((c) => { const i = from.indexOf(c); return i < 0 ? c : (to[i] || '') }).join('') }
for (const s of ['afr0-jan7', 'B3NGA', 'st1fl4h', 'nye-2027', 'i-l-1']) assert.equal(sqlTr(s), skeleton(s), s)
// and the same reserved list
const sql2 = readFileSync(new URL('../../supabase/migrations/20270207000000_reserve_city_slugs_db_guard.sql', import.meta.url), 'utf8')
for (const s of RESERVED_SLUGS) assert.ok(sql.includes("'" + s + "'") || sql2.includes("'" + s + "'"), 'sql reserves ' + s)
for (const s of ['city', 'cities', 'refunds', 'refund-policy']) assert.ok(RESERVED_SLUGS.includes(s), 'reserved in JS: ' + s)

console.log('pass slug tests passed')
