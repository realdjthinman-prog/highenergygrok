import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { splitDoorEvents, showDoorMenu } from './doorHome.js'

const now = new Date('2026-12-19T20:00:00-05:00')
const rows = [
  { id: 'nye', event_date: '2026-12-31', title: 'NYE Ball' },
  { id: 'afro', event_date: '2027-01-07', title: 'AFRO Plus Dancehall' },
  { id: 'today', event_date: '2026-12-19', title: 'Tonight' },
  { id: 'old', event_date: '2026-11-01', title: 'Old' },
  { id: 'recent', event_date: '2026-12-12', title: 'Recent' },
  { id: 'recent2', event_date: '2026-12-05', title: 'Recent 2' },
  { id: 'gone', event_date: '2026-12-20', removed_at: 'x' },
  { id: 'nodate' },
  { id: 'nye', event_date: '2026-12-31', title: 'dup' },
]
const { upcoming, earlier } = splitDoorEvents(rows, now)
assert.deepEqual(upcoming.map(e => e.id), ['today', 'nye', 'afro'], 'coming up, soonest first, tonight included')
assert.deepEqual(earlier.map(e => e.id), ['recent', 'recent2'], 'earlier: last 30 days, most recent first')
assert.deepEqual(splitDoorEvents(null, now), { upcoming: [], earlier: [] })

assert.equal(showDoorMenu({ user: {}, isAdmin: true }), true, 'admin')
assert.equal(showDoorMenu({ user: {}, owned: new Set(['x']) }), true, 'event owner')
assert.equal(showDoorMenu({ user: {}, owned: new Set() }), false, 'guest with no events')
assert.equal(showDoorMenu({ user: null, isAdmin: true }), false, 'signed out')
assert.equal(showDoorMenu({ user: {}, isAdmin: true, engine: false }), false, 'engine off')

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const swiper = read('../components/EventSwiper.jsx')
assert.ok(!swiper.includes('rail-door') && !swiper.includes('/door/'), 'no Door button on the event feed cards')
assert.ok(!read('../components/CardActionsStatic.jsx').includes('ScanIcon'), 'no static Door pill on neighbouring cards')
const menu = read('../components/EventsTopControls.jsx')
assert.ok(menu.includes('data-testid="menu-door"') && menu.includes('to="/door"'), 'phone menu has Door -> /door')
assert.ok(read('../components/HeaderTools.jsx').includes("id: 'door'"), 'desktop account menu has Door')
const app = read('../App.jsx')
assert.ok(/<Route path="\/door" /.test(app), '/door route')
assert.ok(app.indexOf('path="/door"') < app.indexOf('path="/door/:id"'), '/door listed before /door/:id')
assert.ok(read('../pages/MyEvents.jsx').includes('data-testid="my-event-door"'), 'My events card has Door')

const hub = read('../pages/tix/DoorHome.jsx')
assert.ok(!hub.includes('DoorStaffButton') && !hub.includes('door-home-staff'), '/door is a clean event picker, no staff button on its rows')
assert.ok(hub.includes('Pick an event to open its door: the scanner, the paid and reserved counts, and the guest list.</p>'), '/door keeps its short subtitle')
const door = read('../pages/tix/Door.jsx')
assert.ok(door.includes('variant="labelled"') && door.includes('<DoorStaffButton ctx={hostCtx}'), '/door/<id> has the labelled Staff link & code button')
assert.ok(door.includes('{!staff && <DoorStaffButton'), '/door/<id> staff button is host only, hidden for door-link staff phones')
assert.ok(!door.includes('compact />'), '/door/<id> no longer has the icon-only key button')
assert.ok(door.indexOf('data-testid="door-counts"') < door.indexOf('variant="labelled"') && door.indexOf('variant="labelled"') < door.indexOf('data-testid="door-camera"'), 'labelled button sits below the counts, above the scanner')
assert.equal((door.match(/<DoorStaffButton/g) || []).length, 1, 'one staff button on /door/<id>')
const staffSheet = read('../components/tix/DoorStaffSheet.jsx')
assert.ok(staffSheet.includes("variant === 'labelled'") && staffSheet.includes('Staff link &amp; code'), 'labelled variant says Staff link & code')
assert.ok(staffSheet.includes('<DoorStaffSheet ctx={ctx}'), 'labelled button opens the Door staff sheet')
assert.ok(staffSheet.includes('if (!st || st.pending || st.error) return null'), 'hidden when the account cannot manage that door or the feature is off')
assert.ok(!staffSheet.includes('door-home-staff'), 'hub variant removed')
console.log('doorHome tests passed')
