// Categories: the app must behave exactly as before while supabase/deploy/categories/categories.sql is NOT applied.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  CATEGORY_COLUMNS, EVENT_TYPES, OFF_META, autoTags, catsFromEvent, categoryMeta, categoryPatch, createCategoryPatch, genreSlugs,
  markCategories, normCategory, resetCategoryState, resetTags, shownTags, toggleGenre, toggleTag, withCategoryColumns, categoriesKnownOff,
} from './categories.js'
import { EVENT_COLUMNS, EVENT_PRIVATE_COLUMNS } from './eventColumns.js'
import { editRequest, fullFormFromEvent } from './myEvents.js'

// types: the flyer analysis' words map like public.he_norm_category()
assert.equal(normCategory('nightlife'), 'party')
assert.equal(normCategory('Music'), 'party')
assert.equal(normCategory('arts_culture'), 'cultural')
assert.equal(normCategory('picnic'), 'day_party')
assert.equal(normCategory('other'), '')
assert.equal(normCategory('weird thing'), '')
assert.equal(normCategory('brunch'), 'brunch')
assert.equal(EVENT_TYPES.length, 14)

// genres: free words -> slugs, first mention first, max 5, unknown dropped
assert.deepEqual(genreSlugs(['Hip Hop', 'dancehall', 'bogus', 'DANCEHALL', 'R&B']), ['hip-hop', 'dancehall', 'rnb'])
assert.deepEqual(genreSlugs(['afrobeats', 'amapiano', 'dancehall', 'reggae', 'soca', 'hip hop']).length, 5)
assert.deepEqual(genreSlugs(null), [])

// picker state
const blank = catsFromEvent({})
assert.deepEqual(blank, { genres: [], occasions: [], themes: [], occasions_source: 'auto', themes_source: 'auto' })
const auto = { occasions: ['christmas'], themes: ['birthday'] }
assert.deepEqual(shownTags(blank, 'occasions', auto), ['christmas'])
const t1 = toggleTag(blank, 'occasions', 'new-years-eve', auto)
assert.deepEqual(t1.occasions, ['christmas', 'new-years-eve']); assert.equal(t1.occasions_source, 'host')
assert.deepEqual(shownTags(t1, 'occasions', { occasions: [] }), ['christmas', 'new-years-eve'], 'a host list ignores later suggestions')
assert.deepEqual(resetTags(t1, 'occasions'), { ...t1, occasions: [], occasions_source: 'auto' })
let g = blank; for (const s of ['afrobeats', 'amapiano', 'dancehall', 'reggae', 'soca', 'hip-hop']) g = toggleGenre(g, s)
assert.equal(g.genres.length, 5, 'max 5 genres')
assert.deepEqual(toggleGenre(g, 'afrobeats').genres, ['amapiano', 'dancehall', 'reggae', 'soca'])

// Edit patch: NOTHING while the schema is off (edit_event refuses unknown keys)
const ev = { id: 'e1', title: 'NYE', event_date: '2026-12-31T00:00:00+00:00', category: 'nightlife', ticket_pricing_tiers: null }
const changed = { ...blank, genres: ['dancehall'], themes: ['birthday'], themes_source: 'host' }
assert.deepEqual(categoryPatch(ev, changed, false), {})
assert.deepEqual(categoryPatch(ev, changed, true), { genres: ['dancehall'], genres_source: 'host', themes_source: 'host', themes: ['birthday'] })
assert.deepEqual(categoryPatch({ ...ev, genres: ['dancehall'] }, { ...blank, genres: ['dancehall'] }, true), {}, 'unchanged = nothing')
assert.deepEqual(categoryPatch({ ...ev, occasions_source: 'host', occasions: ['valentines'] }, blank, true), { occasions_source: 'auto' }, 'reset to automatic')

// editRequest end to end: off -> no category keys, on -> the keys
const form = fullFormFromEvent(ev, {})
assert.deepEqual(form.cats, blank)
form.cats = changed
const off = editRequest(ev, form, {}, {})
for (const k of CATEGORY_COLUMNS) assert.ok(!(k in off.patch), 'off: never sends ' + k)
const on = editRequest(ev, form, {}, { categories: true })
assert.deepEqual(on.patch.genres, ['dancehall'])
assert.equal(on.patch.themes_source, 'host')

