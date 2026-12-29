import assert from 'node:assert/strict'
import { handlesOfCard, handlesForCards, withMentions, userTagsFor } from './socialMentions.js'
import { personSocials, venueSocials, personPagePath, venuePagePath, promoterSocialsOf } from './entitySocials.js'
import { assignIgTags, tagMatchesName } from './igTagMatch.js'
import { buildLineupMap } from './lineup.js'
import { entertainersOf } from './entertainers.js'

let n = 0
const t = (name, fn) => { fn(); n++ }

t('person socials read ig_handle first, then socials', () => {
  assert.deepEqual(personSocials({ ig_handle: 'vdj_wada', socials: {} }), { instagram: 'vdj_wada' })
  assert.deepEqual(personSocials({ ig_handle: null, socials: { instagram: '@DeejTJ', tiktok: 'deejtj' } }), { instagram: 'deejtj', tiktok: 'deejtj' })
  assert.deepEqual(personSocials({}), {})
  assert.deepEqual(venueSocials({ socials: { instagram: 'https://instagram.com/clubtanebargrill/' } }), { instagram: 'clubtanebargrill' })
})

t('page paths skip junk and street addresses', () => {
  assert.equal(personPagePath('VDJ Wada'), '/dj/vdj-wada')
  assert.equal(personPagePath('SplashOff Ent.', 'promoter'), '/promoter/splashoff-ent')
  assert.equal(personPagePath('Various DJs'), '')
  assert.equal(venuePagePath('Club Tane Bar & Grill'), '/venue/club-tane-bar-and-grill')
  assert.equal(venuePagePath('20153 Northlawn St'), '')
})

t('lineup carries stored socials onto performers and promoters', () => {
  const m = buildLineupMap([
    { event_id: 'e1', role: 'entertainer', person_id: 'p1', raw_name: 'VDJ Wada', people: { name: 'VDJ Wada', ig_handle: 'vdj_wada', socials: {} } },
    { event_id: 'e1', role: 'promoter', person_id: 'p2', raw_name: null, people: { name: 'SplashOff Ent.', ig_handle: null, socials: { instagram: 'splashoffentertainment' } } },
    { event_id: 'e1', role: 'entertainer', person_id: 'p3', raw_name: 'Nobody', people: { name: 'Nobody' } },
  ])
  const e = m.get('e1')
  assert.deepEqual(e.performers[0], { id: 'p1', name: 'VDJ Wada', socials: { instagram: 'vdj_wada' } })
  assert.deepEqual(e.performers[1], { id: 'p3', name: 'Nobody' })
  assert.deepEqual(e.organizer_people[0].socials, { instagram: 'splashoffentertainment' })
  const ev = { performers: e.performers, organizer_people: e.organizer_people }
  assert.deepEqual(entertainersOf(ev)[0].socials, { instagram: 'vdj_wada' })
  assert.deepEqual(promoterSocialsOf(ev, 'splashoff ent.'), { instagram: 'splashoffentertainment' })
})

t('handles: DJs, promoters, venue, deduped', () => {
  const card = { social_handles: { entertainers: ['vdj_wada', 'VDJ_WADA'], promoters: ['splashoffentertainment'], venue: 'clubtanebargrill' } }
  assert.deepEqual(handlesOfCard(card), ['vdj_wada', 'splashoffentertainment', 'clubtanebargrill'])
  assert.deepEqual(handlesForCards([card, { social_handles: { venue: 'clubtanebargrill', entertainers: ['deejtj'] } }]), ['vdj_wada', 'splashoffentertainment', 'clubtanebargrill', 'deejtj'])
  assert.deepEqual(handlesOfCard({}), [])
})

t('mentions appended once, existing mentions kept', () => {
  const r = withMentions('Party ✨\n\nDetails 👇', ['vdj_wada', 'clubtanebargrill'])
  assert.equal(r.caption, 'Party ✨\n\nDetails 👇\n\n@vdj_wada @clubtanebargrill')
  const r2 = withMentions('With @VDJ_WADA tonight', ['vdj_wada', 'clubtanebargrill'])
  assert.equal(r2.caption, 'With @VDJ_WADA tonight\n\n@clubtanebargrill')
  assert.deepEqual(withMentions('x', []).added, [])
  assert.equal(withMentions('', ['a']).caption, '')
})

t('mentions respect caption length and the 20 mention cap', () => {
  const r = withMentions('12345', ['aaaa', 'bbbb'], { maxLen: 12 })
  assert.deepEqual(r.added, ['aaaa'])
  const many = Array.from({ length: 25 }, (_, i) => 'dj' + i)
  assert.equal(withMentions('hello', many).added.length, 20)
})

t('user tags carry username and a position', () => {
  const tags = userTagsFor(['vdj_wada', 'clubtanebargrill'])
  assert.deepEqual(tags.map(x => x.username), ['vdj_wada', 'clubtanebargrill'])
  for (const x of tags) { assert.ok(x.x > 0 && x.x < 1); assert.equal(x.y, 0.95) }
})

t('flyer ig tags map to the right person or venue only when clear', () => {
  assert.ok(tagMatchesName('iamafrofusion', 'AFRO FUSION'))
  assert.ok(tagMatchesName('clubtanebargrill', 'Club Tane Bar & Grill'))
  assert.ok(tagMatchesName('_taelil', '@_taelil'))
  assert.ok(!tagMatchesName('vdj_wada', 'DJ Marine'))
  const r = assignIgTags({ tags: ['iamafrofusion', 'clubtanebargrill'], names: [{ name: 'AFRO FUSION', role: 'promoter' }, { name: 'DJ Ringo', role: 'entertainer' }], venue: 'Club Tane Bar & Grill' })
  assert.equal(r.people.get(0), 'iamafrofusion')
  assert.equal(r.people.has(1), false)
  assert.equal(r.venue, 'clubtanebargrill')
  // ambiguous: one tag matching two names is left alone
  const amb = assignIgTags({ tags: ['kolalounge'], names: [{ name: 'Kola Lounge' }], venue: 'Kola Lounge' })
  assert.equal(amb.people.size, 0)
  assert.equal(amb.venue, '')
})

console.log('socialMentions tests passed:', n)
