import assert from 'node:assert/strict'
import { holidaysForYear, holidaysOn, holidaysBetween, easter, nthWeekday, SEASONS_BY_YEAR } from './holidays.js'

const names = (day) => holidaysOn(day).map(h => h.name)
const has = (day, name) => assert.ok(names(day).includes(name), `${name} on ${day}; got ${JSON.stringify(names(day))}`)

// ---- 2026 matches the original shared/holidays.ts (fixed + its hardcoded 2026 movable dates) ----
const ORIGINAL_2026 = [
  ['2026-01-19', 'MLK Day'], ['2026-02-16', 'Presidents\' Day'], ['2026-05-25', 'Memorial Day'], ['2026-09-07', 'Labor Day'],
  ['2026-10-12', 'Columbus Day'], ['2026-11-26', 'Thanksgiving'], ['2026-04-05', 'Easter'], ['2026-05-10', 'Mother\'s Day'],
  ['2026-06-21', 'Father\'s Day'], ['2026-02-16', 'Trinidad Carnival'], ['2026-02-17', 'Trinidad Carnival'],
  ['2026-04-09', 'Jamaica Carnival'], ['2026-04-14', 'Jamaica Carnival'], ['2026-08-03', 'Barbados Kadooment Day'],
  ['2026-01-01', 'New Year\'s Day'], ['2026-01-01', 'Haiti Independence Day'], ['2026-06-19', 'Juneteenth'], ['2026-07-04', 'Independence Day'],
  ['2026-11-11', 'Veterans Day'], ['2026-12-25', 'Christmas Day'], ['2026-12-31', 'New Year\'s Eve'], ['2026-12-12', 'Kenya Independence Day'],
  ['2026-08-06', 'Jamaica Independence Day'], ['2026-05-23', 'Jamaica Labour Day'], ['2026-11-30', 'Barbados Independence Day'],
  ['2026-12-26', 'Kwanzaa'], ['2026-05-25', 'Africa Day'], ['2026-10-01', 'Nigeria Independence Day'], ['2026-03-06', 'Ghana Independence Day'],
  ['2026-09-21', 'Belize Independence Day'], ['2026-09-21', 'Ghana Founders\' Day'], ['2026-01-19', 'Timkat (Ethiopian Epiphany)'],
]
for (const [d, n] of ORIGINAL_2026) has(d, n)
// the original had 33 fixed (incl. Kwanzaa Begins) + 12 variable = 45 entries; Kwanzaa Begins became the Kwanzaa season, nothing dropped
assert.equal(holidaysForYear(2026).length, 33 + 12)

// ---- seasons ----
for (const d of ['2026-12-26', '2026-12-29', '2027-01-01']) has(d, 'Kwanzaa') // Kwanzaa crosses New Year
assert.ok(!names('2027-01-02').includes('Kwanzaa'))
assert.ok(!names('2026-12-25').includes('Kwanzaa'))
for (const d of ['2026-04-09', '2026-04-11', '2026-04-14']) has(d, 'Jamaica Carnival')
const kw = holidaysOn('2026-12-28').find(h => h.name === 'Kwanzaa')
assert.equal(kw.season, true); assert.equal(kw.start, '2026-12-26'); assert.equal(kw.end, '2027-01-01')

// ---- 2027 sample: rules carry forward, yearly-only seasons do NOT get invented ----
const SAMPLE_2027 = [
  ['2027-01-18', 'MLK Day'], ['2027-02-15', 'Presidents\' Day'], ['2027-05-31', 'Memorial Day'], ['2027-09-06', 'Labor Day'],
  ['2027-10-11', 'Columbus Day'], ['2027-11-25', 'Thanksgiving'], ['2027-03-28', 'Easter'], ['2027-05-09', 'Mother\'s Day'],
  ['2027-06-20', 'Father\'s Day'], ['2027-02-08', 'Trinidad Carnival'], ['2027-02-09', 'Trinidad Carnival'],
  ['2027-08-02', 'Barbados Kadooment Day'], ['2027-12-25', 'Christmas Day'], ['2027-12-26', 'Kwanzaa'],
]
for (const [d, n] of SAMPLE_2027) has(d, n)
assert.equal(SEASONS_BY_YEAR[2027], undefined)
assert.ok(!holidaysForYear(2027).some(h => h.name === 'Jamaica Carnival'), 'no invented Jamaica Carnival for 2027')

// ---- helpers ----
assert.equal(easter(2025), '2025-04-20'); assert.equal(easter(2028), '2028-04-16'); assert.equal(easter(2030), '2030-04-21')
assert.equal(nthWeekday(2026, 5, 1, -1), '2026-05-25')
assert.equal(nthWeekday(2028, 11, 4, 4), '2028-11-23')
// December 2026 band check: Kenya, Christmas, Kwanzaa, NYE all inside the month
const dec = holidaysBetween('2026-12-01', '2026-12-31').map(h => h.name)
for (const n of ['Kenya Independence Day', 'Christmas Day', 'Kwanzaa', 'New Year\'s Eve']) assert.ok(dec.includes(n), n)
// January 2027 still shows the tail of 2026's Kwanzaa
assert.ok(holidaysBetween('2027-01-01', '2027-01-31').some(h => h.name === 'Kwanzaa' && h.start === '2026-12-26'))

console.log('holidays: ok')
