// Accuracy-driven accordion. Run: node src/lib/editAccuracy.test.mjs
import assert from 'node:assert/strict'
import { accuracyOf, openSections, sectionMarked, LOW_CONF, ROW_OF_CONF, SECTION_OF_ROW } from './editAccuracy.js'
import { ROW_ORDER } from './editRows.js'

for (const r of Object.values(ROW_OF_CONF)) assert.ok(ROW_ORDER.includes(r) || r === 'promoter', r)
// no signal at all (most live events): nothing marked, everything collapsed
let a = accuracyOf({ title: 'x' })
assert.deepEqual(a, { known: false, marks: {} })
assert.deepEqual(openSections(a), { title: false, when: false, venue: false, lineup: false, tickets: false, details: false })
// events.needs_review alone (the only stored flag today) marks the date
a = accuracyOf({ needs_review: true })
assert.deepEqual(a, { known: true, marks: { when: 'review' } })
assert.equal(openSections(a).when, true)
// the stored confidence map: only values under the bar are marked, on their own rows
const ev = { primary_extracted: { ai_meta: { confidence: { title: 0.98, date_info: 0.5, venue: 0.69, address: 0.9, entertainers: 0.4, ticket_url: 0.95, ticket_pricing_tiers: 0.71, promoters: 0.9 } } } }
a = accuracyOf(ev)
assert.deepEqual(a.marks, { when: 'low', venue: 'low', lineup: 'low' })
assert.equal(LOW_CONF, 0.7)
assert.deepEqual(openSections(a), { title: false, when: true, venue: true, lineup: true, tickets: false, details: false })
assert.equal(sectionMarked(a.marks, 'tickets'), false); assert.equal(sectionMarked(a.marks, 'when'), true); assert.equal(sectionMarked(a.marks, 'lineup'), true)
// year inferred wins over a plain low mark; a high-accuracy read stays collapsed
assert.equal(accuracyOf({ primary_extracted: { ai_meta: { confidence: { date_info: 0.9 }, year_inferred: true } } }).marks.when, 'year')
assert.deepEqual(accuracyOf({ primary_extracted: { ai_meta: { confidence: { title: 0.97, date_info: 0.95, venue: 0.96 } } } }).marks, {})
assert.equal(accuracyOf({ primary_extracted: { ai_meta: { confidence: { title: 0.97 } } } }).known, true)
// rows already looked at do not reopen their section; a problem always opens its section
assert.equal(openSections({ marks: a.marks, reviewed: new Set(['when', 'venue']) }).when, false)
assert.equal(openSections({ marks: {}, problems: new Set(['description']) }).details, true)
assert.equal(openSections({ marks: {}, problems: new Set(['rsvp']) }).tickets, true)
assert.equal(openSections({ marks: {}, problems: new Set(['tiers']) }).tickets, true)
for (const [r, s] of Object.entries(SECTION_OF_ROW)) assert.ok(['title', 'when', 'venue', 'lineup', 'tickets'].includes(s), r)
console.log('editAccuracy ok')
// ai_meta absent or malformed: no crash, nothing marked (unless events.needs_review), so every section starts collapsed
for (const e of [{}, { primary_extracted: null }, { primary_extracted: {} }, { primary_extracted: { ai: { title: 'x' } } }, { primary_extracted: { ai_meta: null } }, { primary_extracted: { ai_meta: { confidence: 'bad' } } }, { primary_extracted: { ai_meta: { confidence: { title: 'x', venue: null } } } }]) {
  const r = accuracyOf(e)
  assert.deepEqual(r.marks, {}, JSON.stringify(e))
}
assert.deepEqual(accuracyOf({ needs_review: true, primary_extracted: { ai_meta: { confidence: null } } }).marks, { when: 'review' }, 'the stored date flag still marks the date')
