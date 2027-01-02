import assert from 'node:assert/strict'
import { duplicateKey, groupDuplicates, countGroupMedia, isCountedRecapRow, withRecapCounts, loadExtraRecapMedia } from './recapCounts.js'

const summer = { id: 'summer', event_date: '2026-08-29 00:00:00+00', venue_id: 'marygrove', start_time: '15:00', is_hidden: false, removed_at: null, status: 'active' }
const cultural = { id: 'cultural', event_date: '2026-08-29T00:00:00+00:00', venue_id: 'marygrove', start_time: '15:00:00', is_hidden: false, removed_at: null, status: 'active' }
const other = { id: 'ny', event_date: '2026-08-29', venue_id: 'elsewhere', start_time: '21:00' }
const trunk = { id: 'trunk', event_date: '2026-10-30', venue_id: '876', start_time: '18:00' }
const menu = { id: 'menu', event_date: '2026-10-30', venue_id: '876', start_time: '21:00' }

assert.equal(duplicateKey(summer), duplicateKey(cultural))
assert.notEqual(duplicateKey(trunk), duplicateKey(menu))
assert.equal(duplicateKey({ id: 'x', event_date: '2026-01-01' }), null)
const groups = groupDuplicates([summer, cultural, other, trunk, menu])
assert.deepEqual(groups.get(duplicateKey(summer)).sort(), ['cultural', 'summer'])

assert.equal(isCountedRecapRow({ category: 'live', status: 'approved' }), true)
assert.equal(isCountedRecapRow({ category: 'live', status: 'pending' }), false)
assert.equal(isCountedRecapRow({ category: 'promo' }), false)
assert.equal(isCountedRecapRow({ category: 'recap', is_flyer: true }), false)
assert.equal(isCountedRecapRow({ category: 'birthday' }), false)

assert.equal(countGroupMedia([[{ id: 1, url: 'a', category: 'recap' }], [{ id: 2, url: 'b', category: 'live' }, { id: 3, url: 'a', category: 'recap' }, { id: 4, url: 'c', category: 'live', status: 'pending' }]]), 2)

const media = {
  cultural: [
    { id: 'v1', url: 'u1', category: 'recap', media_type: 'video' },
    { id: 'v2', url: 'u2', category: 'recap', media_type: 'video' },
    { id: 'v3', url: 'u3', category: 'recap', media_type: 'video' },
  ],
  summer: [],
  be: [
    { id: 'a1', url: 'm1', category: 'live', media_type: 'audio', title: 'Dj Rasko' },
    { id: 'a2', url: 'm2', category: 'live', media_type: 'audio' },
    { id: 'a3', url: 'm3', category: 'live', media_type: 'audio' },
    { id: 'a4', url: 'm4', category: 'live', media_type: 'audio' },
  ],
  aries: Array.from({ length: 5 }, (_, i) => ({ id: 'p' + i, url: 'p' + i, category: 'live', status: 'pending' })),
}
const events = [summer, cultural, { id: 'be', event_date: '2026-02-28', venue_id: 'cc', start_time: '22:00' }, { id: 'aries', event_date: '2026-03-27', venue_id: 'bk', start_time: '22:00' }]
const client = {
  from() {
    const q = {
      select() { return q },
      in(col, vals) { q._col = col; q._vals = vals; return q },
      is() { return Promise.resolve({ data: q._col === 'id' ? events.filter(e => q._vals.includes(e.id)) : events.filter(e => q._vals.includes(e.venue_id)), error: null }) },
      then(res, rej) { return Promise.resolve({ data: events.filter(e => q._vals.includes(e.id)), error: null }).then(res, rej) },
    }
    return q
  },
  async rpc(name, args) {
    assert.equal(name, 'list_event_media')
    return { data: media[args.p_event_id] || [], error: null }
  },
}

const stats = await withRecapCounts({ cultural: { event_id: 'cultural', review_count: 0, recap_media_count: 3 } }, ['summer', 'cultural', 'be', 'aries'], client)
assert.equal(stats.summer.recap_media_count, 3, 'Summer Fest shows the 3 recaps on its duplicate listing')
assert.equal(stats.cultural.recap_media_count, 3)
assert.equal(stats.be.recap_media_count, 4, 'approved live audio counts')
assert.equal(stats.aries, undefined, 'pending live media is not counted')

const extraSummer = await loadExtraRecapMedia('summer', [], client)
assert.equal(extraSummer.length, 3)
const extraCultural = await loadExtraRecapMedia('cultural', media.cultural.map(r => ({ ...r })), client)
assert.equal(extraCultural.length, 0)
const extraBe = await loadExtraRecapMedia('be', [], client)
assert.equal(extraBe.length, 4)
assert.equal(extraBe[0].caption, 'Dj Rasko')
console.log('recapCounts ok')
