import assert from 'node:assert/strict'
import { splitMemorial, sortParts, partIsCurrent, currentMemorials, memorialPhoto, memorialImg, memorialPath, flyerFileKey, sameFlyer, partFlyer, uniquePartFlyers } from './memorial.js'

const G = 'g1'
const nine = { id: 'nine', title: 'Celebrating the Life of Monica', event_date: '2026-12-05T00:00:00+00:00', start_time: '19:00', starts_at: '2026-12-06T00:00:00+00:00', ends_at: null, memorial_group_id: G, flyer_url: 'https://pub-x.r2.dev/u/a.jpeg' }
const legacy = { id: 'legacy', event_date: '2026-12-06T00:00:00+00:00', start_time: '16:00', starts_at: '2026-12-06T21:00:00+00:00', memorial_group_id: G }
const viewing = { id: 'viewing', event_date: '2026-12-06', start_time: '16:00', end_time: '19:00', starts_at: '2026-12-06T21:00:00+00:00', ends_at: '2026-12-07T00:00:00+00:00', memorial_group_id: G }
const service = { id: 'service', event_date: '2026-12-07', start_time: '10:00', starts_at: '2026-12-07T15:00:00+00:00', memorial_group_id: G }
const repass = { id: 'repass', event_date: '2026-12-07T00:00:00+00:00', start_time: '14:00', starts_at: '2026-12-07T19:00:00+00:00', memorial_group_id: G }
const party = { id: 'party', event_date: '2026-12-12T00:00:00+00:00' }

// memorial events leave the feed; events without the column (before the migration) stay
const { feed, memorial } = splitMemorial([party, repass, nine, viewing, service, legacy])
assert.deepEqual(feed.map(e => e.id), ['party'])
assert.equal(memorial.get(G).length, 5)
assert.deepEqual(splitMemorial([{ id: 'a' }]).feed.map(e => e.id), ['a'])

// date / time order across days; a missing start time sorts after timed parts that day
const order = sortParts([repass, service, viewing, nine, legacy]).map(e => e.id)
assert.equal(order[0], 'nine')
assert.deepEqual(order.slice(-2), ['service', 'repass'])
assert.ok(order.indexOf('viewing') < order.indexOf('service'))
assert.deepEqual(sortParts([{ id: 'late', event_date: '2026-12-07' }, { id: 'early', event_date: '2026-12-07', start_time: '10:00' }]).map(e => e.id), ['early', 'late'])

// current = before the printed end, or through the end of its Detroit day when no end is printed
assert.equal(partIsCurrent(viewing, new Date('2026-12-06T23:59:00Z')), true)   // 6:59 PM Dec 6
assert.equal(partIsCurrent(viewing, new Date('2026-12-07T00:01:00Z')), false)  // 7:01 PM Dec 6
assert.equal(partIsCurrent(repass, new Date('2026-12-08T04:30:00Z')), true)    // 11:30 PM Dec 7 Detroit
assert.equal(partIsCurrent(repass, new Date('2026-12-08T05:30:00Z')), false)   // 12:30 AM Dec 8 Detroit

// the banner shows while any part is ahead / under way, and hides by itself after the last one
const groups = [{ id: G, name: 'Celebrating the life of Monica Brownin · Yvette', life_dates: 'April 9, 1969 - November 24, 2026', is_active: true }]
assert.equal(currentMemorials(groups, memorial, new Date('2026-12-05T23:00:00Z')).length, 1) // Sat 6 PM
assert.deepEqual(currentMemorials(groups, memorial, new Date('2026-12-05T23:00:00Z'))[0].parts.map(p => p.id)[0], 'nine')
assert.equal(currentMemorials(groups, memorial, new Date('2026-12-08T04:00:00Z')).length, 1)  // Mon 11 PM
assert.equal(currentMemorials(groups, memorial, new Date('2026-12-08T06:00:00Z')).length, 0)  // Tue 1 AM
assert.equal(currentMemorials([{ ...groups[0], is_active: false }], memorial, new Date('2026-12-05T23:00:00Z')).length, 0)
assert.equal(currentMemorials(groups, new Map(), new Date('2026-12-05T23:00:00Z')).length, 0) // no parts, no banner

// photo: the group's own, else the first part's flyer; site files are used as they are
assert.equal(memorialPhoto({ photo_url: '/memorial/monica-program.jpg' }, [nine]), '/memorial/monica-program.jpg')
assert.equal(memorialPhoto({}, [viewing, nine]), nine.flyer_url)
assert.equal(memorialImg('/memorial/monica-program.jpg'), '/memorial/monica-program.jpg')
assert.ok(memorialImg(nine.flyer_url).length > 0)
assert.equal(memorialImg(''), '')
assert.equal(memorialPath('g 1'), '/memorial/g%201')


// flyer identity is the file path, ignoring host / query; a section that reuses the program photo has no thumb
assert.equal(flyerFileKey('/memorial/monica-program.jpg'), '/memorial/monica-program.jpg')
assert.equal(flyerFileKey('https://highenergygrok.vercel.app/memorial/monica-program.jpg?w=320'), '/memorial/monica-program.jpg')
assert.equal(sameFlyer('/memorial/monica-program.jpg', 'https://example.com/memorial/monica-program.jpg'), true)
assert.equal(sameFlyer('/memorial/monica-program.jpg', 'https://pub-x.r2.dev/u/a.jpeg'), false)
const group = { photo_url: '/memorial/monica-program.jpg' }
const viewingPhoto = { id: 'viewing', flyer_url: '/memorial/monica-program.jpg' }
const servicesPhoto = { id: 'service', flyer_url: 'https://highenergygrok.vercel.app/memorial/monica-program.jpg' }
const noFlyer = { id: 'legacy', title: 'Legacy' }
assert.equal(partFlyer(nine, group, [nine, viewingPhoto, noFlyer]), nine.flyer_url)
assert.equal(partFlyer(viewingPhoto, group, [nine, viewingPhoto, noFlyer]), viewingPhoto.flyer_url)
assert.equal(partFlyer(servicesPhoto, group, [nine, viewingPhoto, servicesPhoto]), servicesPhoto.flyer_url)
assert.equal(partFlyer(noFlyer, group, [nine, noFlyer]), '')
assert.deepEqual(uniquePartFlyers([nine, viewingPhoto, noFlyer, { id: 'dup', flyer_url: nine.flyer_url }], group).map(p => p.id), ['nine', 'viewing'])
// no group photo: the first part's flyer is the header image, so it is not also a thumb
assert.deepEqual(uniquePartFlyers([nine, { id: 'other', flyer_url: 'https://pub-x.r2.dev/u/b.jpeg' }], {}).map(p => p.id), ['nine', 'other'])
assert.deepEqual(uniquePartFlyers([nine, viewingPhoto], {}).map(p => p.id), ['nine', 'viewing'])  // first flyer is the header; the program is a different file

console.log('memorial tests passed')
