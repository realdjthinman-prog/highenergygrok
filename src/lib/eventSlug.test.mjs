// Tests for event-name root URLs and disambiguation (src/lib/eventSlug.js). Run: node src/lib/eventSlug.test.mjs
import assert from 'node:assert/strict'
import { eventNameSlug, eventSlugOf, eventShareSlug, eventNameUrl, matchEventByRootSlug, shortEventId, resolveShareSlugForEvent, resolveEventIdByRootSlug, resetEventSlugCache } from './eventSlug.js'

const AFRO = { id: '9fc049cf-ee22-43af-9c8a-c61ebc38e6f3', title: 'AFROXMAS PARTY', slug: null, event_date: '2026-12-18T00:00:00+00:00', status: 'active', removed_at: null, is_hidden: false }
const DUP1 = { id: '11111111-1111-4111-8111-111111111111', title: 'Afro Plus Dancehall', slug: 'afro-plus-dancehall-2026-06-04', event_date: '2026-06-04', status: 'active', removed_at: null, is_hidden: false }
const DUP2 = { id: '22222222-2222-4222-8222-222222222222', title: 'Afro Plus Dancehall', slug: null, event_date: '2027-01-07', status: 'active', removed_at: null, is_hidden: false }
const SAME_DAY_1 = { id: 'aaaa1111-0000-4000-8000-000000000001', title: 'Bashment', slug: 'bashment-2026-03-06', event_date: '2026-03-06', status: 'active', removed_at: null, is_hidden: false }
const SAME_DAY_2 = { id: 'bbbb2222-0000-4000-8000-000000000002', title: 'Bashment', slug: 'bashment-2026-03-06-2', event_date: '2026-03-06', status: 'active', removed_at: null, is_hidden: false }
const INCOMPLETE = { id: 'cccc3333-0000-4000-8000-000000000003', title: 'Secret Rooftop Set', slug: null, event_date: null, venue: null, status: 'active', removed_at: null, is_hidden: false }
const NO_TITLE = { id: 'dddd4444-0000-4000-8000-000000000004', title: '', slug: null, event_date: null, status: 'active', removed_at: null, is_hidden: false }
const REMOVED = { id: 'eeee5555-0000-4000-8000-000000000005', title: 'AFROXMAS PARTY', slug: null, event_date: '2025-12-18', status: 'removed', removed_at: '2025-12-19T00:00:00Z', is_hidden: false }
const LONG_TITLE = { id: 'ffff6666-0000-4000-8000-000000000006', title: "Good Vybz Only The Official Cancer Szn Celebration Detroit", slug: null, event_date: '2026-06-27', status: 'active', removed_at: null, is_hidden: false }
const RESERVED_TITLE = { id: '77777777-0000-4000-8000-000000000007', title: 'Calendar', slug: null, event_date: '2026-12-20', status: 'active', removed_at: null, is_hidden: false }

const ALL = [AFRO, DUP1, DUP2, SAME_DAY_1, SAME_DAY_2, INCOMPLETE, NO_TITLE, REMOVED, LONG_TITLE, RESERVED_TITLE]
const now = new Date('2026-12-18T12:00:00-05:00')

// basic slugification
assert.equal(eventNameSlug('AFROXMAS PARTY'), 'afroxmas-party')
assert.equal(eventNameSlug("Stushie's Birthday Party"), 'stushies-birthday-party')
assert.equal(eventNameSlug('Café Noël — Soca & Sound!'), 'cafe-noel-soca-sound')
assert.equal(eventNameSlug(''), '')
assert.equal(eventNameSlug('X'), '')

// root path acceptance: allows long titles and words like "official", rejects reserved site paths
assert.equal(eventSlugOf('/afroxmas-party'), 'afroxmas-party')
assert.equal(eventSlugOf('/good-vybz-only-the-official-cancer-szn-celebration-detroit'), 'good-vybz-only-the-official-cancer-szn-celebration-detroit')
for (const r of ['/calendar', '/create', '/e', '/p', '/admin', '/api', '/this-weekend', '/tickets', '/a/b', '/x', '/bad--slug']) {
  assert.equal(eventSlugOf(r), '', 'rejected: ' + r)
}

