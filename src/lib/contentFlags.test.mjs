import assert from 'node:assert/strict'
import { moderationOf, withModeration, flagErrorKind, sheetCopy, reviewState, standingBadge, groupFlags, flagLabels, REPORT_REASONS, CATEGORY_LABEL, STRIKE_LIMIT } from './contentFlags.js'

// ---- the read's moderation
assert.deepEqual(moderationOf({ title: 'X' }), { level: 'none', flagged: [], readId: null, strikes: null, suspended: false }, 'older edge function: none')
assert.deepEqual(moderationOf({ moderation: { level: 'low', flagged: [{ category: 'nudity_sexual', severity: 'low', reason: 'r' }], read_id: 'r1', strikes: 0, suspended: false } }),
  { level: 'low', flagged: [{ category: 'nudity_sexual', severity: 'low', reason: 'r' }], readId: 'r1', strikes: 0, suspended: false })
assert.equal(moderationOf({ blocked: true, moderation: { level: 'none' } }).level, 'high', 'blocked always means high')
assert.equal(moderationOf({ moderation: { level: 'extreme' } }).level, 'none', 'unknown level: none')
assert.equal(moderationOf(null).level, 'none')

// ---- the read id rides along in p_event, only when there is one
assert.deepEqual(withModeration({ title: 'A' }, { readId: 'r1' }), { title: 'A', moderation_read_id: 'r1' })
assert.deepEqual(withModeration({ title: 'A' }, { readId: null }), { title: 'A' })
assert.deepEqual(withModeration({ title: 'A' }, null), { title: 'A' })

// ---- submit_flyer errors -> sheets (error.details carries the code)
assert.equal(flagErrorKind({ code: '42501', details: 'content_blocked', message: 'This upload breaks the content rules' }), 'blocked')
assert.equal(flagErrorKind({ code: '42501', details: 'posting_suspended' }), 'suspended')
assert.equal(flagErrorKind({ code: '42501', details: 'rules_not_accepted' }), 'rules')
assert.equal(flagErrorKind({ code: '42501', details: 'he_cannot_create' }), null)
assert.equal(flagErrorKind(null), null)

// ---- copy: one short line + a small note
assert.match(sheetCopy('blocked').text, /breaks the content rules and can’t be posted/)
assert.match(sheetCopy('blocked').note, /Repeat violations remove posting access/)
assert.match(sheetCopy('blocked', { strikes: 2 }).note, /2\/3/)
assert.match(sheetCopy('blocked', { strikes: 3 }).note, /paused/)
assert.equal(sheetCopy('review').text, 'Posted for review')
assert.match(sheetCopy('suspended').note, /admin can restore/)
assert.ok(sheetCopy('blocked').text.length <= 60, 'short line')
assert.equal(sheetCopy('nope').text, '')

// ---- My events
assert.equal(reviewState({ is_hidden: true, hidden_reason: 'Under review: content check' }), 'review')
assert.equal(reviewState({ is_hidden: true, hidden_reason: 'Under review: reported' }), 'review')
assert.equal(reviewState({ is_hidden: true, hidden_reason: 'series ended' }), null, 'other hides are not moderation')
assert.equal(reviewState({ is_hidden: true, removed_at: '2026-12-01', hidden_reason: 'Removed: content rules' }), 'removed')
assert.equal(reviewState({ is_hidden: false }), null)
assert.equal(standingBadge(null), null)
assert.equal(standingBadge({ strikes: 0, suspended: false }), null)
assert.deepEqual(standingBadge({ strikes: 2, suspended: false }), { tone: 'amber', label: `2/${STRIKE_LIMIT}`, kind: 'strikes' })
assert.equal(standingBadge({ strikes: 3, suspended: true }).kind, 'suspended')

// ---- admin list: reports on one event are one card
const rows = [
  { id: 'a', source: 'ai', severity: 'high', categories: [{ category: 'nudity_sexual' }], event_id: null },
  { id: 'r1', source: 'report', severity: 'low', reason: 'spam', event_id: 'e1', reports: 3 },
  { id: 'r2', source: 'report', severity: 'low', reason: 'nudity', event_id: 'e1', reports: 3 },
  { id: 'r3', source: 'report', severity: 'low', reason: 'spam', event_id: 'e1', reports: 3 },
  { id: 'w', source: 'admin', severity: 'high', categories: [], event_id: 'e1' },
]
const g = groupFlags(rows)
assert.equal(g.length, 3)
assert.deepEqual(g[1].ids, ['r1', 'r2', 'r3'])
assert.deepEqual(g[1].reasons, ['spam', 'nudity'])
assert.equal(g[1].count, 3)
assert.deepEqual(flagLabels(g[1]), ['Spam', 'Nudity'])
assert.deepEqual(flagLabels(g[0]), ['Nudity'])
assert.equal(g[2].count, 1)
assert.deepEqual(groupFlags(null), [])
for (const r of REPORT_REASONS) assert.ok(CATEGORY_LABEL[r], r)

console.log('contentFlags tests passed')
