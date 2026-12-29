import assert from 'node:assert/strict'
import {
  OWNER_USER_ID,
  sanitizeVenueAddress,
  parseSweepPrice,
  normalizeSweepSubmission,
  evaluateSweepGuardrails,
  findDuplicateEvent,
  matchStoredVenue,
  buildPublishArgs,
  validateSourceInput,
  hashReporterIp,
  handleSweepSubmit,
  handleSweepSources,
  handleReportEvent,
} from './eventSweep.js'
import { isPubliclyListable } from '../../src/lib/publicGate.js'
import { availableCities } from '../../src/lib/categoryLanding.js'

// 1. Address sanitization
assert.equal(
  sanitizeVenueAddress('27206 GRAND RIVER AVE • REDFORD TOWNSHIP MI 48240, Redford Township, MI'),
  '27206 Grand River Ave, Redford Township, MI 48240',
)
assert.equal(
  sanitizeVenueAddress('15414 Telegraph Rd | Redford Township, MI 48239'),
  '15414 Telegraph Rd, Redford Township, MI 48239',
)

// 2. Price rules (never Free unless explicitly free; Free w/RSVP preserved; Reserve kept)
assert.deepEqual(parseSweepPrice(''), { ticket_price: null, ticket_price_raw: null })
assert.deepEqual(parseSweepPrice(null), { ticket_price: null, ticket_price_raw: null })
assert.deepEqual(parseSweepPrice('FREE ENTRY WITH RSVP'), { ticket_price: null, ticket_price_raw: 'Free w/RSVP' })
assert.deepEqual(parseSweepPrice('Reserve your spot for free and pay at the door').ticket_price, null)
assert.deepEqual(parseSweepPrice('$15 adv / $20 door'), { ticket_price: 15, ticket_price_raw: '$15 adv / $20 door' })
assert.deepEqual(parseSweepPrice('Free entry'), { ticket_price: 0, ticket_price_raw: 'Free entry' })

// 3. Guardrails (address counts as venue; unconfirmed date or past event held for review)
const baseSub = normalizeSweepSubmission({
  title: 'WORLD MUSIC NIGHT',
  date: '2027-01-02',
  venue_name: '',
  address: '15414 Telegraph Rd, Redford Township, MI 48239',
  city: 'Redford Township',
  djs: [{ name: 'DJ Wada', instagram: '@vdj_wada' }],
  promoters: [{ name: 'Club Tane', instagram: 'https://instagram.com/clubtanebargrill/' }],
  source_permalink: 'https://www.instagram.com/p/DhgrwTPqHzv/?igsh=abc123',
  source_handle: '@vdj_wada',
})
assert.equal(baseSub.source_permalink, 'https://www.instagram.com/p/DhgrwTPqHzv')
assert.equal(baseSub.djs[0].instagram, 'vdj_wada')
assert.equal(baseSub.promoters[0].instagram, 'clubtanebargrill')
assert.equal(evaluateSweepGuardrails(baseSub, { today: '2026-12-29' }).ok, true, 'venue address alone counts as venue')
assert.deepEqual(
  evaluateSweepGuardrails({ ...baseSub, confidence: { ...baseSub.confidence, date_confirmed: false } }, { today: '2026-12-29' }).reasons,
  ['unconfirmed_date'],
)
assert.deepEqual(
  evaluateSweepGuardrails({ ...baseSub, date: '2026-12-20' }, { today: '2026-12-29' }).reasons,
  ['past_event'],
)
assert.deepEqual(
  evaluateSweepGuardrails({ ...baseSub, venue_name: '', address: '' }, { today: '2026-12-29' }).reasons,
  ['unconfirmed_venue'],
)

