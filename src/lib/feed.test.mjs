// Run with: node src/lib/feed.test.mjs   (also part of `npm test`)
// Fixtures are the real series from the backup (group ids shortened) plus standalone events.
import assert from 'node:assert/strict'
import fs from 'node:fs'
const { collapseSeries, dayOf, visibilityFilters } = await import('./feed.js')
const T = await import('./eventTime.js')

const ev = (id, date, group = null, title = id) => ({ id, event_date: date, recurring_group_id: group, title })
const afro = ['2027-01-02', '2027-02-02', '2027-03-02', '2027-04-02', '2027-05-02', '2027-06-02', '2027-07-02', '2027-08-02'].map((d, i) => ev('afro' + i, d + 'T00:00:00+00:00', 'cd952ebc'))
const afroPast = ['2026-10-02', '2026-11-02', '2026-12-02'].map((d, i) => ev('afroP' + i, d + 'T00:00:00+00:00', 'cd952ebc'))
const standalone = [ev('lagos', '2026-02-19T00:00:00+00:00'), ev('tonight', '2026-12-04T00:00:00+00:00')]
const today = '2026-12-04'
const { upcoming, past } = collapseSeries([...afro, ...afroPast, ...standalone], today)

// upcoming: one card per series (the NEXT date), standalone today included
assert.deepEqual(upcoming.map(e => e.id).sort(), ['afro0', 'tonight'])
// past: one card per series (the MOST RECENT past date) + standalone
assert.deepEqual(past.map(e => e.id).sort(), ['afroP2', 'lagos'])
// the stored date is shown as is: 2027-08-02 is a Monday in the calendar, 2027-02-02 a Tuesday (no shifting)
assert.equal(T.formatDay('2027-08-02T00:00:00+00:00', new Date('2026-12-04T17:00:00Z')), 'Mon, Aug 2, 2027')
assert.equal(T.formatDay('2027-02-02T00:00:00+00:00', new Date('2026-12-04T17:00:00Z')), 'Tue, Feb 2, 2027')
// "upcoming" is a calendar-date comparison in Detroit: midnight-UTC stored dates never move a day
assert.equal(dayOf('2026-12-04T00:00:00+00:00'), '2026-12-04')
assert.equal(T.eventStatus({ event_date: '2026-12-04T00:00:00+00:00' }, new Date('2026-12-05T04:30:00Z')), 'upcoming') // 11:30 PM Dec 4 in Detroit
assert.equal(T.eventStatus({ event_date: '2026-12-04T00:00:00+00:00' }, new Date('2026-12-05T05:30:00Z')), 'past') // 12:30 AM Dec 5 in Detroit
// rows with no date never show; a series with no future row falls back to its latest past row
assert.equal(collapseSeries([{ id: 'x', event_date: null }], today).past.length, 0)
assert.deepEqual(collapseSeries(afroPast, today).past.map(e => e.id), ['afroP2'])

// visibility filters (original getScopedEvents)
const f = visibilityFilters(new Date('2026-12-04T12:00:00Z'))
assert.equal(f.mainPage, 'main_page_status.eq.approved')
assert.ok(f.status.includes('status_changed_at.gte.2026-12-02T12:00:00.000Z'))

// against the real dump when it is on this machine (never committed): the original rules must give 5 upcoming cards
const csv = '/workspace/high-energy/migration-data/real/events.csv'
if (fs.existsSync(csv)) {
  const text = fs.readFileSync(csv, 'utf8')
  const rows = []; let row = [], cur = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c }
    else if (c === '"') q = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = '' }
    else if (c !== '\r') cur += c
  }
  const head = rows.shift(); const idx = Object.fromEntries(head.map((h, i) => [h, i]))
  const all = rows.filter(r => r.length === head.length).map(r => ({
    id: r[idx.id], title: r[idx.title], event_date: r[idx.date], recurring_group_id: r[idx.recurring_group_id] || null,
    is_hidden: r[idx.is_hidden] === 't', is_discontinued: r[idx.is_discontinued] === 't', main_page_status: r[idx.main_page_status], status: 'active',
  }))
  const visible = all.filter(e => !e.is_hidden && !e.is_discontinued && e.main_page_status === 'approved')
  const real = collapseSeries(visible, today)
  assert.equal(all.length, 370)
  assert.equal(real.upcoming.length, 5)
  assert.deepEqual(real.upcoming.map(e => e.recurring_group_id.slice(0, 8)).sort(), ['223622b5', '513469fe', '869e0697', 'bb895ec6', 'cd952ebc'])
  const afroNext = real.upcoming.find(e => e.recurring_group_id.startsWith('cd952ebc'))
  assert.equal(dayOf(afroNext.event_date), '2027-01-02')
  console.log('dump: %d rows, %d visible, %d upcoming cards, %d past cards', all.length, visible.length, real.upcoming.length, real.past.length)
}
console.log('feed tests OK')
