import assert from 'node:assert/strict'
import { computePatterns, validateConcepts, checkPairClaims, localDate, titleKey, nextSeasonDate, SEASONS, unsupportedNumbers, pickStyleRefs, buildIdeaRequest, usableName } from '../api/_lib/eventIdeas.js'
import { ideaPatch, splitTags, searchPeople, ideaDateLabel } from '../src/lib/eventIdeas.js'

const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const V1 = u(901), V2 = u(902), A = u(1), B = u(2), C = u(3), X = u(4)
const ev = (n, date, venue_id, title = 'Afro Plus Dancehall') => ({ id: u(100 + n), title, venue_id, venue: '', category: 'nightlife', when: `${date}T00:00:00+00:00`, series: null })
const events = [ev(1, '2026-09-03', V1), ev(2, '2026-10-01', V1), ev(3, '2026-11-05', V1), ev(4, '2026-11-07', V2, 'Bashment'), ev(5, '2025-12-25', V1, 'Christmas Bash'), ev(6, '2026-10-03', V2, 'Bashment')]
const lineups = []
for (const e of events) for (const p of [A, B]) lineups.push({ event_id: e.id, person_id: p, role: 'entertainer', order: null })
lineups.push({ event_id: events[3].id, person_id: C, role: 'entertainer', order: null }, { event_id: events[3].id, person_id: X, role: 'entertainer', order: null })
const src = { events, lineups, people: [{ id: A, name: 'High Energy Sound', type: 'sound_system' }, { id: B, name: 'DJ Bee', type: 'dj' }, { id: C, name: 'DJ Cee', type: 'dj' }, { id: X, name: 'Unnamed entertainer 1234', type: 'artist' }],
  venues: [{ id: V1, name: 'The Office', city: 'Detroit' }, { id: V2, name: 'Club Caribbean', city: 'Detroit' }],
  styles: [{ event_id: events[2].id, themes: ['dancehall', 'afrobeats'], designer: 'MD GRAPHIC DESIGNS', layout: 'collage_of_photos' }, { event_id: events[3].id, themes: ['dancehall'], designer: null, layout: 'single_photo_hero' }] }

// dates
assert.equal(localDate('2026-12-13T02:00:00+00:00'), '2026-12-12', 'a 9 pm Detroit start stored in UTC is the evening before')
assert.equal(localDate('2026-12-13T00:00:00+00:00'), '2026-12-13', 'date-only rows keep their day')
assert.equal(nextSeasonDate(SEASONS.find(s => s.key === 'valentines'), '2026-12-09', 90), '2027-02-14')
assert.equal(nextSeasonDate(SEASONS.find(s => s.key === 'labor_day'), '2026-12-09', 90), null)
assert.equal(titleKey('AFRO Plus Dancehall CHRISTMAS BASH'), titleKey('Afro Plus Dancehall - New Year Edition'))
assert.equal(titleKey('AFRO+DANCEHALL'), 'afro plus dancehall')
assert.ok(!usableName('Unnamed entertainer 7f732bc5') && usableName('DJ Pressure'))

// patterns
const p = computePatterns(src, { today: '2026-12-09', horizon: 90 })
const ab = p.pairs.find(x => [x.a.id, x.b.id].sort().join() === [A, B].sort().join())
assert.equal(ab.shared, 6, 'A and B shared every lineup')
assert.ok(!p.pairs.some(x => x.a.id === X || x.b.id === X), 'placeholder people are left out')
assert.ok(p.recurring.some(r => r.name.startsWith('Afro Plus') && r.cadence === 'monthly' && r.usual_day === 'Thursday'), 'monthly Thursday night is due again')
assert.ok(p.seasonal.some(s => s.key === 'season:christmas' && s.past_events === 1))
assert.deepEqual(p.venueDays[V1].sort(), ['Thursday'])

// claims
assert.deepEqual(checkPairClaims('High Energy Sound and DJ Bee have shared 6 lineups, 4 of them at The Office.', src, '2026-12-09'), [])
assert.equal(checkPairClaims('High Energy Sound and DJ Bee have shared 7 lineups.', src, '2026-12-09').length, 1)
assert.equal(checkPairClaims('High Energy Sound and DJ Bee have shared 6 lineups, 3 at The Office.', src, '2026-12-09').length, 1)
assert.deepEqual(unsupportedNumbers('shared 6 lineups on 2026-12-01', [{ shared: 6 }]), [])

