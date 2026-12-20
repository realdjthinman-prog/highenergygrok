// Social handle normalization, promoter vs venue Create Event defaults, and VIP invite page preview helpers.
import assert from 'node:assert/strict'
import { normalizeInstagram, normalizeFacebook, normalizeTikTok, normalizeSocial, socialUrl, profileSocials, socialProblems } from './socialHandles.js'
import { creatorKind, creatorDefaults, recentVenuePills, isOwnVenue, venuePillPatch } from './creatorDefaults.js'
import { invitePage, invitePageLine, pageCountsLine, pageKindLabel } from './profileInvites.js'
import { rowsToUpsert } from './vcardParse.js'
import { promoterRequestState } from '../components/profile/promoterState.js'

let n = 0
const t = (name, fn) => { fn(); n++ }

t('instagram handles', () => {
  assert.equal(normalizeInstagram('@Nine.P'), 'nine.p')
  assert.equal(normalizeInstagram('https://www.instagram.com/ninepresents/?igsh=1'), 'ninepresents')
  assert.equal(normalizeInstagram('instagram.com/Soca_Society'), 'soca_society')
  assert.equal(normalizeInstagram('bad handle'), '')
  assert.equal(normalizeInstagram(''), '')
})
t('facebook handles', () => {
  assert.equal(normalizeFacebook('https://m.facebook.com/09Presents/'), '09Presents')
  assert.equal(normalizeFacebook('https://www.facebook.com/profile.php?id=12345'), '12345')
  assert.equal(normalizeFacebook('@thinman'), 'thinman')
  assert.equal(normalizeFacebook('facebook.com/pages/Some/123'), '123')
  assert.equal(normalizeFacebook('fb.com/'), '')
  assert.equal(normalizeFacebook('has space'), '')
})
t('tiktok handles', () => {
  assert.equal(normalizeTikTok('https://www.tiktok.com/@soca.society?lang=en'), 'soca.society')
  assert.equal(normalizeTikTok('@Soca'), 'soca')
  assert.equal(normalizeTikTok('tiktok.com/'), '')
})
t('social urls and profile list', () => {
  assert.equal(normalizeSocial('tiktok', '@A'), 'a')
  assert.equal(socialUrl('tiktok', 'a'), 'https://www.tiktok.com/@a')
  assert.equal(socialUrl('facebook', '12345'), 'https://facebook.com/profile.php?id=12345')
  assert.deepEqual(profileSocials({ instagram: 'x', facebook: '', tiktok: 'y' }).map(s => s.key), ['instagram', 'tiktok'])
  assert.deepEqual(socialProblems({ instagram: '@ok', facebook: 'no way', tiktok: '' }), ['facebook'])
})

const promoterPages = { roles: ['promoter'], promoter_page: { name: '09 Presents' }, venues: [], recent_venues: [{ name: 'Spot Lite' }, { name: 'spot lite' }, { name: 'Motor City Wine' }] }
const venuePages = { roles: ['venue'], promoter_page: null, venues: [{ venue_id: 'v1', name: 'Spot Lite', address: '2900 E Jefferson Ave', city: 'Detroit', state: 'MI' }], recent_venues: [] }

t('creator kind', () => {
  assert.equal(creatorKind(promoterPages, []), 'promoter')
  assert.equal(creatorKind(venuePages, []), 'venue')
  assert.equal(creatorKind({ roles: ['venue'], venues: [] }, ['venue']), null)
  assert.equal(creatorKind(null, ['promoter']), 'promoter')
  assert.equal(creatorKind(null, []), null)
})
t('promoter default fills empty promoter only, never the venue', () => {
  const d = creatorDefaults('promoter', promoterPages, { promoter: '', venue: '' })
  assert.deepEqual(d.patch, { promoter: '09 Presents' })
  assert.deepEqual(creatorDefaults('promoter', promoterPages, { promoter: 'Other Crew', venue: '' }).patch, {})
})
t('venue default fills empty venue with address, keeps flyer venue', () => {
  const d = creatorDefaults('venue', venuePages, { venue: '', venue_address: '' })
  assert.deepEqual(d.patch, { venue: 'Spot Lite', venue_address: '2900 E Jefferson Ave', city: 'Detroit', state: 'MI' })
  assert.deepEqual(creatorDefaults('venue', venuePages, { venue: 'Club Caribbean' }).patch, {})
  assert.deepEqual(creatorDefaults('venue', venuePages, { venue: '', venue_address: '1 Main St' }).patch, {})
  assert.equal(isOwnVenue(venuePages, { venue: 'spot lite' }), true)
  assert.equal(isOwnVenue(venuePages, { venue: 'Club Caribbean' }), false)
})
t('recent venue pills dedupe and patch', () => {
  const pills = recentVenuePills(promoterPages)
  assert.deepEqual(pills.map(p => p.name), ['Spot Lite', 'Motor City Wine'])
  assert.deepEqual(venuePillPatch({ name: ' Spot Lite ', address: '1 A St' }), { venue: 'Spot Lite', venue_address: '1 A St' })
})
t('promoter request state', () => {
  assert.equal(promoterRequestState(null), 'none')
  assert.equal(promoterRequestState({ is_promoter: true }), 'approved')
  assert.equal(promoterRequestState({ request: { status: 'pending' } }), 'pending')
  assert.equal(promoterRequestState({ request: { status: 'denied' } }), 'denied')
})

const flyers = Array.from({ length: 8 }, (_, i) => ({ id: 'e' + i, title: 'T' + i, date: '2026-12-30', venue: 'Club Caribbean', flyer_url: 'https://x/' + i + '.jpg' }))
t('invite page preview', () => {
  assert.equal(invitePage({}), null)
  assert.equal(invitePage({ page: { page_kind: 'other', name: 'X' } }), null)
  const pg = invitePage({ page: { page_kind: 'promoter', page_id: 'p1', name: '09 Presents', event_count: 21, venue_count: 6, flyers } })
  assert.equal(pg.flyers.length, 6)
  assert.equal(pg.more, 15)
  assert.equal(pageCountsLine(pg), '21 events · 6 venues')
  assert.equal(invitePageLine({ inviter_name: 'Thinman', page: { page_kind: 'promoter', name: '09 Presents' } }), 'Thinman invites you to claim your promoter page')
  assert.equal(invitePageLine({ display_name: 'A' }), 'Thinman invites you to claim your profile')
  assert.equal(pageKindLabel('dj'), 'DJ')
  const noFlyer = invitePage({ page: { page_kind: 'dj', name: 'DJ', event_count: 2, flyers: [{ id: 1, flyer_url: null }] } })
  assert.equal(noFlyer.flyers.length, 0)
})
t('admin upsert payload carries a touched page only', () => {
  const base = { id: '1', include: true, name: 'Osei', phone: '3135550142', vip: true, freeEventId: '' }
  assert.equal('page_kind' in rowsToUpsert([base]).payload[0], false)
  const a = rowsToUpsert([{ ...base, pageTouched: true, page: { kind: 'promoter', id: 'p1' } }]).payload[0]
  assert.equal(a.page_kind, 'promoter'); assert.equal(a.page_id, 'p1')
  const rm = rowsToUpsert([{ ...base, pageTouched: true, page: null }]).payload[0]
  assert.equal(rm.page_kind, null); assert.equal(rm.page_id, null)
})
console.log('verifiedPromoter tests passed (' + n + ')')
