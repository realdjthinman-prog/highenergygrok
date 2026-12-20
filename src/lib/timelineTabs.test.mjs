import assert from 'node:assert'
import { buildTabs, tabForIndex, formatTabDateRange, holidayHeadingName } from './timelineTabs.js'
import { sortChronological, initialIndex } from './eventTime.js'

const now = new Date('2026-12-03T17:00:00Z') // Thu 12:00 PM Detroit
const E = (id, date, start = '22:00', end = '02:00') => ({ id, event_date: date, start_time: start, end_time: end, event_tz: 'America/Detroit' })
const ev = sortChronological([
  E('a', '2025-03-01'), E('b', '2026-08-14'), E('c', '2026-11-10'), E('d', '2026-11-27'), E('e', '2026-12-01'), E('f', '2026-12-02'),
  E('g', '2026-12-03', '10:00', '11:00'), E('h', '2026-12-03', '21:00'), E('i', '2026-12-04'), E('j', '2026-12-05'), E('k', '2026-12-06'),
  E('l', '2026-12-10'), E('m', '2026-12-12'), E('n', '2026-12-18'), E('o', '2027-02-05'), E('p', '2027-03-05'), E('q', '2027-08-02'), E('r', '2027-09-02'),
])
const ids = (t) => t.items.map(i => ev[i].id).join('')
const tabs = buildTabs(ev, now)
const by = Object.fromEntries(tabs.map(t => [t.id, t]))

assert.deepEqual(tabs.map(t => t.section).filter((s, i, a) => a.indexOf(s) === i), ['then', 'now'], 'then tabs come before now tabs')
assert.equal(by['past-yesterday'].label, 'Yesterday'); assert.equal(ids(by['past-yesterday']), 'f')
assert.equal(ids(by['past-last-weekend']), 'd')
assert.equal(ids(by['past-earlier']), 'e')
assert.equal(ids(by.today), 'g', 'date only: an event stays "today" until midnight Detroit, even after its end time')
assert.equal(ids(by.tonight), 'h')
assert.equal(ids(by.tomorrow), 'i'); assert.equal(ids(by.saturday), 'j'); assert.equal(ids(by.sunday), 'k')
assert.equal(ids(by['next-week']), 'l'); assert.equal(ids(by['next-weekend']), 'm')
assert.equal(by['next-week'].label, 'Next Week', 'Next Week keeps its broad name even with one day')
assert.equal(by['next-weekend'].label, 'Next Weekend', 'weekend buckets keep their group name')
assert.equal(by['month-2026-12'].label, 'December', 'beyond Next Weekend: the month name, not a date')
assert.equal(ids(by['month-2026-12']), 'n')
assert.equal(by['month-2027-02'].label, 'February', 'next year within 12 months: bare month name')
assert.equal(by['month-2027-03'].label, 'March')
assert.equal(ids(by['month-2027-08']) + ids(by['month-2027-09']), 'qr', 'every later month is named (no More fold)')
assert.equal(by.more, undefined)
// "Then" ends where the swiper opens
const home = initialIndex(ev, now)
assert.equal(ev[home].id, 'g')
assert.ok(tabs.filter(t => t.section === 'then').every(t => t.items.every(i => i < home)))
assert.ok(tabs.filter(t => t.section === 'now').every(t => t.items.every(i => i >= home)))
// highlight follows the visible event
assert.equal(tabForIndex(tabs, ev.findIndex(e => e.id === 'i')), 'tomorrow')
assert.equal(tabForIndex(tabs, ev.findIndex(e => e.id === 'f')), 'past-yesterday')
// every event but none duplicated within a section; old months cap
const many = sortChronological(Array.from({ length: 12 }, (_, i) => E('x' + i, `2025-${String(i + 1).padStart(2, '0')}-10`)))
const mt = buildTabs(many, now)
assert.equal(mt.filter(t => t.id.startsWith('past-month')).length, 12, 'every past month, like the original')
assert.equal(mt.find(t => t.id === 'past-older'), undefined)
assert.equal(buildTabs(many, now, { maxPastMonths: 6 })[0].id, 'past-older')
// no tonight/today -> lone "Upcoming" tab, not used for highlighting
const quiet = sortChronological([E('p1', '2026-12-02'), E('u1', '2026-12-20')])
assert.equal(buildTabs(quiet, now).find(t => t.id === 'upcoming').count, 1)
assert.equal(formatTabDateRange(['2026-12-28', '2027-01-03']), 'Dec 28 – Jan 3')
assert.equal(formatTabDateRange(['2026-12-14', '2026-12-20']), 'Dec 14–20')
assert.equal(formatTabDateRange(['2026-12-14']), 'Dec 14')
// same-day events sort by start time
assert.deepEqual(sortChronological([E('late', '2026-12-04', '23:00'), E('early', '2026-12-04', '18:00')]).map(e => e.id), ['early', 'late'])


