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
assert.ok(hub.includes("import { DoorStaffButton } from '../../components/tix/DoorStaffSheet'"), '/door reuses the Door staff sheet component')
assert.ok(hub.includes('<DoorStaffButton ctx={{ eventId: ev.id }} title={title} variant="hub" />'), '/door row has Staff link & code for its event')
const staffSheet = read('../components/tix/DoorStaffSheet.jsx')
assert.ok(staffSheet.includes('data-testid="door-home-staff"') && staffSheet.includes('Staff link &amp; code'), 'hub variant is labelled Staff link & code')
assert.ok(staffSheet.includes("variant === 'hub'") && staffSheet.includes('<DoorStaffSheet ctx={ctx}'), 'hub button opens the same DoorStaffSheet')
assert.ok(staffSheet.includes('if (!st || st.pending || st.error) return null'), 'hidden when the account cannot manage that door or the feature is off')
assert.ok(read('../pages/tix/Door.jsx').includes("<DoorStaffButton ctx={hostCtx} title={head?.title || ''} compact />"), '/door/<id> keeps its key button')
console.log('doorHome tests passed')
