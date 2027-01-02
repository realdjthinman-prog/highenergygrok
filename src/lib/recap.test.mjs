import assert from 'node:assert/strict'
import {
  VIBE_TAGS,
  REVIEW_MAX_CHARS,
  isPastEvent,
  normalizeVibeTags,
  validateVibeTags,
  validateReviewInput,
  summarizeReviews,
  validateRecapFile,
  formatDuration,
  formatRecapBadge,
  isRecapSchemaMissing,
  RECAP_REPORT_REASONS,
  validateManualHighlightInput,
  validateRecapReportInput,
} from './recap.js'
import { eventMediaKey, isOwnRecapKey } from './mediaKeys.js'

const NOW = new Date('2026-12-18T02:00:00Z') // 2026-12-17 9:00 PM America/Detroit

// Past-event check
assert.equal(isPastEvent({ event_date: '2026-12-16' }, NOW), true, 'yesterday is past')
assert.equal(isPastEvent({ event_date: '2026-12-17' }, NOW), false, 'today in Detroit is not past')
assert.equal(isPastEvent({ event_date: '2026-12-18' }, NOW), false, 'future is not past')
assert.equal(isPastEvent({ event_date: '2026-12-15', end_date: '2026-12-17' }, NOW), false, 'multi-date ending today is not past')
assert.equal(isPastEvent({ event_date: '2026-12-14', end_date: '2026-12-16' }, NOW), true, 'multi-date ending yesterday is past')
assert.equal(isPastEvent(null, NOW), false)

// Vibe tags
assert.deepEqual(VIBE_TAGS, ['Music', 'Crowd', 'Venue', 'Service', 'Energy'])
assert.deepEqual(normalizeVibeTags(['energy', 'Music', 'ENERGY', 'invalid']), ['Music', 'Energy'])
assert.equal(validateVibeTags(['Music', 'Venue']).ok, true)
assert.equal(validateVibeTags(['Music', 'Parking']).ok, false)

// Review validation
assert.equal(validateReviewInput({ rating: 0 }).ok, false)
assert.equal(validateReviewInput({ rating: 6 }).ok, false)
assert.equal(validateReviewInput({ rating: 4.5 }).ok, false)
assert.equal(validateReviewInput({ rating: 5, body: 'x'.repeat(REVIEW_MAX_CHARS + 1) }).ok, false)
const validRev = validateReviewInput({ rating: 5, body: '  Incredible DJ set!  ', vibeTags: ['Energy', 'music'] })
assert.equal(validRev.ok, true)
assert.deepEqual(validRev.value, { rating: 5, body: 'Incredible DJ set!', vibeTags: ['Music', 'Energy'] })

// Summary calculation
const summary = summarizeReviews([
  { rating: 5, vibe_tags: ['Music', 'Energy'] },
  { rating: 4, vibe_tags: ['Music', 'Crowd'] },
  { rating: 5, vibe_tags: ['Music'] },
])
assert.equal(summary.reviewCount, 3)
assert.equal(summary.avgRating, 4.67)
assert.equal(summary.topVibes[0].tag, 'Music')
assert.equal(summary.topVibes[0].count, 3)
assert.equal(summarizeReviews([]).avgRating, null)

// Media file validation
assert.deepEqual(validateRecapFile({ name: 'party.jpg', type: 'image/jpeg', size: 1024 }), { ok: true, mediaType: 'image', contentType: 'image/jpeg' })
assert.deepEqual(validateRecapFile({ name: 'clip.mov', type: 'video/mov', size: 5000 }), { ok: true, mediaType: 'video', contentType: 'video/quicktime' })
assert.equal(validateRecapFile({ name: 'evil.svg', type: 'image/svg+xml', size: 500 }).ok, false)
assert.equal(validateRecapFile({ name: 'huge.mp4', type: 'video/mp4', size: 60 * 1024 * 1024 }).ok, false)
assert.equal(validateRecapFile({ name: 'empty.jpg', type: 'image/jpeg', size: 0 }).ok, false)

// Recap keys
const U = '0b6d1c1e-3f7a-4d2b-9c1e-2a3b4c5d6e7f'
const E = '11111111-1111-4111-8111-111111111111'
const k = eventMediaKey({ eventId: E, kind: 'recap-photo', userId: U, name: 'crowd.jpg', contentType: 'image/jpeg', now: 123, rand: 'ab' })
assert.equal(isOwnRecapKey(k, U), true)
assert.equal(isOwnRecapKey(k, '22222222-2222-4222-8222-222222222222'), false)

// Formatting & graceful degradation
assert.equal(formatDuration(75), '1:15')
assert.equal(formatDuration(0), '')
assert.equal(formatRecapBadge({ avg_rating: 4.8, review_count: 12, recap_media_count: 5 }), '★ 4.8 (12) · 5 recap')
assert.equal(formatRecapBadge({ avg_rating: null, review_count: 0, recap_media_count: 3 }), '3 recap')
assert.equal(formatRecapBadge({ avg_rating: null, review_count: 0, recap_media_count: 0 }), null)
assert.equal(isRecapSchemaMissing({ code: 'PGRST202' }), true)
assert.equal(isRecapSchemaMissing({ message: 'function public.list_event_reviews(uuid) does not exist' }), true)
assert.equal(isRecapSchemaMissing({ code: '42501', message: 'permission denied' }), false)