// validation
const good = { title: 'Neon Palm Groove', idea_date: '2027-01-07', venue_id: V1, lineup: [A, B, u(777)], themes: ['Dancehall'], vibe: ['hype'], style_refs: [u(5555)],
  why: 'High Energy Sound and DJ Bee have shared 6 lineups, 4 of them at The Office.', pattern_source: 'recurring', pattern_keys: [] }
const v = validateConcepts([
  good,
  { ...good, title: 'Same Night Glow' },                                         // same date + venue
  { ...good, idea_date: '2027-01-09', title: 'Saturday Night Glow' },              // venue never on Saturday
  { ...good, idea_date: '2027-01-14', title: 'Tinsel Christmas Jam' },             // holiday word off-date
  { ...good, idea_date: '2027-01-21', venue_id: u(999) },                             // unknown venue
  { ...good, idea_date: '2027-01-28', lineup: [A, u(778)] },                          // only one real person
  { ...good, idea_date: '2026-12-01' },                                               // past
  { ...good, idea_date: '2027-02-04', title: 'Best of 2024' },                       // wrong year
  { ...good, idea_date: '2027-02-18', title: 'Velvet Friday Glow' },                 // Thursday date, Friday title
  { ...good, idea_date: '2027-02-11', why: 'High Energy Sound and DJ Bee have shared 9 lineups.' }, // wrong count
], src, p, { count: 12 })
assert.equal(v.accepted.length, 1, JSON.stringify(v.rejected))
assert.equal(v.rejected.length, 9)
const summer = { ...src, events: [...src.events, ev(7, '2026-07-10', u(903), 'Patio'), ev(8, '2026-08-14', u(903), 'Patio')], venues: [...src.venues, { id: u(903), name: 'Patio' }],
  lineups: [...src.lineups, ...[7, 8].flatMap(n => [A, B].map(pp => ({ event_id: u(100 + n), person_id: pp, role: 'entertainer' })))] }
const ps = computePatterns(summer, { today: '2026-12-09' })
assert.match(validateConcepts([{ ...good, venue_id: u(903), idea_date: '2027-01-08', why: 'ok' }], summer, ps).rejected[0]?.problems.join() || '', /warm months/)
const a = v.accepted[0]
assert.deepEqual(a.lineup, [A, B], 'invented person dropped')
assert.deepEqual(a.inputs.dropped_people, [u(777)])
assert.ok(a.style_refs.length >= 1 && a.style_refs.every(id => src.styles.some(s => s.event_id === id)), 'style refs only from described flyers')
assert.equal(a.day_of_week, 4)
assert.deepEqual(a.themes, ['dancehall'])
// overuse: a non-host person in more than 3 concepts is refused
const many = ['2027-01-07', '2027-01-14', '2027-01-21', '2027-01-28', '2027-02-04'].map((d, i) => ({ ...good, idea_date: d, title: `Velvet Groove ${['One','Two','Three','Four','Five'][i]}`, why: 'High Energy Sound and DJ Bee have shared 6 lineups.' }))
const vm = validateConcepts(many, src, p, { count: 12 })
assert.equal(vm.accepted.length, 1, 'same lineup repeated is refused');
assert.equal(pickStyleRefs(p.styleRefs, { themes: ['dancehall'], venue_id: V1 }, 2)[0], events[2].id)
const req = buildIdeaRequest(p, { count: 5, avoid: { accepted: [{ title: 'T' }], usedUp: [{ id: B, name: 'DJ Bee' }] } })
assert.match(req.messages[0].content, /DO NOT USE these people/); assert.equal(req.response_format.json_schema.strict, true)

// UI helpers
const idea = { title: 'T', idea_date: '2027-01-07', venue_id: V1, lineup: [{ id: A }, { id: B }], themes: ['dancehall'] }
assert.deepEqual(ideaPatch(idea, { title: 'T', idea_date: '2027-01-07', venue_id: V1, lineup: [{ id: A }, { id: B }], themes: 'dancehall' }), {})
assert.deepEqual(ideaPatch(idea, { title: 'New', idea_date: '2027-01-14', venue_id: V2, lineup: [{ id: B }], themes: 'Reggae, dancehall' }),
  { title: 'New', idea_date: '2027-01-14', venue_id: V2, lineup: [B], themes: ['reggae', 'dancehall'] })
