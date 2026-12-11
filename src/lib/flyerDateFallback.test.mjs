import assert from 'node:assert/strict'
import { firstDateInText, resolveYear, withFirstDateFromText, detroitToday } from './flyerDateFallback.js'
import { missingRequired } from './createErrors.js'

// Fri Dec 11 2026, 4:03 AM Detroit (09:03 UTC): the time of the real upload.
const NOW = new Date('2026-12-11T09:03:46Z')
const di = (o = {}) => ({ raw_date_text: 'DECEMBER 13 AND EVERY SUNDAY', dates: [], is_range: false, year_explicit: false, recurring: 'December 13 and every Sunday', start_time: '21:00', end_time: null, ...o })
// What analyse-flyer answered at 4:03 AM: no date at all.
const answer = (o = {}) => ({ title: 'Sunday Service', venue: 'Club Nova', event_date: '', start_time: '', end_time: '', description: '', raw_date_text: 'DECEMBER 13 AND EVERY SUNDAY', occurrences: [], _partial: true, needs_review: true, warnings: ['Only a recurring pattern was found; no concrete dates.'], date_info: di(), ...o })

assert.deepEqual(detroitToday(NOW), { y: 2026, m: 12, d: 11 })
assert.deepEqual(detroitToday(new Date('2026-12-12T03:30:00Z')), { y: 2026, m: 12, d: 11 }, 'Detroit day, not the UTC day')

// the repro: before the fix this answer left event_date blank, so Publish was blocked
assert.equal(missingRequired({ title: 'Sunday Service', venue: 'Club Nova', event_date: answer().event_date }).event_date, 'Add the date')
const fixed = withFirstDateFromText(answer(), NOW)
assert.equal(fixed.event_date, '2026-12-13')
assert.equal(fixed.start_time, '21:00')
assert.equal(fixed.description, 'December 13 and every Sunday')
assert.equal(fixed.date_from_text, true)
assert.equal(fixed._partial, false)
assert.ok(fixed.warnings.some((w) => w.includes('read from the printed text')))
assert.equal(fixed.end_date, undefined, 'one event, no weekly copies')
assert.deepEqual(missingRequired({ title: fixed.title, venue: fixed.venue, event_date: fixed.event_date }), {}, 'Publish is no longer blocked by the date')

// description: the note is added once, after what the reader wrote
assert.equal(withFirstDateFromText(answer({ description: 'Island vibes' }), NOW).description, 'Island vibes\nDecember 13 and every Sunday')
assert.equal(withFirstDateFromText(answer({ description: 'Join us December 13 and every Sunday!' }), NOW).description, 'Join us December 13 and every Sunday!')

// date text only in raw_date_text / only in recurring; other shapes
assert.equal(withFirstDateFromText(answer({ date_info: di({ recurring: 'every Sunday' }) }), NOW).event_date, '2026-12-13')
assert.equal(withFirstDateFromText(answer({ raw_date_text: null, date_info: di({ raw_date_text: null, recurring: 'Dec 13th & every Sunday after' }) }), NOW).event_date, '2026-12-13')
assert.equal(withFirstDateFromText(answer({ raw_date_text: '12/13', date_info: di({ raw_date_text: '12/13' }) }), NOW).event_date, '2026-12-13')
assert.equal(withFirstDateFromText(answer({ raw_date_text: 'SUN DEC 13 | EVERY SUNDAY' }), NOW).event_date, '2026-12-13')

// year: next occurrence (Jan rolls to next year), a printed year is kept, a just-passed date stays in the past (30-day grace as on the server)
assert.equal(withFirstDateFromText(answer({ raw_date_text: 'January 3 and every Sunday' }), NOW).event_date, '2027-01-03')
assert.equal(withFirstDateFromText(answer({ raw_date_text: 'Dec 13, 2026 and every Sunday' }), NOW).event_date, '2026-12-13')
assert.equal(withFirstDateFromText(answer({ raw_date_text: 'December 6 and every Sunday' }), NOW).event_date, '2026-12-06')
assert.equal(resolveYear(12, 13, 'Sunday', { y: 2026, m: 12, d: 11 }), 2026)
assert.equal(resolveYear(2, 29, null, { y: 2026, m: 12, d: 11 }), 2028)

// NOT applied: pure patterns, an answer that already has a date, a dates list from the reader, errors
for (const rec of ['every Friday', 'Fridays', 'first Saturday of the month', 'every 1st Friday', 'Sundays in December', 'Thursdays from 9PM']) {
  const a = answer({ raw_date_text: rec, date_info: di({ raw_date_text: rec, recurring: rec }) })
  assert.equal(withFirstDateFromText(a, NOW), a, rec)
  assert.equal(a.event_date, '')
}
const withDate = answer({ event_date: '2026-12-20' })
assert.equal(withFirstDateFromText(withDate, NOW), withDate)
const withOcc = answer({ occurrences: [{ localDate: '2026-12-20' }] })
assert.equal(withFirstDateFromText(withOcc, NOW), withOcc)
const listed = answer({ date_info: di({ dates: [{ month: 12, day: 20 }] }) })
assert.equal(withFirstDateFromText(listed, NOW), listed)
const err = { error: 'x' }
assert.equal(withFirstDateFromText(err, NOW), err)
assert.equal(withFirstDateFromText(null, NOW), null)
assert.deepEqual(withFirstDateFromText({}, NOW), {})

// parser shapes
const f = (t) => { const d = firstDateInText(t); return d && `${d.month}/${d.day}/${d.year ?? ''}/${d.weekday ?? ''}` }
assert.equal(f('Sunday, December 13th, 2026'), '12/13/2026/Sunday')
assert.equal(f('13 December'), '12/13//')
assert.equal(f('13/12 every Sunday'), '12/13//')
assert.equal(f('Feb 30'), null)
assert.equal(f('May the 4th'), null)
assert.equal(f('doors 10:30, $5.00 before 11'), null)
assert.equal(f('Dec 2026'), null)
console.log('flyerDateFallback tests passed')
