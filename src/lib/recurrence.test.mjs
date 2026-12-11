import assert from 'node:assert/strict'
import { recurrenceFromText, recurrenceLabel } from './recurrence.js'

assert.equal(recurrenceFromText('DECEMBER 13 AND EVERY SUNDAY'), 'Every Sunday')
assert.equal(recurrenceFromText('every Sundays'), 'Every Sunday')
assert.equal(recurrenceFromText('Every other Friday'), 'Every other Friday')
assert.equal(recurrenceFromText('first saturday of every month'), 'First Saturday of the month')
assert.equal(recurrenceFromText('LAST THURS OF THE MONTH'), 'Last Thursday of the month')
assert.equal(recurrenceFromText('every week'), 'Weekly')
assert.equal(recurrenceFromText('DECEMBER 13'), '')
assert.equal(recurrenceFromText('Sunday December 13'), '')       // a weekday alone is not a repeat
assert.equal(recurrenceFromText('everyday low prices'), '')
assert.equal(recurrenceFromText(null), '')
// stored cadence wins over the printed text
assert.equal(recurrenceLabel({ recurring_frequency: 'weekly', recurring_day_of_week: 5, event_date: '2026-12-11', raw_date_text: 'every sunday' }), 'Every Friday')
assert.equal(recurrenceLabel({ raw_date_text: 'DECEMBER 13 AND EVERY SUNDAY' }), 'Every Sunday')
assert.equal(recurrenceLabel({ raw_date_text: 'DEC 13' }), '')
assert.equal(recurrenceLabel(null), '')
assert.equal(recurrenceFromText('Thursdays'), '')
assert.equal(recurrenceFromText('Thursdays', { loose: true }), 'Every Thursday')
assert.equal(recurrenceFromText('Saturdays at Club X', { loose: true }), 'Every Saturday')
console.log('recurrence ok')