// Create: only when on, only what the trigger can't work out
assert.equal(createCategoryPatch(changed, { on: false }), null)
assert.equal(createCategoryPatch(blank, { on: true }), null)
assert.deepEqual(createCategoryPatch({ ...blank, genres: ['soca'] }, { on: true }), { genres: ['soca'], genres_source: 'ai' })
assert.deepEqual(createCategoryPatch(changed, { on: true, genresTouched: true }), { genres: ['dancehall'], genres_source: 'host', themes_source: 'host', themes: ['birthday'] })

// feed select: tries the category columns once, falls back to the plain select on ANY error, then remembers "off"
resetCategoryState()
const calls = []
const missing = async (sel) => { calls.push(sel); return sel.includes('genres') ? { data: null, error: { code: '42703', message: 'column events.genres does not exist' } } : { data: [{ id: 1 }], error: null } }
let res = await withCategoryColumns(missing, 'id,title')
assert.deepEqual(res.data, [{ id: 1 }]); assert.equal(calls.length, 2); assert.equal(categoriesKnownOff(), true)
calls.length = 0
res = await withCategoryColumns(missing, 'id,title')
assert.deepEqual(calls, ['id,title'], 'known off: no extra request')
resetCategoryState()
calls.length = 0
const present = async (sel) => { calls.push(sel); return { data: [{ id: 1, genres: ['soca'] }], error: null } }
res = await withCategoryColumns(present, 'id,title')
assert.equal(calls.length, 1); assert.ok(calls[0].endsWith(',' + CATEGORY_COLUMNS.join(','))); assert.equal(categoriesKnownOff(), false)
// a real outage (both fail) is reported as before and does NOT mark the schema off
resetCategoryState()
res = await withCategoryColumns(async () => ({ data: null, error: { message: 'offline' } }), 'id')
assert.equal(res.error.message, 'offline'); assert.equal(categoriesKnownOff(), false)

// meta: tables missing -> OFF_META; present -> on
const fakeClient = (tables) => ({
  from: (t) => ({ select: () => ({ order: async () => (t in tables ? { data: tables[t], error: null } : { data: null, error: { code: '42P01', message: 'relation does not exist' } }) }) }),
  rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
})
resetCategoryState()
assert.deepEqual(await categoryMeta(fakeClient({ genre_options: [] })), OFF_META)
resetCategoryState()
const m = await categoryMeta(fakeClient({ event_occasions: [{ slug: 'christmas', label: 'Christmas', active: true }], event_themes: [], event_types: [{ slug: 'party', label: 'Party' }], genre_options: [{ slug: 'soca', label: 'Soca', active: true }] }))
assert.equal(m.on, true); assert.deepEqual(m.genres.map(x => x.slug), ['soca'])
assert.deepEqual(await autoTags(fakeClient({}), { title: 'x', event_date: '2026-12-24' }), { occasions: [], themes: [] }, 'rpc missing -> no suggestions')
markCategories(false); resetCategoryState()

// the SQL grants the new columns to the browser (events has per-column grants), and they stay out of the base select
const sql = readFileSync(new URL('../../supabase/deploy/categories/categories.sql', import.meta.url), 'utf8')
const grant = sql.match(/grant select \(([^)]+)\) on public\.events to anon, authenticated;/)
assert.ok(grant, 'categories.sql grants the new columns')
for (const c of CATEGORY_COLUMNS) assert.ok(grant[1].includes(c), c + ' granted')
for (const c of CATEGORY_COLUMNS) { assert.ok(!EVENT_COLUMNS.includes(c), c + ' is not in EVENT_COLUMNS (it would break the feed before the SQL)'); assert.ok(!EVENT_PRIVATE_COLUMNS.includes(c)) }
// the migration mirror is the deploy file
const mig = readFileSync(new URL('../../supabase/migrations/20270115000000_categories.sql', import.meta.url), 'utf8')
assert.equal(mig.split('\n').slice(1).join('\n'), sql, 'migration mirror = deploy file')
for (const k of ['genres', 'genres_source', 'occasions', 'occasions_source', 'themes', 'themes_source']) assert.ok(sql.includes("'" + k + "'"), k + ' in he_editable_columns')
console.log('categories tests passed')
