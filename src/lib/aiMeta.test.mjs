import assert from 'node:assert/strict'
import { aiMetaFromAnalysis, withAiMeta } from './aiMeta.js'

// full analysis answer (shape of analyse-flyer): passed through, only the listed keys
const full = aiMetaFromAnalysis({
  title: 'X',
  confidence: {
    title: 0.98, date_info: 0.5, venue: 0.95, address: 0.9, ticket_url: 0.8, ticket_pricing_tiers: 0.71,
    ig_tags: 0.3, age_restriction: 0.9, dress_code: 0, category: 0.6, table_reservation_info: 0.2,
    promoters: 1, entertainers: 0.4, hosts: 1, sponsors: 1,
  },
  year_inferred: true, needs_review: false, warnings: ['Year inferred without a weekday to confirm it.'],
})
assert.deepEqual(full, {
  confidence: {
    title: 0.98, date_info: 0.5, venue: 0.95, address: 0.9, ticket_url: 0.8, ticket_pricing_tiers: 0.71,
    age_restriction: 0.9, dress_code: 0, category: 0.6, table_reservation_info: 0.2,
    promoters: 1, entertainers: 0.4, hosts: 1, sponsors: 1,
  },
  year_inferred: true, needs_review: false, warnings: ['Year inferred without a weekday to confirm it.'],
})
assert.ok(!('ig_tags' in full.confidence))

// clamp out-of-range numbers; drop non-numbers (strings, null, NaN) instead of inventing
assert.deepEqual(aiMetaFromAnalysis({ confidence: { title: 1.4, venue: -0.2, date_info: '0.9', address: null, category: NaN } }),
  { confidence: { title: 1, venue: 0 } })

// missing meta -> null (no ai_meta at all)
assert.equal(aiMetaFromAnalysis({ title: 'X' }), null)
assert.equal(aiMetaFromAnalysis(null), null)
assert.equal(aiMetaFromAnalysis({ confidence: null }), null)
assert.equal(aiMetaFromAnalysis({ confidence: [] }), null)

// booleans only when real booleans; truthy strings are not turned into true
assert.deepEqual(aiMetaFromAnalysis({ year_inferred: 'yes', needs_review: 1 }), null)
assert.deepEqual(aiMetaFromAnalysis({ needs_review: true }), { needs_review: true })

// warnings: array kept, non-strings dropped, non-array omitted
assert.deepEqual(aiMetaFromAnalysis({ warnings: ['a', 3, null, 'b'] }), { warnings: ['a', 'b'] })
assert.deepEqual(aiMetaFromAnalysis({ warnings: [] }), { warnings: [] })
assert.equal(aiMetaFromAnalysis({ warnings: 'x' }), null)

// withAiMeta: adds the key only when there is meta; never mutates the input
const ex = { event: { title: 'X' }, people: [], venue: null, ai: null }
assert.deepEqual(withAiMeta(ex, full), { ...ex, ai_meta: full })
assert.equal(withAiMeta(ex, null), ex)
assert.ok(!('ai_meta' in ex))

console.log('aiMeta: ok')