assert.deepEqual(splitTags(' A, b ,a,'), ['a', 'b'])
assert.deepEqual(searchPeople([{ id: 1, name: 'DJ Bee' }, { id: 2, name: 'DJ Cee' }], 'dj', [2]).map(x => x.id), [1])
assert.equal(ideaDateLabel({ idea_date: '2027-01-07' }), 'Thu, Jan 7, 2027')
console.log('eventIdeas tests ok')

// ---- variety rules (stage 2b) ----
{
  const src2 = { ...src,
    events: [...src.events, ev(9, '2026-12-01', V2, 'Jerk x Jollof'), ev(10, '2026-06-01', V2, 'Jerk x Jollof Detroit'), ev(11, '2026-11-28', V2, 'Riddim Rumble')],
    venues: src.venues }
  src2.events = src2.events.map(e => e.title === 'Jerk x Jollof' || e.title === 'Jerk x Jollof Detroit' ? { ...e, promoters: ['JerkxJollof'] } : e)
  const p2 = computePatterns(src2, { today: '2026-12-09' })
  assert.ok(p2.otherBrands.some(b => b.family === 'jerk jollof' && /jerk/i.test(b.promoter)), 'other promoter brand detected')
  assert.ok(!p2.otherBrands.some(b => b.family.startsWith('afro plus')), 'HES-promoted family is not an other-promoter brand')
  const base = { idea_date: '2027-01-07', venue_id: V1, lineup: [B, C], themes: ['dancehall'], vibe: [], style_refs: [], why: 'They have shared 1 lineup before.', pattern_source: 'mixed', pattern_keys: [] }
  const r1 = validateConcepts([{ ...base, title: 'Afro Plus Dancehall Finale Groove' }], src2, p2)
  assert.match(r1.rejected[0]?.problems.join() || '', /reuses the past event/, 'fuzzy past-title match')
  const r2 = validateConcepts([{ ...base, title: 'Jerk X Jollof Night Out' }], src2, p2)
  assert.match(r2.rejected[0]?.problems.join() || '', /brand/, 'other promoter brand refused')
  const r3 = validateConcepts([{ ...base, title: 'Neon Palm Affair', why: 'Shared 1 lineups at Club Caribbean.' }], src2, p2)
  assert.match(r3.rejected[0]?.problems.join() || '', /why mentions club caribbean/, 'why must name the concept venue')
  const r4 = validateConcepts([{ ...base, title: 'Neon Palm Affair' }], src2, p2)
  assert.equal(r4.accepted.length, 1, JSON.stringify(r4.rejected))
  assert.ok(r4.accepted[0].style_refs.length >= 2 && r4.accepted[0].style_refs.every(id => src2.styles.some(s => s.event_id === id)))
  // HES share: at most half of the concepts
  const hes = [['2027-01-07', 'Copper Sky Social', [A, C]], ['2027-01-14', 'Velvet Moon Affair', [A, B]], ['2027-01-21', 'Indigo Wave Linkup', [A, C, B]]].map(([d, t, l]) => ({ ...base, idea_date: d, title: t, lineup: l }))
  const rh = validateConcepts(hes, src2, p2, { count: 4 })   // hesMax = 2
  assert.equal(rh.accepted.length, 2); assert.equal(rh.hesCount, 2)
  console.log('variety rule tests ok')
}
{
  const p3 = computePatterns(src, { today: '2026-12-09' })
  const mk = (d, t, l) => ({ title: t, idea_date: d, venue_id: V1, lineup: l, themes: [], vibe: [], style_refs: [], why: 'High Energy Sound and DJ Bee have shared 6 lineups.', pattern_source: 'mixed', pattern_keys: [] })
  const r = validateConcepts([mk('2027-01-07', 'Velvet Groove One', [A, B]), mk('2027-01-14', 'Copper Sky Social', [B, A]), mk('2027-01-21', 'Velvet Groove Two', [B, C])], src, p3)
  assert.equal(r.accepted.length, 1, JSON.stringify(r.rejected))
  assert.match(r.rejected.map(x => x.problems.join()).join('|'), /same lineup/)
  assert.match(r.rejected.map(x => x.problems.join()).join('|'), /title too similar/)
  console.log('duplicate lineup / title tests ok')
}
