// Collapsible Create / Edit sections: which section opens, and the one-line summaries. Run: node src/lib/formSections.test.mjs
import assert from 'node:assert/strict'
import { FIELD_SECTION, SECTIONS, sectionsWithProblems, titleSummary, whenSummary, venueSummary, lineupSummary, namesSummary, ticketsSummary, rsvpSummary, detailsSummary, statusSummary, checkTags, NOT_SET } from './formSections.js'
import { validateEventForm, fullFormFromEvent } from './myEvents.js'
import { missingRequired } from './createErrors.js'

// every field a validator can complain about maps to a real section
const ids = new Set(SECTIONS.map(s => s.id))
for (const [k, s] of Object.entries(FIELD_SECTION)) assert.ok(ids.has(s), `${k} -> ${s}`)

// problems open their own section only
let open = sectionsWithProblems({ title: 'Add a title' }, { ticket_url: 'bad', rsvp_capacity: 'x' })
assert.deepEqual([...open].sort(), ['rsvp', 'tickets', 'title'])
assert.equal(sectionsWithProblems({}, null, undefined).size, 0)
assert.equal(sectionsWithProblems({ title: '' }).size, 0, 'an empty message is not a problem')
assert.deepEqual([...sectionsWithProblems(missingRequired({ title: '', event_date: '', venue: 'Club' }))].sort(), ['title', 'when'], 'missing required (Create)')
// the edit form's own validator: every key it can return lands in a section
const bad = validateEventForm({ title: '', event_date: 'nope', start_time: '25:00', end_date: 'x', dates: [], rsvp_capacity: '-1', rsvp_perk: 'x'.repeat(500), ticket_url: 'not a url', tiers: [{ name: 'a', price: 'x' }] })
for (const k of Object.keys(bad)) assert.ok(FIELD_SECTION[k], `validator key ${k} has a section`)
assert.ok(sectionsWithProblems(bad).has('title') && sectionsWithProblems(bad).has('when') && sectionsWithProblems(bad).has('tickets'))

// summaries: only what is in the form
assert.equal(titleSummary({ title: ' Night ' }), 'Night'); assert.equal(titleSummary({ title: '' }), NOT_SET)
assert.equal(whenSummary({ event_date: '2026-12-12', start_time: '21:00', end_time: '02:00', dates: [] }).replace(/, 20\d\d/, ''), 'Sat, Dec 12 · 9 PM – 2 AM')
assert.equal(whenSummary({ event_date: '2026-12-12', start_time: '', end_time: '', dates: [] }).replace(/, 20\d\d/, ''), 'Sat, Dec 12', 'no time: the date only, no made-up time')
assert.equal(whenSummary({ event_date: '', dates: [] }), NOT_SET)
assert.equal(whenSummary({ event_date: '2026-12-12', end_date: '2026-12-13', dates: [] }).replace(/, 20\d\d/g, ''), 'Sat, Dec 12 – Sun, Dec 13')
assert.equal(whenSummary({ event_date: '', dates: [{ date: '2026-12-13', start_time: '', end_time: '', label: '' }, { date: '2026-12-11', start_time: '20:00', end_time: '', label: '' }] }).replace(/, 20\d\d/g, ''), '2 dates · Fri, Dec 11 – Sun, Dec 13', 'several dates: earliest to latest')
assert.equal(venueSummary({ venue: 'Club', city: 'Detroit', state: 'MI' }), 'Club · Detroit, MI')
assert.equal(venueSummary({ venue: '', city: '', state: '' }), NOT_SET)
assert.equal(namesSummary(['A', 'B', 'C', 'D']), 'A, B +2'); assert.equal(namesSummary([]), '')
assert.equal(lineupSummary({ entertainers: 'DJ One\nDJ Two\nDJ Three', promoters: 'Promo Co\nOther' }), 'DJ One, DJ Two +1 · Promo Co +1')
assert.equal(lineupSummary({ entertainers: [], promoters: '' }), NOT_SET)
assert.equal(ticketsSummary({ ticket_url: '', tiers: [] }), 'None listed')
assert.equal(ticketsSummary({ ticket_url: 'https://t.example', tiers: [{ name: '', price: 20 }, { name: 'VIP', price: null }] }), '$20, VIP (price not listed) · Ticket link', 'no label is invented for an unlabeled price')
assert.equal(ticketsSummary({ tiers: [{ name: 'Free', price: 0 }] }), 'Free (Free)')
assert.equal(rsvpSummary({ rsvp_enabled: false }), 'Off'); assert.equal(rsvpSummary({ rsvp_enabled: true, rsvp_capacity: '50' }), 'On · limit 50'); assert.equal(rsvpSummary({ rsvp_enabled: true, rsvp_capacity: '' }), 'On · no limit')
assert.equal(detailsSummary({}), 'Nothing added'); assert.equal(detailsSummary({ age_restriction: '21+', category: 'Party', description: 'x' }), '21+ · Party · Description')
assert.equal(statusSummary({ status: 'postponed' }), 'Postponed'); assert.equal(statusSummary({}), 'On')

// summaries read the Edit form's own shape
const f = fullFormFromEvent({ title: 'Night', event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00:00', venue: 'Club', city: 'Detroit', state: 'MI', performers: [{ name: 'DJ One' }], organizers: ['Promo Co'] })
assert.equal(titleSummary(f), 'Night'); assert.match(whenSummary(f), /^Sat, Dec 12.* · 9 PM$/); assert.equal(venueSummary(f), 'Club · Detroit, MI'); assert.equal(lineupSummary(f), 'DJ One · Promo Co')

// "check" tags: unsure reading -> a tag, not an auto-open
const tags = checkTags({ dateMeta: { year_inferred: true, tz: 'America/Detroit' }, lowConf: k => k === 'venue' })
assert.ok(tags.has('when') && tags.has('venue') && !tags.has('title'))
assert.equal(checkTags({ dateMeta: { tz: 'America/Detroit' } }).size, 0); assert.equal(checkTags({}).size, 0)
console.log('formSections tests passed')

// defaults: Lineup and Tickets start open; everything else starts closed (the user's choice)
{
  const { sectionStartsOpen } = await import('./formSections.js')
  assert.deepEqual(SECTIONS.filter(s => sectionStartsOpen(s.id)).map(s => s.id), ['lineup', 'tickets'])
  for (const id of ['title', 'when', 'venue', 'rsvp', 'details', 'status']) assert.equal(sectionStartsOpen(id), false, id)
  console.log('default open sections tests passed')
}
