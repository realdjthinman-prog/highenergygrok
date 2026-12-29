// Run with: node src/lib/matching.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
const { NEW, flyerPeople, initialSelections, publishPayload, unresolved, corrections, choicesOf } = await import('./matching.js')

// match_entities output shapes (from 20261205000000_matching_on_he_schema.sql)
const matches = {
  venue: { decision: 'link', venue_id: 'v1', score: 1, reason: 'address_exact', candidates: [{ id: 'v1', name: 'Club Caribbean', address: '15331 Fenkell St', city: 'Detroit', score: 1 }],
    address_conflict: { saved: '15331 Fenkell St, Detroit, MI', flyer: '15331 Fenkell Ave' } },
  people: [
    { index: 1, name: 'DJ Kay', role: 'entertainer', decision: 'link', person_id: 'p1', score: 1, reason: 'exact_name', candidates: [{ id: 'p1', name: 'Kay', score: 1 }] },
    { index: 2, name: 'Ace', role: 'entertainer', decision: 'choose', person_id: null, score: 0.7, reason: 'tie', default: 'p2',
      options: [{ id: 'p2', name: 'Ace One', score: 0.7 }, { id: 'p3', name: 'Ace Two', score: 0.69 }], candidates: [{ id: 'p2', name: 'Ace One', score: 0.7 }] },
    { index: 3, name: 'Crew', role: 'promoter', decision: 'new', person_id: null, score: 0, reason: 'no_match', candidates: [] },
  ],
}
const people = flyerPeople({ entertainers: ['DJ Kay', { name: 'Ace', type: 'MC' }], hosts: [], promoters: ['Crew'] })
assert.deepEqual(people.map(p => [p.name, p.role, p.type]), [['DJ Kay', 'entertainer', null], ['Ace', 'entertainer', 'MC'], ['Crew', 'promoter', null]])
assert.deepEqual(choicesOf(matches.people[1]).map(c => c.id), ['p2', 'p3']) // de-duplicated, options first

const sel = initialSelections(matches, people)
assert.equal(sel.venue.choice, 'v1')
assert.equal(sel.people[0].choice, 'p1')
assert.equal(sel.people[1].choice, '') // 'choose' waits for the user
assert.equal(sel.people[2].choice, NEW)
assert.deepEqual(unresolved(sel), ['Ace'])

const form = { title: 'Fri Night', event_date: '2026-12-11', start_time: '22:00', end_time: '', venue: 'Club Caribbean', venue_address: '15331 Fenkell Ave',
  city: 'Detroit', state: 'MI', description: '', ticket_url: '', age_restriction: '', dress_code: '', category: 'nightlife' }
const event = { title: 'Fri Night', event_date: '2026-12-11', event_tz: 'America/Detroit', starts_at: '2026-12-12T03:00:00.000Z' }

// defaults: linked venue/person by id, untouched 'new' leaves the server's exact-match guard on (no force_new)
sel.people[1] = { ...sel.people[1], choice: 'p3' }
let a = publishPayload({ event, form, tz: 'America/Detroit', selections: sel, people, original: form })
assert.equal(a.p_event, event) // the same row the old direct insert sent (date + tz fields untouched)
assert.deepEqual(a.p_venue, { name: 'Club Caribbean', address: '15331 Fenkell Ave', city: 'Detroit', state: 'MI', timezone: 'America/Detroit', venue_id: 'v1' })
assert.deepEqual(a.p_people, [
  { name: 'DJ Kay', role: 'entertainer', person_id: 'p1' },
  { name: 'Ace', role: 'entertainer', type: 'MC', person_id: 'p3' },
  { name: 'Crew', role: 'promoter' },
])
assert.deepEqual(a.p_corrections, [])

// overrides: matched venue -> New sets create_new; matched person -> New sets force_new; flyer address opt-in
const sel2 = initialSelections(matches, people)
sel2.venue = { ...sel2.venue, choice: NEW }
sel2.people[0] = { ...sel2.people[0], choice: NEW }
sel2.people[1] = { ...sel2.people[1], choice: 'p2' }
a = publishPayload({ event, form, tz: null, selections: sel2, people, original: form })
assert.equal(a.p_venue.create_new, true)
assert.equal(a.p_venue.venue_id, undefined)
assert.deepEqual(a.p_people[0], { name: 'DJ Kay', role: 'entertainer', force_new: true })
const sel3 = initialSelections(matches, people)
sel3.venue = { ...sel3.venue, useFlyerAddress: true }
assert.equal(publishPayload({ event, form, selections: sel3, people, original: form }).p_venue.use_flyer_address, true)

// no venue on the form -> p_venue null; no matches at all -> everyone new, nothing to resolve
assert.equal(publishPayload({ event, form: { ...form, venue: '', venue_address: '' }, selections: sel, people, original: form }).p_venue, null)
const none = initialSelections(null, people)
assert.equal(none.venue, null)
assert.deepEqual(none.people.map(p => p.choice), [NEW, NEW, NEW])
assert.deepEqual(unresolved(none), [])

// corrections: only changed fields
assert.deepEqual(corrections(form, { ...form, title: 'Friday Night', start_time: '21:00' }), [
  { field: 'title', original: 'Fri Night', corrected: 'Friday Night', entity_type: 'event' },
  { field: 'start_time', original: '22:00', corrected: '21:00', entity_type: 'event' },
])
assert.deepEqual(corrections(null, form), [])
// flyer Instagram tags -> instagram on the matching person / venue in the publish_event arguments
{
  const people2 = [{ name: 'DJ Kaykay', role: 'entertainer' }, { name: 'Crew', role: 'promoter' }]
  const r = publishPayload({ event, form, tz: null, selections: {}, people: people2, original: form, igTags: ['djkaykay', 'club_caribbean_'] })
  assert.equal(r.p_people[0].instagram, 'djkaykay')
  assert.equal(r.p_people[1].instagram, undefined)
  assert.equal(r.p_venue.instagram, 'club_caribbean_')
  const none = publishPayload({ event, form, tz: null, selections: {}, people: people2, original: form })
  assert.equal(none.p_venue.instagram, undefined)
}
console.log('matching tests passed')
