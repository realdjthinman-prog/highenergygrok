import assert from 'node:assert/strict'
import { cityDigestEnabled, isThursdayDigestDay, selectWeekendEventsForCity } from './cityDigest.js'
import { buildCityDigestEmail } from '../../api/_lib/emailTemplates.js'

assert.equal(cityDigestEnabled({}), false, 'city digest off by default')
assert.equal(cityDigestEnabled({ CITY_DIGEST_ENABLED: 'true' }), true)

// Thu Dec 31, 2026 at 14:00 UTC is Thu Dec 31 9:00 AM ET
const thu = new Date('2026-12-31T14:00:00Z')
assert.equal(isThursdayDigestDay(thu, 'America/Detroit'), true)
assert.equal(isThursdayDigestDay(new Date('2026-12-30T14:00:00Z'), 'America/Detroit'), false)

const events = [
  { id: '1', title: 'NYE Ball', event_date: '2026-12-31', venue: 'Club Caribbean', venue_info: { city: 'Detroit', state: 'MI' } },
  { id: '2', title: 'Saturday Afrobeats', event_date: '2027-01-02', venue: 'Spot Lite', venue_info: { city: 'Detroit', state: 'MI' } },
  { id: '3', title: 'Next Week Party', event_date: '2027-01-09', venue: 'Spot Lite', venue_info: { city: 'Detroit', state: 'MI' } },
  { id: '4', title: 'Chicago Dancehall', event_date: '2027-01-02', venue: 'Promontory', venue_info: { city: 'Chicago', state: 'IL' } },
]

const detroitWeekend = selectWeekendEventsForCity(events, 'detroit', thu, 'America/Detroit')
assert.equal(detroitWeekend.length, 2)
assert.deepEqual(detroitWeekend.map((e) => e.id), ['1', '2'])

const mail = buildCityDigestEmail({
  cityName: 'Detroit, MI',
  citySlug: 'detroit',
  events: detroitWeekend,
  unsubUrl: 'https://highenergy.app/email/unsubscribe?token=abc',
  siteOrigin: 'https://highenergy.app',
  now: thu,
})
assert.ok(mail.subject.includes('Detroit'))
assert.ok(mail.html.includes('NYE Ball'))
assert.ok(mail.html.includes('Saturday Afrobeats'))
assert.ok(mail.html.includes('https://highenergy.app/city/detroit'))
assert.ok(mail.text.includes('Unsubscribe'))

console.log('cityDigest.test.mjs: all passed')
