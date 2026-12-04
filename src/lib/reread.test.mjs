import assert from 'node:assert/strict'
import { rereadPayload } from './reread.js'
const r = rereadPayload({ title: ' Night ', start_time: '22:00', entertainers: [{ name: 'DJ A', type: 'dj' }, 'DJ B'], hosts: ['MC C'], promoters: ['Promo D'], genre_tags: ['afro'], venue: '' })
assert.equal(r.p_event.title, 'Night'); assert.equal(r.p_event.start_time, '22:00'); assert.ok(!('venue' in r.p_event), 'blank fields left out (never blank the event)')
assert.deepEqual(r.p_event.performers, ['DJ A', 'DJ B']); assert.equal(r.p_event.promoter, 'Promo D')
assert.deepEqual(r.p_people.map(p => `${p.role}:${p.name}`), ['entertainer:DJ A', 'entertainer:DJ B', 'host:MC C', 'promoter:Promo D'])
assert.deepEqual(rereadPayload(null).p_people, [])
console.log('reread tests passed')