// 4. Deduplication
const existing = [
  {
    id: 'ev-1',
    title: 'World Music Night Detroit',
    event_date: '2027-01-02T00:00:00Z',
    venue: 'Club Tane Bar & Grill',
    venue_address: '15414 Telegraph Rd, Redford Township, MI 48239',
    city: 'Redford Township',
    source_url: 'https://www.instagram.com/p/DhgrwTPqHzv',
  },
]
assert.equal(findDuplicateEvent(baseSub, existing).reason, 'duplicate_permalink')
assert.equal(
  findDuplicateEvent({ ...baseSub, source_permalink: 'https://www.instagram.com/p/OTHER' }, existing).reason,
  'duplicate_date_address',
)
assert.equal(
  findDuplicateEvent({ ...baseSub, source_permalink: '', address: '999 Other St', venue_name: 'Other Place', city: 'Toledo' }, existing).reason,
  'duplicate_fuzzy_title',
  'Toledo groups with Detroit for fuzzy title dedupe',
)
assert.equal(
  findDuplicateEvent({ ...baseSub, source_permalink: '', address: '999 Other St', venue_name: 'Other Place', city: 'Chicago', state: 'IL' }, existing).duplicate,
  false,
  'Different city bucket is not a duplicate',
)

// 5. Stored venue preference & publish_event args
const storedVenues = [{ id: 'ven-1', name: 'Club Tane Bar & Grill', aliases: ['Club Tane'], address: '15414 Telegraph Rd, Redford Township, MI 48239', city: 'Redford Township', state: 'MI' }]
const matched = matchStoredVenue({ venue_name: 'Club Tane', address: '15414 TELEGRAPH' }, storedVenues)
assert.equal(matched?.id, 'ven-1')
const pubArgs = buildPublishArgs(baseSub, { flyerUrl: 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/x/flyer.jpg', matchedVenue: matched })
assert.equal(pubArgs.p_event.venue_address, '15414 Telegraph Rd, Redford Township, MI 48239')
assert.equal(pubArgs.p_event.source, 'sweep')
assert.equal(pubArgs.p_event.owner_id, OWNER_USER_ID)
assert.equal(pubArgs.p_event.sell_tickets, false, 'Reserve button preserved')
assert.equal(pubArgs.p_people.length, 2)
assert.equal(pubArgs.p_people[0].instagram, 'vdj_wada')

// 6. Source validation
assert.equal(validateSourceInput({ handle: '@DJ_New', kind: 'dj', city: 'Atlanta' }).row.handle, 'dj_new')
assert.ok(validateSourceInput({ handle: '' }).error)

// 7. Handler tests (auth, publish, review queue, report-event signed out)
function mockRes() {
  const out = { status: 0, headers: {}, body: null }
  return {
    out,
    set statusCode(v) { out.status = v },
    setHeader(k, v) { out.headers[k] = v },
    end(s) { out.body = s ? JSON.parse(s) : null },
  }
}

// 7a. Unauthorized sweep-submit -> 401
{
  const res = mockRes()
  await handleSweepSubmit({ method: 'POST', headers: {}, body: {} }, res, { bearerToken: 'wrong', serviceKey: 'srv', env: { IG_DISCOVERY_SECRET: 'secret123' } })
  assert.equal(res.out.status, 401)
}

// 7b. Authorized sweep-submit -> R2 upload + publish_event -> published
{
  let putKey = ''
  let publishedRpc = false
  const fakeR2 = {
    async put(key) { putKey = key; return { etag: '1' } },
    publicUrl(key) { return 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/' + key },
  }
  const fakeFetch = async (url, init = {}) => {
    if (String(url).includes('/rpc/publish_event')) {
      publishedRpc = true
      return new Response(JSON.stringify({ event_id: 'new-ev-99' }), { status: 200 })
    }
    return new Response(JSON.stringify([]), { status: 200 })
  }
  const res = mockRes()
  await handleSweepSubmit(
    {
      method: 'POST',
      headers: { authorization: 'Bearer secret123' },
      body: {
        title: 'Afro Vibes Atlanta',
        date: '2027-02-14',
        venue_name: 'Peachtree Lounge',
        address: '100 Peachtree St, Atlanta, GA 30303',
        city: 'Atlanta',
        state: 'GA',
        flyer_base64: 'data:image/jpeg;base64,' + Buffer.from('fakejpg').toString('base64'),
        source_permalink: 'https://www.instagram.com/p/ATL123/',
        source_handle: 'afrovibesatl',
      },
    },
    res,
    { bearerToken: 'secret123', serviceKey: 'srv', env: { IG_DISCOVERY_SECRET: 'secret123' }, fetchImpl: fakeFetch, r2: fakeR2, today: '2026-12-29' },
  )
  assert.equal(res.out.status, 200)
  assert.equal(res.out.body.status, 'published')
  assert.equal(res.out.body.event_id, 'new-ev-99')
  assert.ok(putKey.startsWith(`u/${OWNER_USER_ID}/`), 'Flyer uploaded under owner R2 prefix')
  assert.equal(publishedRpc, true)
}

// 7c. Shaky date -> held in event_review_queue
{
  let queued = false
  const fakeFetch = async (url, init = {}) => {
    if (String(url).includes('/rest/v1/event_review_queue') && init.method === 'POST') {
      queued = true
      return new Response(JSON.stringify([{ id: 'q-1' }]), { status: 201 })
    }
    return new Response(JSON.stringify([]), { status: 200 })
  }
  const res = mockRes()
  await handleSweepSubmit(
    {
      method: 'POST',
      headers: { authorization: 'Bearer secret123' },
      body: {
        title: 'Mystery Party',
        date: '',
        venue_name: 'Club Tane',
        confidence: { date_confirmed: false },
      },
    },
    res,
    { bearerToken: 'secret123', serviceKey: 'srv', env: { IG_DISCOVERY_SECRET: 'secret123' }, fetchImpl: fakeFetch, today: '2026-12-29' },
  )
  assert.equal(res.out.status, 200)
  assert.equal(res.out.body.status, 'review')
  assert.equal(queued, true)
}

// 7d. Public signed-out report-event hashes IP and calls submit_event_report RPC
{
  let sentBody = null
  const fakeFetch = async (url, init = {}) => {
    if (String(url).includes('/rpc/submit_event_report')) {
      sentBody = JSON.parse(init.body)
      return new Response(JSON.stringify({ ok: true, already_reported: false, report_count: 2, hidden: true }), { status: 200 })
    }
    return new Response('{}', { status: 200 })
  }
  const res = mockRes()
  await handleReportEvent(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.42' },
      body: { event_id: '9441a0d7-1860-40a4-b143-7207160daf9b', reason: 'wrong_date', note: 'Flyer says Jan 3' },
    },
    res,
    { bearerToken: '', env: { IG_DISCOVERY_SECRET: 'salt' }, fetchImpl: fakeFetch },
  )
  assert.equal(res.out.status, 200)
  assert.equal(res.out.body.hidden, true)
  assert.equal(sentBody.p_reporter_hash, hashReporterIp('203.0.113.42', 'salt'))
  assert.ok(!sentBody.p_reporter_hash.includes('203.0.113.42'), 'raw IP is never stored')
}

// 8. Auto city picker growth & hidden_by_reports exclusion
const sampleEvents = [
  { id: '1', title: 'Detroit Party', event_date: '2027-02-01T00:00:00Z', venue: 'Club Tane', venue_address: '15414 Telegraph Rd, Redford Township, MI 48239', status: 'active' },
  { id: '2', title: 'Atlanta Soca', event_date: '2027-02-02T00:00:00Z', venue: 'Peachtree', venue_address: '100 Peachtree St, Atlanta, GA 30303', status: 'active' },
  { id: '3', title: 'Reported Hidden', event_date: '2027-02-03T00:00:00Z', venue: 'Houston Club', venue_address: '500 Main St, Houston, TX 77002', status: 'active', hidden_by_reports: true },
]
assert.equal(isPubliclyListable(sampleEvents[1]), true)
assert.equal(isPubliclyListable(sampleEvents[2]), false, 'hidden_by_reports excludes event from public listings')
const cities = availableCities(sampleEvents, new Date('2026-12-29T12:00:00Z')).map(c => c.city)
assert.deepEqual(cities, ['Detroit', 'Atlanta'], 'new city auto-added; hidden_by_reports city excluded')

console.log('eventSweep tests passed')
