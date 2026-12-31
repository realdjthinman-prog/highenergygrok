import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  PAST_ACTIVITY_WEIGHTS, pastActivityScore, qualifiesAsFeaturedPast, featuredPastMap,
  featuredPastEvents, featurePastInTimeline,
} from './pastFeatured.js'
import { buildCategoryLandingRows } from './categoryLanding.js'

const NOW = new Date('2026-12-31T17:00:00Z')
const ev = (id, date, extra = {}) => ({ id, title: id, event_date: date, venue: 'Club Caribbean', venue_address: '15331 Fenkell Ave, Detroit, MI', status: 'active', ...extra })

// Formula
assert.deepEqual(PAST_ACTIVITY_WEIGHTS, { review: 10, recapVideo: 8, recapPhoto: 1, claimed: 1, save: 1, share: 2 })
assert.equal(pastActivityScore({ review_count: 2, recap_video_count: 1, recap_photo_count: 1, claimed_count: 5, save_count: 2, share_count: 3 }), 20 + 8 + 1 + 5 + 2 + 6)
assert.equal(qualifiesAsFeaturedPast({ review_count: 1 }), true)
assert.equal(qualifiesAsFeaturedPast({ recap_video_count: 1 }), true)
assert.equal(qualifiesAsFeaturedPast({ recap_photo_count: 2 }), true)
assert.equal(qualifiesAsFeaturedPast({ claimed_count: 50, share_count: 9 }), false, 'tickets/shares alone do not qualify')
assert.equal(qualifiesAsFeaturedPast(null), false)

const stats = featuredPastMap([
  { event_id: 'a', review_count: 0, recap_video_count: 3, recap_photo_count: 0, claimed_count: 0, save_count: 0, share_count: 0 }, // 24
  { event_id: 'b', review_count: 0, recap_video_count: 2, recap_photo_count: 0, claimed_count: 0, save_count: 1, share_count: 1 }, // 19
  { event_id: 'c', review_count: 1, recap_video_count: 0, recap_photo_count: 0 }, // 10
  { event_id: 'd', review_count: 0, recap_video_count: 0, recap_photo_count: 0, claimed_count: 40 }, // not qualifying
])
assert.deepEqual([...stats.keys()].sort(), ['a', 'b', 'c'])

const past = [ev('x', '2026-12-20'), ev('c', '2026-10-01'), ev('b', '2026-12-12'), ev('a', '2026-08-29'), ev('d', '2026-11-01')]
assert.deepEqual(featuredPastEvents(past, stats).map(e => e.id), ['a', 'b', 'c'], 'only qualifying, most activity first')
assert.deepEqual(featuredPastEvents(past, null), [], 'not loaded -> nothing, never all past')
assert.deepEqual(featuredPastEvents(past, new Map()), [], 'no qualifying -> empty')

// Tie -> more recent first
const tie = featuredPastMap([{ event_id: 't1', recap_video_count: 1 }, { event_id: 't2', recap_video_count: 1 }])
assert.deepEqual(featuredPastEvents([ev('t1', '2026-01-01'), ev('t2', '2026-06-01')], tie).map(e => e.id), ['t2', 't1'])

// Timeline: past oldest -> newest, then upcoming. Swiping back reaches most active first.
const timeline = [ev('x', '2026-11-01'), ev('a', '2026-08-29'), ev('b', '2026-12-12'), ev('c', '2026-10-01'), ev('u1', '2026-12-31'), ev('u2', '2027-01-05')]
assert.deepEqual(featurePastInTimeline(timeline, stats, NOW).map(e => e.id), ['c', 'b', 'a', 'u1', 'u2'])
assert.deepEqual(featurePastInTimeline(timeline, null, NOW).map(e => e.id), ['u1', 'u2'], 'loading -> no past, upcoming untouched')
// Direct link to a past event without recaps keeps it reachable, right before the upcoming events.
assert.deepEqual(featurePastInTimeline(timeline, stats, NOW, { keepIds: ['x'] }).map(e => e.id), ['c', 'b', 'a', 'x', 'u1', 'u2'])
// Pins stay in place
const pin = { ...ev('u2', '2027-01-05'), __pin: true }
assert.deepEqual(featurePastInTimeline([ev('x', '2026-11-01'), pin, ev('u1', '2026-12-31'), ev('u2', '2027-01-05')], stats, NOW).map(e => (e.__pin ? 'pin:' : '') + e.id), ['pin:u2', 'u1', 'u2'])

// Phone landing row: scrolling back shows featured past events of the city, most active nearest the upcoming ones.
const landing = [
  ev('lw', '2026-12-26'), ev('a', '2026-08-29'), ev('b', '2026-12-12'), ev('chi', '2026-12-05', { venue_address: '123 Main St, Chicago, IL' }),
  ev('u1', '2026-12-31'), ev('u2', '2027-01-02'), ev('u3', '2027-01-03'),
]
const chiStats = featuredPastMap([...stats.entries()].map(([, v]) => v).concat([{ event_id: 'chi', recap_video_count: 5 }]))
const wk = (featuredPast) => buildCategoryLandingRows({ events: landing, now: NOW, today: '2026-12-31', city: 'Detroit', featuredPast }).find(r => r.id === 'weekend')
assert.deepEqual(wk(chiStats).past.map(e => e.id), ['b', 'a'], 'Detroit: least active furthest back, Chicago excluded')
assert.deepEqual(wk(null).past, [], 'loading -> no past cards')
assert.deepEqual(wk(new Map()).past, [], 'none qualify -> no past cards')
assert.ok(wk(undefined).past.some(e => e.id === 'lw'), 'legacy caller keeps last weekend')
for (const r of buildCategoryLandingRows({ events: landing, now: NOW, today: '2026-12-31', city: 'Detroit', featuredPast: chiStats })) {
  if (r.id !== 'weekend') assert.equal(r.past.length, 0, r.label + ' has no past')
}

// SQL function is additive and counts the documented signals.
const sql = readFileSync(new URL('../../supabase/migrations/20270208000000_featured_past_events.sql', import.meta.url), 'utf8')
assert.match(sql, /create or replace function public\.list_featured_past_events\(\)/)
assert.doesNotMatch(sql, /drop |alter table|delete from|update /i)
console.log('pastFeatured tests passed')
