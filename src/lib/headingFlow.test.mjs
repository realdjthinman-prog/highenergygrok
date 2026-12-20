import assert from 'node:assert'
import { buildTabs } from './timelineTabs.js'
import { sortChronological } from './eventTime.js'
import { slideHeadings, positionFromProgress, dotWindow, headingTransition, DOT_CAP } from './headingFlow.js'

const E = (id, date, start = '22:00', end = '02:00') => ({ id, event_date: date, start_time: start, end_time: end, event_tz: 'America/Detroit' })
const dec19 = new Date('2026-12-19T22:00:00Z') // Sat 5 PM Detroit
const ev = sortChronological([
  E('tonight', '2026-12-19', '21:00'),
  E('xmas', '2026-12-25', '21:00'),
  E('nye1', '2026-12-31', '21:00'), E('nye2', '2026-12-31', '22:00'), E('nye3', '2026-12-31', '23:00'),
  E('jan7', '2027-01-07'), E('jan16', '2027-01-16'),
  E('mar20', '2027-03-20'),
])
const tabs = buildTabs(ev, dec19)
const slides = slideHeadings(tabs, ev.length)
assert.deepEqual(slides.map(s => s.label), ['Tonight', 'Christmas', "New Year's Eve", "New Year's Eve", "New Year's Eve", 'January', 'January', 'March'])
assert.deepEqual(slides.map(s => s.count), [1, 1, 3, 3, 3, 2, 2, 1])
assert.deepEqual(slides.slice(2, 5).map(s => s.pos), [0, 1, 2], 'position inside the New Year\'s Eve group')

// Same group: heading steady, dot glides between positions.
let tr = headingTransition(slides[2], slides[3], 0.3)
assert.equal(tr.same, true)
assert.ok(Math.abs(tr.dot - 0.3) < 1e-9)
// Different groups: outgoing glides left and fades, incoming comes from the right.
tr = headingTransition(slides[4], slides[5], 0.5)
assert.equal(tr.same, false)
assert.deepEqual(tr.out, { shift: -0.5, opacity: 0.5 })
assert.deepEqual(tr.inn, { shift: 0.5, opacity: 0.5 })
tr = headingTransition(slides[4], slides[5], 0)
assert.deepEqual(tr.out, { shift: -0, opacity: 1 })
assert.deepEqual(tr.inn, { shift: 1, opacity: 0 })
// Swiping back is the same formula with f decreasing (mirrored motion).
tr = headingTransition(slides[4], slides[5], 0.25)
assert.ok(tr.out.shift === -0.25 && tr.inn.shift === 0.75)

// Featured pins map to the featured heading.
const pinTabs = [{ id: 'featured', label: 'Featured', first: 0, items: [0, 1], count: 2 }, { id: 'tonight', label: 'Tonight', first: 2, items: [2], count: 1 }]
assert.deepEqual(slideHeadings(pinTabs, 3).map(s => s.featured), [true, true, false])
// The lone Upcoming placeholder is not a heading.
assert.equal(slideHeadings([{ id: 'upcoming', label: 'Upcoming', items: [0] }], 1)[0].id, '')

// Progress -> fractional card position.
const snaps = [0, 0.25, 0.5, 0.75, 1]
assert.equal(positionFromProgress(0, snaps), 0)
assert.equal(positionFromProgress(0.5, snaps), 2)
assert.equal(positionFromProgress(0.6, snaps), 2.4)
assert.equal(positionFromProgress(1, snaps), 4)
assert.equal(positionFromProgress(-0.1, snaps), 0, 'overscroll clamps')
assert.equal(positionFromProgress(1.1, snaps), 4)
assert.equal(positionFromProgress(0.3, snaps, [0, 1, 2, 3, 4]), 1.2)
assert.equal(positionFromProgress(0.5, []), 0)

// Dot window.
assert.deepEqual(dotWindow(1, 0).dots, [], 'single-event heading: no dots')
assert.equal(dotWindow(3, 1).dots.length, 3)
assert.equal(dotWindow(3, 1).dots[1].active, true)
const big = dotWindow(12, 6)
assert.equal(big.dots.length, DOT_CAP)
assert.equal(big.dots.find(d => d.active).index, 6)
assert.ok(big.dots[0].edge && big.dots[big.dots.length - 1].edge, 'edges shrink when the group continues')
const start = dotWindow(12, 0)
assert.equal(start.start, 0)
assert.ok(!start.dots[0].edge && start.dots[start.dots.length - 1].edge)
const end = dotWindow(12, 11)
assert.equal(end.end, 12)
assert.ok(end.dots[end.dots.length - 1].active)
console.log('headingFlow tests ok')
