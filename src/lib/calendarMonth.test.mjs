import assert from 'node:assert/strict'
import { shiftMonth, monthsBetween, monthLabel, monthWeeks, weekBands, daysInMonth } from './calendarMonth.js'
import { holidaysOn, addDaysKey } from './holidays.js'

assert.equal(shiftMonth('2026-12', 1), '2027-01')
assert.equal(shiftMonth('2027-01', -1), '2026-12')
assert.equal(shiftMonth('2026-05', -17), '2024-12')
assert.deepEqual(monthsBetween('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02'])
assert.equal(monthLabel('2026-12', 2026), 'December'); assert.equal(monthLabel('2027-01', 2026), 'January 2027')
assert.equal(daysInMonth('2028-02'), 29)

// December 2026 starts on a Tuesday
const w = monthWeeks('2026-12')
assert.equal(w.length, 6); assert.deepEqual(w[0].slice(0, 3), [null, null, '2026-12-01'])
assert.equal(w.flat().filter(Boolean).length, 31)

// Kwanzaa (Dec 26 Sat -> Jan 1) : Sat Dec 26 sits alone at the end of its row but continues to the next row
const isH = (d) => holidaysOn(d).length > 0
const prev = (d) => addDaysKey(d, -1), next = (d) => addDaysKey(d, 1)
const row4 = w[3] // Dec 20-26
assert.deepEqual(weekBands(row4, isH, prev, next), [{ from: 5, to: 6, openLeft: false, openRight: true }]) // 25 Christmas + 26 Kwanzaa
const row5 = w[4] // Dec 27-31
assert.deepEqual(weekBands(row5, isH, prev, next), [{ from: 0, to: 4, openLeft: true, openRight: false }])
console.log('calendarMonth: ok')