// Regression checks: imports and private-column safety across recap UI files
import { readFileSync } from 'node:fs'
const slideSrc = readFileSync(new URL('../components/EventSlide.jsx', import.meta.url), 'utf8')
assert.match(slideSrc, /import\s*\{[^}]*formatRecapBadge[^}]*\}\s*from\s*'\.\.\/lib\/recap'/, 'EventSlide must import formatRecapBadge')
const pageSrc = readFileSync(new URL('../pages/EventPage.jsx', import.meta.url), 'utf8')
assert.match(pageSrc, /import\s*\{[^}]*formatRecapBadge[^}]*\}\s*from\s*'\.\.\/lib\/recap'/, 'EventPage must import formatRecapBadge')
assert.match(pageSrc, /import\s*\{[^}]*listEventRecapStats[^}]*\}\s*from\s*'\.\.\/lib\/recapApi'/, 'EventPage must import listEventRecapStats')
const recapPageSrc = readFileSync(new URL('../pages/EventRecap.jsx', import.meta.url), 'utf8')
assert.doesNotMatch(recapPageSrc, /\.select\([^)]*owner_id/, 'EventRecap must never select private events.owner_id column')
assert.match(recapPageSrc, /useOwnedIds/, 'EventRecap must check event ownership via useOwnedIds()')

// Highlight validation
assert.equal(validateManualHighlightInput({ body: '' }).ok, false)
assert.equal(validateManualHighlightInput({ body: 'Great night', rating: 6 }).ok, false)
const validHl = validateManualHighlightInput({ body: '  Best crowd of the season.  ', rating: 5, vibeTags: ['energy', 'Music'], authorLabel: '' })
assert.equal(validHl.ok, true)
assert.deepEqual(validHl.value, { rating: 5, body: 'Best crowd of the season.', vibeTags: ['Music', 'Energy'], authorLabel: 'High Energy' })
const unratedHl = validateManualHighlightInput({ body: 'Editorial pick', rating: 0 })
assert.equal(unratedHl.ok, true)
assert.equal(unratedHl.value.rating, null)

// Recap media report validation
assert.equal(RECAP_REPORT_REASONS.length, 5)
assert.equal(validateRecapReportInput({ reason: '' }).ok, false)
assert.equal(validateRecapReportInput({ reason: 'unknown_reason' }).ok, false)
assert.equal(validateRecapReportInput({ reason: 'different_event', details: 'x'.repeat(301) }).ok, false)
const validRep = validateRecapReportInput({ reason: 'different_event', details: '  This is from last month  ' })
assert.equal(validRep.ok, true)
assert.deepEqual(validRep.value, { reason: 'different_event', details: 'This is from last month' })

console.log('recap tests passed')

// Multi-file recap selection: up to 10 at a time, bad files reported without dropping good ones.
{
  const { selectRecapBatch, RECAP_BATCH_MAX } = await import('./recap.js')
  assert.equal(RECAP_BATCH_MAX, 10)
  const img = (n) => ({ name: `p${n}.jpg`, type: 'image/jpeg', size: 1000 })
  const twelve = Array.from({ length: 12 }, (_, i) => img(i))
  const a = selectRecapBatch(twelve)
  assert.equal(a.accepted.length, 10)
  assert.equal(a.overLimit, 2)
  const mixed = selectRecapBatch([img(1), { name: 'x.pdf', type: 'application/pdf', size: 10 }, { name: 'big.mp4', type: 'video/mp4', size: 60 * 1024 * 1024 }, { name: 'clip.mov', type: 'video/quicktime', size: 5000 }])
  assert.equal(mixed.accepted.length, 2)
  assert.equal(mixed.rejected.length, 2)
  assert.equal(mixed.rejected[0].name, 'x.pdf')
  assert.equal(mixed.overLimit, 0)
  const more = selectRecapBatch([img(1), img(2), img(3)], 8)
  assert.equal(more.accepted.length, 2)
  assert.equal(more.overLimit, 1)
  assert.equal(selectRecapBatch(null).accepted.length, 0)
  console.log('recap batch selection ok')
}

// Swiper recap counts: separate lookups merge, and the button shows only positive counts.
{
  const { mergeRecapStats, recapButtonCount } = await import('./recapStats.js')
  const nye = { event_id: 'nye', recap_media_count: 2, review_count: 0 }
  const other = { event_id: 'other', recap_media_count: 3, review_count: 1 }
  const first = mergeRecapStats({}, { nye })
  const merged = mergeRecapStats(first, { other })
  assert.deepEqual(merged, { nye, other })
  assert.deepEqual(first, { nye }, 'merging must not mutate previous state')
  assert.equal(mergeRecapStats(merged, {}), merged)
  assert.equal(mergeRecapStats(merged, null), merged)
  assert.equal(recapButtonCount(mergeRecapStats(merged, {}).nye), 2)
  assert.equal(recapButtonCount(mergeRecapStats(merged, { nye: { ...nye, recap_media_count: 0 } }).nye), 0)
  assert.equal(recapButtonCount({ recap_media_count: '2' }), 2)
  for (const stat of [null, undefined, {}, { recap_media_count: null }, { recap_media_count: 0 }, { recap_media_count: -1 }, { recap_media_count: 'unknown' }, { recap_media_count: Infinity }, { review_count: 4, recap_media_count: 0 }]) {
    assert.equal(recapButtonCount(stat), 0)
  }
  const swiperSrc = readFileSync(new URL('../components/EventSwiper.jsx', import.meta.url), 'utf8')
  assert.match(swiperSrc, /listEventRecapStats\(ids\)\.then\(map => setRecapStats\(prev => mergeRecapStats\(prev, map\)\)/)
  assert.match(swiperSrc, /listEventRecapStats\(\[missingRecapId\]\)\.then\(map => setRecapStats\(prev => mergeRecapStats\(prev, map\)\)/)
  assert.match(swiperSrc, /data-testid="rail-recap"/)
  assert.match(swiperSrc, /Recap, \$\{recapCount\}/)
  console.log('swiper recap count tests passed')
}
