import assert from 'node:assert/strict'
import { attachPromoMedia, promoSummary, PROMO_MAX } from './promoQueue.js'

const discarded = []
const calls = []
const supabase = {
  rpc: async (fn, args) => {
    calls.push(fn)
    if (fn === 'discard_uploads') { discarded.push(...args.p_paths); return { data: null, error: null } }
    if (fn === 'submit_flyer') return args.p_choice.action === 'add_promo' && args.p_choice.event_id === 'ev1' ? { data: { action: 'added_promo', media_id: 'm1' }, error: null } : { data: null, error: { message: 'bad' } }
    return { data: null, error: null }
  },
}
const media = (p) => ({ storage_paths: [p], flyer_url: p })
const payload = { p_event: {}, p_people: [], p_extracted: {} }
const reads = {
  ok: async () => ({ stage: 'ready', media: media('a'), payload, assessment: { kind: 'sibling' }, serverFp: null, browserSha: null }),
  dup: async () => ({ stage: 'duplicate', media: media('b'), assessment: { title: 'x' } }),
  diff: async () => ({ stage: 'ready', media: media('c'), payload, assessment: { kind: 'different_event', title: 'This flyer shows a different date' } }),
  boom: async () => { throw Object.assign(new Error('upload failed'), { uploaded: media('d') }) },
}
const files = [{ name: 'ok' }, { name: 'dup' }, { name: 'diff' }, { name: 'boom' }]
const read = ({ file }) => reads[file.name]()
const res = await attachPromoMedia({ files, ev: { id: 'ev1' }, deps: { supabase }, read })
assert.deepEqual(res.map(r => r.status), ['added', 'skipped', 'skipped', 'failed'])
assert.equal(res[2].note, 'This flyer shows a different date')
assert.deepEqual(discarded.sort(), ['b', 'c', 'd'])
assert.equal(calls.filter(c => c === 'submit_flyer').length, 1)
assert.equal(promoSummary(res), '1 added · 2 skipped · 1 failed')
assert.equal(promoSummary([]), '')
const many = await attachPromoMedia({ files: Array.from({ length: PROMO_MAX + 3 }, () => ({ name: 'ok' })), ev: { id: 'ev1' }, deps: { supabase }, read })
assert.equal(many.length, PROMO_MAX)
console.log('promoQueue ok')