// ---- Equivalence with the original (grouping up to Next Weekend; later events now group by month / holiday): a literal port of dynamicTabs (events-page.tsx 1921-2223) over local Dates ----
function refTabs(allEvents, todayStr) {
  const parse = (str) => { const [y, m, d] = String(str).split('T')[0].split('-').map(Number); return new Date(y, m - 1, d) }
  const [ty, tm, td] = todayStr.split('-').map(Number)
  const detroitToday = new Date(ty, tm - 1, td); const detroitNow = detroitToday
  const detroitTomorrow = new Date(detroitToday); detroitTomorrow.setDate(detroitTomorrow.getDate() + 1)
  const pastEvents = allEvents.filter(e => parse(e.event_date) < detroitToday)
  const upcomingEvents = allEvents.filter(e => parse(e.event_date) >= detroitToday)
  const cut = (t) => { if (!t || t === 'TBD') return false; const m = /^(\d{1,2}):(\d{2})$/.exec(t); return m ? Number(m[1]) < 20 : false }
  const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  const sh = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const range = (evs) => { const ds = evs.map(e => parse(e.event_date)); const a = new Date(Math.min(...ds)), b = new Date(Math.max(...ds)); if (a.getTime() === b.getTime()) return `${sh[a.getMonth()]} ${a.getDate()}`; if (a.getMonth() === b.getMonth()) return `${sh[a.getMonth()]} ${a.getDate()}–${b.getDate()}`; return `${sh[a.getMonth()]} ${a.getDate()} – ${sh[b.getMonth()]} ${b.getDate()}` }
  const tabs = []
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  const dow = detroitNow.getDay()
  const back = (n) => { const d = new Date(detroitToday); d.setDate(d.getDate() - n); d.setHours(0, 0, 0, 0); return d }
  const yDate = back(1)
  const yest = pastEvents.filter(e => same(parse(e.event_date), yDate))
  let lf, ls
  if (dow === 0) { lf = back(2); ls = back(0) } else if (dow === 6) { lf = back(1); ls = back(0) } else { lf = back(dow + 2); ls = back(dow) }
  ls.setHours(23, 59, 59, 999)
  const lwe = pastEvents.filter(e => { const d = parse(e.event_date); return d >= lf && d <= ls && !same(d, yDate) })
  const lm = back(dow + 6); const lt = new Date(lm); lt.setDate(lm.getDate() + 3); lt.setHours(23, 59, 59, 999)
  const lw = pastEvents.filter(e => { const d = parse(e.event_date); return d >= lm && d <= lt })
  const claimed = new Set([...yest, ...lwe, ...lw].map(e => e.id))
  const cms = new Date(detroitToday.getFullYear(), detroitToday.getMonth(), 1)
  const earlier = pastEvents.filter(e => !claimed.has(e.id) && parse(e.event_date) >= cms)
  earlier.forEach(e => claimed.add(e.id))
  const older = pastEvents.filter(e => !claimed.has(e.id))
  const pm = new Map(); older.forEach(e => { const d = parse(e.event_date); const k = `${d.getFullYear()}-${d.getMonth()}`; if (!pm.has(k)) pm.set(k, []); pm.get(k).push(e) })
  ;[...pm.keys()].sort((a, b) => { const [ay, am] = a.split('-').map(Number), [by, bm] = b.split('-').map(Number); return ay !== by ? ay - by : am - bm })
    .forEach(k => { const [y, m] = k.split('-').map(Number); tabs.push({ id: `past-month-${y}-${String(m + 1).padStart(2, '0')}`, label: y === detroitNow.getFullYear() ? names[m] : `${names[m]} ${y}`, events: pm.get(k) }) })
  if (earlier.length) tabs.push({ id: 'past-earlier', label: 'Earlier', events: earlier })
  if (lw.length) tabs.push({ id: 'past-last-week', label: 'Last Week', events: lw })
  if (lwe.length) tabs.push({ id: 'past-last-weekend', label: 'Last Weekend', events: lwe })
  if (yest.length) tabs.push({ id: 'past-yesterday', label: 'Yesterday', events: yest })
  const todayE = upcomingEvents.filter(e => same(parse(e.event_date), detroitToday) && cut(e.start_time))
  if (todayE.length) tabs.push({ id: 'today', label: 'Today', events: todayE })
  const tonightE = upcomingEvents.filter(e => same(parse(e.event_date), detroitToday) && !cut(e.start_time))
  if (tonightE.length) tabs.push({ id: 'tonight', label: 'Tonight', events: tonightE })
  if (!todayE.length && !tonightE.length && upcomingEvents.length) tabs.push({ id: 'upcoming', label: 'Upcoming', events: upcomingEvents.slice(0, 1) })
  const tomE = upcomingEvents.filter(e => same(parse(e.event_date), detroitTomorrow))
  if (tomE.length) tabs.push({ id: 'tomorrow', label: 'Tomorrow', events: tomE })
  const ahead = (n) => { const d = new Date(detroitToday); d.setDate(d.getDate() + n); d.setHours(0, 0, 0, 0); return d }
  const shown = (d) => same(d, detroitToday) || same(d, detroitTomorrow)
  if (dow === 4 || dow === 5) {
    const sat = ahead(6 - dow), sun = ahead(7 - dow)
    const se = upcomingEvents.filter(e => same(parse(e.event_date), sat)); if (se.length && !shown(sat)) tabs.push({ id: 'saturday', label: 'Saturday', events: se })
    const ue = upcomingEvents.filter(e => same(parse(e.event_date), sun)); if (ue.length && !shown(sun)) tabs.push({ id: 'sunday', label: 'Sunday', events: ue })
  } else if (dow >= 1 && dow <= 3) {
    let fo = 5 - dow; if (fo <= 0) fo += 7
    const fs = ahead(fo); const se = new Date(fs); se.setDate(fs.getDate() + 2); se.setHours(23, 59, 59, 999)
    const we = upcomingEvents.filter(e => { const d = parse(e.event_date); return d >= fs && d <= se }); if (we.length) tabs.push({ id: 'weekend', label: 'This Weekend', events: we })
  }
  if (dow === 6) { const sun = ahead(1); const ue = upcomingEvents.filter(e => same(parse(e.event_date), sun)); if (ue.length && !shown(sun)) tabs.push({ id: 'sunday', label: 'Sunday', events: ue }) }
  const nmo = dow === 0 ? 1 : 8 - dow
  const nm = ahead(nmo); const nth = new Date(nm); nth.setDate(nm.getDate() + 3); nth.setHours(23, 59, 59, 999)
  const nwe = upcomingEvents.filter(e => { const d = parse(e.event_date); return d >= nm && d <= nth }); if (nwe.length) tabs.push({ id: 'next-week', label: 'Next Week', events: nwe })
  const nf = ahead(nmo + 4); const ns = new Date(nf); ns.setDate(nf.getDate() + 2); ns.setHours(23, 59, 59, 999)
  const nwk = upcomingEvents.filter(e => { const d = parse(e.event_date); return d >= nf && d <= ns }); if (nwk.length) tabs.push({ id: 'next-weekend', label: 'Next Weekend', events: nwk })
  const cl = new Set([...todayE, ...tonightE, ...tomE].map(e => e.id))
  if (dow === 4 || dow === 5) { const sat = ahead(6 - dow), sun = ahead(7 - dow); upcomingEvents.filter(e => same(parse(e.event_date), sat) || same(parse(e.event_date), sun)).forEach(e => cl.add(e.id)) }
  else if (dow >= 1 && dow <= 3) { let fo = 5 - dow; if (fo <= 0) fo += 7; const fs = ahead(fo); const se = new Date(fs); se.setDate(fs.getDate() + 2); se.setHours(23, 59, 59, 999); upcomingEvents.filter(e => { const d = parse(e.event_date); return d >= fs && d <= se }).forEach(e => cl.add(e.id)) }
  if (dow === 6) { const sun = ahead(1); upcomingEvents.filter(e => same(parse(e.event_date), sun)).forEach(e => cl.add(e.id)) }
  nwe.forEach(e => cl.add(e.id)); nwk.forEach(e => cl.add(e.id))
  const remaining = upcomingEvents.filter(e => !cl.has(e.id))
  const wan = new Date(ns); wan.setDate(wan.getDate() + 1); wan.setHours(0, 0, 0, 0)
  const four = new Date(wan); four.setDate(four.getDate() + 28)
  const near = remaining.filter(e => { const d = parse(e.event_date); return d >= wan && d < four })
  const far = remaining.filter(e => parse(e.event_date) >= four)
  const wb = new Map(); near.forEach(e => { const w = Math.floor(Math.round((parse(e.event_date) - wan) / 86400000) / 7); const k = `week-${w}`; if (!wb.has(k)) wb.set(k, []); wb.get(k).push(e) })
  ;[...wb.keys()].sort((a, b) => parseInt(a.split('-')[1]) - parseInt(b.split('-')[1])).forEach(k => tabs.push({ id: k, label: range(wb.get(k)), events: wb.get(k) }))
  const fm = new Map(); far.forEach(e => { const d = parse(e.event_date); const k = `${d.getFullYear()}-${d.getMonth()}`; if (!fm.has(k)) fm.set(k, []); fm.get(k).push(e) })
  const later = []; let mc = 0
  ;[...fm.keys()].sort((a, b) => { const [ay, am] = a.split('-').map(Number), [by, bm] = b.split('-').map(Number); return ay !== by ? ay - by : am - bm })
    .forEach(k => { const [y, m] = k.split('-').map(Number); if (mc < 2) { tabs.push({ id: `month-${y}-${String(m + 1).padStart(2, '0')}`, label: y === detroitNow.getFullYear() ? names[m] : `${names[m]} ${y}`, events: fm.get(k) }); mc++ } else later.push(...fm.get(k)) })
  if (later.length) tabs.push({ id: 'more', label: 'More', events: later })
  return tabs.map(t => [t.id, t.label, t.events.map(e => e.id).join(',')])
}
// 2026-11-30 (Mon) .. 2026-12-06 (Sun): every day of the week is "today" once. Clock is 00:30 Detroit, so nothing has ended or started yet.
let checked = 0
for (let dayN = 0; dayN < 7; dayN++) {
  const d = new Date(Date.UTC(2026, 10, 30 + dayN))
  const todayStr = d.toISOString().slice(0, 10)
  const nowAt = new Date(`${todayStr}T05:30:00Z`)
  const times = ['22:00', '10:00', null, 'TBD', '19:59', '20:00']
  const list = []
  for (let off = -420; off <= 330; off += (off % 5 === 0 ? 1 : 2)) {
    const dd = new Date(Date.UTC(2026, 10, 30 + dayN + off)).toISOString().slice(0, 10)
    const n = off % 11 === 0 ? 2 : 1
    for (let j = 0; j < n; j++) list.push({ id: `${dd}#${j}`, event_date: dd, start_time: times[(off + j + 600) % times.length] === null ? null : times[(off + j + 600) % times.length], end_time: '23:30', event_tz: 'America/Detroit' })
  }
  const sorted = sortChronological(list)
  const got = buildTabs(sorted, nowAt).map(t => [t.id, t.label, t.items.map(i => sorted[i].id).join(',')])
  // same-day events may differ in order only through our start-time sort; compare each tab's members as sets
  const norm = (rows) => rows.map(([id, label, ids]) => [id, label, ids.split(',').sort().join(',')])
  const want = refTabs(sorted, todayStr)
  const sum = (rows) => norm(rows).map(([id, , ids]) => `${id}|${ids.split(',').length}`)
  // Tabs up to and including Next Weekend keep the original buckets; everything after is regrouped by month / holiday.
  const isLater = ([id]) => /^(week-|month-|holiday-|more)/.test(id)
  // gap-month tabs fill days the original strip left without a heading (after Tomorrow, before This Weekend)
  const upTo = (rows) => { const i = rows.findIndex(isLater); return (i < 0 ? rows : rows.slice(0, i)).filter(([id]) => !id.startsWith('gap-month-')) }
  const later = (rows) => { const i = rows.findIndex(isLater); return i < 0 ? [] : rows.slice(i) }
  assert.deepEqual(sum(upTo(got)), sum(upTo(want)), `tab ids/counts differ from the original on ${todayStr}`)
  const members = (rows) => norm(rows).map(([id, , ids]) => [id, ids])
  assert.deepEqual(members(upTo(got)), members(upTo(want)), `tab members differ from the original on ${todayStr}`)
  const flat = (rows) => later(rows).flatMap(([, , ids]) => ids.split(',').filter(Boolean)).sort()
  assert.deepEqual(flat(got), flat(want), `later events lost or duplicated on ${todayStr}`)
  for (const [id, label] of later(got)) {
    assert.ok(/^(month-|holiday-)/.test(id), `later tab ${id} on ${todayStr}`)
    assert.ok(!/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat), /.test(label) && !/–/.test(label) && label !== 'More', `later label ${label}`)
  }
  const laterIds = later(got).map(([id]) => id)
  assert.equal(new Set(laterIds).size, laterIds.length, `duplicate later ids on ${todayStr}`)
  const pos = new Map(sorted.map((e, i) => [e.id, i]))
  let prevLast = -1
  for (const [, , ids] of later(got)) { const ps = ids.split(',').map(x => pos.get(x)); assert.ok(Math.min(...ps) > prevLast, `later tabs out of order on ${todayStr}`); prevLast = Math.max(...ps) }
  checked++
}
assert.equal(checked, 7)
console.log('timelineTabs ok (matches the original dynamicTabs up to Next Weekend on all 7 days of the week)')