// Afroxmas Party: unique non-removed title (removed duplicate ignored) -> /afroxmas-party
assert.equal(eventShareSlug(AFRO, ALL), 'afroxmas-party')
assert.equal(eventNameUrl(AFRO, 'https://highenergy.app', { allEvents: ALL }), 'https://highenergy.app/afroxmas-party')

// duplicate titles: disambiguated by date so each link opens its exact event
assert.equal(eventShareSlug(DUP1, ALL), 'afro-plus-dancehall-2026-06-04')
assert.equal(eventShareSlug(DUP2, ALL), 'afro-plus-dancehall-2027-01-07')

// duplicate title + same date: disambiguated by short id
assert.equal(eventShareSlug(SAME_DAY_1, ALL), 'bashment-2026-03-06-aaaa11')
assert.equal(eventShareSlug(SAME_DAY_2, ALL), 'bashment-2026-03-06-bbbb22')
assert.equal(shortEventId(AFRO.id), '9fc049')

// reserved title disambiguates with date so it never collides with /calendar
assert.equal(eventShareSlug(RESERVED_TITLE, ALL), 'calendar-2026-12-20')

// incomplete event with title is shareable; event with no title falls back to /e/<id>
assert.equal(eventShareSlug(INCOMPLETE, ALL), 'secret-rooftop-set')
assert.equal(eventNameUrl(NO_TITLE, 'https://highenergy.app', { allEvents: ALL }), 'https://highenergy.app/e/' + NO_TITLE.id)

// long title (> 30 chars, contains "official") works as event slug
assert.equal(eventShareSlug(LONG_TITLE, ALL), 'good-vybz-only-the-official-cancer-szn-celebration-detroit')

// round-trip resolution for every shareable event
for (const ev of [AFRO, DUP1, DUP2, SAME_DAY_1, SAME_DAY_2, INCOMPLETE, LONG_TITLE, RESERVED_TITLE]) {
  const s = eventShareSlug(ev, ALL)
  const hit = matchEventByRootSlug(s, ALL, now)
  assert.equal(hit?.id, ev.id, 'round-trip for ' + s)
}

// exact stored slug match works too (e.g. legacy date-suffixed slug)
assert.equal(matchEventByRootSlug('bashment-2026-03-06-2', ALL, now)?.id, SAME_DAY_2.id)

// bare duplicate title resolves to nearest upcoming event (DUP2 on 2027-01-07 > today 2026-12-18)
assert.equal(matchEventByRootSlug('afro-plus-dancehall', ALL, now)?.id, DUP2.id)

// removed event never resolves
assert.equal(matchEventByRootSlug('afroxmas-party', [REMOVED], now), null)

// client supabase helpers
resetEventSlugCache()
const mockSb = {
  from() {
    let eqSlug = null
    const q = {
      select() { return q },
      eq(col, val) { if (col === 'slug') eqSlug = val; return q },
      is() { return q },
      limit() {
        const data = eqSlug ? ALL.filter(e => e.slug === eqSlug && !e.removed_at) : ALL.filter(e => !e.removed_at)
        return Promise.resolve({ data, error: null })
      },
    }
    return q
  },
}
assert.equal(await resolveShareSlugForEvent(AFRO, mockSb), 'afroxmas-party')
assert.equal(await resolveShareSlugForEvent(DUP2, mockSb), 'afro-plus-dancehall-2027-01-07')
assert.equal(await resolveEventIdByRootSlug('afroxmas-party', mockSb, now), AFRO.id)
assert.equal(await resolveEventIdByRootSlug('bashment-2026-03-06-bbbb22', mockSb, now), SAME_DAY_2.id)
assert.equal(await resolveEventIdByRootSlug('does-not-exist', mockSb, now), null)

console.log('eventSlug tests ok')
