import assert from 'node:assert/strict'
import { handlesOfCard, handlesForCards, withMentions, userTagsFor } from './socialMentions.js'
import { attachSocialHandles } from '../../api/_lib/socialMentions.js'
import { personSocials, personInstagramHandles, venueSocials, personPagePath, venuePagePath, promoterSocialsOf } from './entitySocials.js'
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


const asyncTests = []
const ta = (name, fn) => { asyncTests.push([name, fn]) }

t('crew members expand to every Instagram handle, deduped and in stored order', () => {
  const crew = { ig_handle: null, socials: { instagram_members: ['realdjthinman', '@DJKhado', 'REALDJTHINMAN', 'not a handle', null, 3] } }
  assert.deepEqual(personInstagramHandles(crew), ['realdjthinman', 'djkhado'])
  assert.deepEqual(personInstagramHandles({ ig_handle: 'own_crew', socials: { instagram_members: ['djkhado', 'own_crew'] } }), ['own_crew', 'djkhado'])
  assert.deepEqual(personInstagramHandles({ ig_handle: 'vdj_wada', socials: { instagram_members: 'junk' } }), ['vdj_wada'])
  assert.deepEqual(personInstagramHandles({ socials: { instagram: '@DeejTJ' } }), ['deejtj'])
  assert.deepEqual(personInstagramHandles(null), [])
})

ta('loader tags crew members and hosts alongside entertainers, promoters and venue', async () => {
  const e1 = '552742ab-024b-4184-9423-0a79ceb35ddf'
  const e2 = 'e37c6dfa-16c0-4a9c-be8a-67d705465b71'
  const e3 = '11111111-1111-4111-8111-111111111111'
  const crew = { ig_handle: null, socials: { instagram_members: ['realdjthinman', 'djkhado'] } }
  const row = (event_id, role, people, status = 'confirmed') => ({ event_id, role, people, status })
  const rows = [
    row(e1, 'entertainer', crew),
    row(e1, 'entertainer', { ig_handle: 'buju_mental_music' }),
    row(e1, 'entertainer', { ig_handle: 'djkhado' }),
    row(e1, 'promoter', crew),
    row(e2, 'entertainer', { ig_handle: 'deejtj' }),
    row(e2, 'host', { ig_handle: 'chike.ng' }),
    row(e2, 'host', { socials: { instagram: 'ngallangallaroland' } }),
    row(e2, 'promoter', { ig_handle: 'splashoffentertainment' }),
    row(e2, 'host', { ig_handle: 'pending_host' }, 'pending'),
    row(e2, 'sponsor', { ig_handle: 'some_sponsor' }),
    row(e3, 'host', { socials: { instagram_members: ['host_one', 'host_two'] } }),
  ]
  const ctx = {
    env: { SUPABASE_SERVICE_ROLE_KEY: 'test-key' },
    log: (x) => { throw new Error(JSON.stringify(x)) },
    fetch: async (url) => {
      const u = new URL(url)
      let body
      if (u.pathname.endsWith('/event_people')) {
        const roles = u.searchParams.get('role').replace(/^in\.\(|\)$/g, '').split(',')
        const status = u.searchParams.get('status').replace(/^eq\./, '')
        assert.equal(u.searchParams.get('order'), 'billing_order.asc.nullslast')
        body = rows.filter(r => roles.includes(r.role) && r.status === status)
      } else if (u.pathname.endsWith('/events')) {
        body = [{ id: e1, venues: { socials: { instagram: 'club_caribbean_' } } }]
      } else throw new Error('unexpected url ' + url)
      return { ok: true, json: async () => body }
    },
  }
  const cards = await attachSocialHandles([{ id: e1 }, { id: e2 }, { id: e3 }], ctx, 'https://example.test')
  assert.deepEqual(cards[0].social_handles, { entertainers: ['realdjthinman', 'djkhado', 'buju_mental_music'], hosts: [], promoters: ['realdjthinman', 'djkhado'], venue: 'club_caribbean_' })
  assert.deepEqual(handlesOfCard(cards[0]), ['realdjthinman', 'djkhado', 'buju_mental_music', 'club_caribbean_'])
  assert.deepEqual(handlesOfCard(cards[1]), ['deejtj', 'chike.ng', 'ngallangallaroland', 'splashoffentertainment'])
  assert.deepEqual(handlesOfCard(cards[2]), ['host_one', 'host_two'])
  const caption = 'At (@club_caribbean_) with @DJKhado'
  const all = handlesForCards(cards)
  const result = withMentions(caption, [...all, ...all])
  assert.deepEqual(result.added, ['realdjthinman', 'buju_mental_music', 'deejtj', 'chike.ng', 'ngallangallaroland', 'splashoffentertainment', 'host_one', 'host_two'])
  assert.equal(result.caption, caption + '\n\n' + result.added.map(h => '@' + h).join(' '))
  assert.deepEqual(withMentions(result.caption, all).added, [])
  assert.deepEqual(userTagsFor(handlesOfCard(cards[0])).map(x => x.username), ['realdjthinman', 'djkhado', 'buju_mental_music', 'club_caribbean_'])
})

for (const [name, fn] of asyncTests) { await fn(); n++; }
console.log('socialMentions tests passed:', n)