// ---- Broad heading labels (user, 2026-12-19): holidays by name, later events by month, never single dates or week ranges ----
const labelOf = (tabs, id) => tabs.find(t => t.items.some(i => ev2[i].id === id))?.label
const idOf = (tabs, id) => tabs.find(t => t.items.some(i => ev2[i].id === id))?.id
let ev2 = []
const build = (list, at) => { ev2 = sortChronological(list); return buildTabs(ev2, at) }
const labels = (tabs) => tabs.filter(t => t.id !== 'upcoming').map(t => t.label)

assert.equal(holidayHeadingName('2026-12-25'), 'Christmas')
assert.equal(holidayHeadingName('2026-12-31'), "New Year's Eve")
assert.equal(holidayHeadingName('2027-01-01'), "New Year's Day")
assert.equal(holidayHeadingName('2026-10-31'), 'Halloween')
assert.equal(holidayHeadingName('2026-06-19'), 'Juneteenth')
assert.equal(holidayHeadingName('2026-12-30'), '')

// Saturday 19 Dec 2026 (the approved mockups' day): Tonight, then Christmas, New Year's Eve (3 events, one heading), January, March.
const dec19 = new Date('2026-12-19T22:00:00Z') // Sat 5 PM Detroit
let t = build([
  E('tonight', '2026-12-19', '21:00'),
  E('xmas', '2026-12-25', '21:00'),
  E('nye1', '2026-12-31', '21:00'), E('nye2', '2026-12-31', '22:00'), E('nye3', '2026-12-31', '23:00'),
  E('jan7', '2027-01-07'), E('jan16', '2027-01-16'),
  E('mar20', '2027-03-20'),
], dec19)
assert.deepEqual(labels(t), ['Tonight', 'Christmas', "New Year's Eve", 'January', 'March'], labels(t).join(' | '))
const nye = t.find(x => x.label === "New Year's Eve")
assert.equal(nye.count, 3, 'three Dec 31 events share one New Year\'s Eve heading')
assert.equal(t.find(x => x.label === 'January').count, 2, 'Jan 7 and Jan 16 group under January')
for (const l of labels(t)) assert.ok(!/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat), /.test(l) && !/\d/.test(l.replace(/ \d{4}$/, '')), `no single-day or range label: ${l}`)

