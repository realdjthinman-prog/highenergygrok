import assert from 'node:assert/strict'
import { normaliseDesigner, isMemorial, parseStyle, inWindow, isDescribable, pickDiverse, styleSql, mapLimit, buildStyleRequest, STYLE_JSON_SCHEMA } from './flyerStyle.mjs'

const wrap = (o) => ({ choices: [{ message: { content: JSON.stringify(o) } }] })
const good = { palette: ['#FFF', '#12AB34', 'nope', '#fff'], layout: 'centered_portrait', layout_notes: 'x', typography: 'bold', background: 'photo', imagery: 'djs', dj_photos: true, text_density: 'low', themes: ['White Party', 'white party', 'day party'], mood: 'luxe', designer: 'None', summary: 'ok' }
const s = parseStyle(wrap(good))
assert.deepEqual(s.palette, ['#ffffff', '#12ab34'], 'hex normalised, deduped, junk dropped')
assert.deepEqual(s.themes, ['white party', 'day party'])
assert.equal(s.designer, null, '"None" is not a designer')
assert.equal(parseStyle(wrap({ ...good, designer: 'DJ Flyers' })).designer, 'DJ Flyers')
assert.equal(parseStyle(wrap({ ...good, layout: 'weird' })).layout, 'other')
assert.equal(parseStyle(wrap({ ...good, palette: ['red'] })), null)
assert.equal(parseStyle('```json\n' + JSON.stringify(good) + '\n```').layout, 'centered_portrait')
assert.equal(parseStyle('not json'), null)
for (const k of Object.keys(STYLE_JSON_SCHEMA.properties)) assert.ok(STYLE_JSON_SCHEMA.required.includes(k), 'strict schema: ' + k + ' required')
assert.equal(buildStyleRequest({ imageUrl: 'https://x/y.jpg' }).messages[0].content[0].image_url.url, 'https://x/y.jpg')

const now = new Date('2026-12-09T12:00:00Z')
assert.ok(inWindow({ event_date: '2024-12-10' }, { now }))
assert.ok(!inWindow({ event_date: '2024-12-08' }, { now }))
assert.ok(inWindow({ starts_at: '2027-01-01T02:00:00Z' }, { now }), 'upcoming qualifies')
assert.ok(!inWindow({}, { now }), 'undated excluded')
assert.ok(inWindow({ event_date: '2025-12-10' }, { now, years: 1 }) && !inWindow({ event_date: '2025-12-08' }, { now, years: 1 }), 'window is a parameter')
assert.ok(isDescribable({ id: 'a', flyer_url: 'https://x/y.jpg' }))
assert.ok(!isDescribable({ id: 'a', flyer_url: '/storage/x.jpg' }) && !isDescribable({ id: 'a', flyer_url: 'https://x/y.mp4', flyer_media_type: 'video' }))
assert.ok(!isDescribable({ id: 'a', flyer_url: 'https://x/y.jpg', is_hidden: true }) && isDescribable({ id: 'a', flyer_url: 'https://x/y.jpg', is_hidden: true }, { includeHidden: true }))
assert.ok(!isDescribable({ id: 'a', flyer_url: 'https://x/y.jpg', removed_at: '2026-01-01' }))

const evs = [
  { id: '1', venue: 'A', category: 'music', event_date: '2026-01-01' }, { id: '2', venue: 'A', category: 'music', event_date: '2026-02-01' },
  { id: '3', venue: 'B', category: 'picnic', event_date: '2026-03-01', recurring_group_id: 'g' }, { id: '4', venue: 'C', category: 'music', event_date: '2026-04-01' },
]
const pick = pickDiverse(evs, 3).map(e => e.id)
assert.equal(new Set(pick.map(id => evs.find(e => e.id === id).venue)).size, 3, 'three different venues first')
assert.deepEqual(pickDiverse(evs, 3).map(e => e.id), pick, 'deterministic')

const sql = styleSql([{ event_id: '5529eaf7-f129-4d8d-bd3f-1e1a3e6b8698', style: { summary: "it's" }, model: 'm', flyer_url: 'https://x/y', described_at: '2026-12-09T00:00:00Z' }])
assert.match(sql, /on conflict \(event_id\) do update/); assert.match(sql, /it''s/)

let inflight = 0, peak = 0
const r = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => { inflight++; peak = Math.max(peak, inflight); await new Promise(r => setTimeout(r, 5)); inflight--; if (n === 3) throw new Error('x'); return n })
assert.equal(peak, 2, 'concurrency cap'); assert.equal(r[2].ok, false); assert.equal(r[5].value, 6)
console.log('flyerStyle tests ok')

// memorial filter
assert.equal(isMemorial({ memorial_group_id: 'g', title: 'Services' }), 'memorial_group_id')
assert.equal(isMemorial({ title: 'CELEBRATING A LIFE OF LEGACY' }), 'title')
assert.equal(isMemorial({ title: 'Celebrating the life of Monica' }), 'title')
assert.equal(isMemorial({ title: 'In Loving Memory of John' }), 'title')
assert.equal(isMemorial({ title: 'HOMEGOING SERVICE' }), 'title')
assert.ok(!isMemorial({ title: 'LIFE OF A CAPRICORN BIRTHDAY CELEBRATION', category: 'nightlife' }))
assert.ok(!isMemorial({ title: 'Riptide Party' }))
assert.ok(!isMemorial({ title: 'RIPPIN FRIDAY' }))

// designer aliases
for (const n of ['MD DESIGNS', 'MD GRAPHIC DESIGNS', 'MO DESIGNS', 'M.O DESIGNS', 'md graphics design', 'M.D. Designs']) assert.equal(normaliseDesigner(n), 'MD GRAPHIC DESIGNS', n)
for (const n of ['Goldenthrone Graphic Designs', 'Lavish Event Designs BY TANYA', 'MDX Designs', 'Fox Grafix']) assert.equal(normaliseDesigner(n), n, n)
assert.equal(parseStyle(wrap({ ...good, designer: 'MD DESIGNS' })).designer, 'MD GRAPHIC DESIGNS')
console.log('designer alias tests ok')