// Near buckets keep their broad names.
const thu = new Date('2026-12-03T17:00:00Z') // Thu 12 PM Detroit
t = build([E('td', '2026-12-03', '12:00', '13:00'), E('tn', '2026-12-03', '22:00'), E('tm', '2026-12-04'), E('wk', '2026-12-05'), E('nw', '2026-12-09'), E('nwe', '2026-12-12')], thu)
assert.deepEqual(labels(t), ['Today', 'Tonight', 'Tomorrow', 'Saturday', 'Next Week', 'Next Weekend'], labels(t).join(' | '))

// Holiday inside Next Weekend / Next Week splits out; the rest of the bucket keeps its name.
const dec21 = new Date('2026-12-14T17:00:00Z') // Mon Dec 14
t = build([E('a', '2026-12-24'), E('b', '2026-12-25'), E('c', '2026-12-26'), E('d', '2026-12-27')], dec21)
assert.deepEqual(labels(t), ['Next Week', 'Christmas', 'Next Weekend'], labels(t).join(' | '))
assert.equal(t.find(x => x.label === 'Next Weekend').count, 2)
// Today / Tomorrow on a holiday keep Tonight / Tomorrow.
t = build([E('a', '2026-12-25', '22:00')], new Date('2026-12-25T17:00:00Z'))
assert.deepEqual(labels(t), ['Tonight'])
t = build([E('a', '2026-12-31', '22:00'), E('b', '2027-01-01', '22:00')], new Date('2026-12-29T17:00:00Z'))
assert.deepEqual(labels(t), ["New Year's Eve", "New Year's Day"], labels(t).join(' | '))

// A holiday in the middle of a month splits the month into two headings with distinct ids.
t = build([E('a', '2027-02-10'), E('b', '2027-02-14'), E('c', '2027-02-20')], dec19)
assert.deepEqual(labels(t), ['February', "Valentine's Day", 'February'], labels(t).join(' | '))
assert.equal(new Set(t.map(x => x.id)).size, t.length, 'tab ids are unique')

// Year only when needed: next year's months get the year; this year's do not.
t = build([E('a', '2027-12-10'), E('b', '2028-01-10')], dec19)
assert.deepEqual(labels(t), ['December 2027', 'January 2028'], labels(t).join(' | '))

// Every event lands in exactly one shown heading.
const all = t.filter(x => x.id !== 'upcoming').flatMap(x => x.items)
assert.equal(new Set(all).size, all.length)
console.log('timelineTabs broad heading labels ok')
