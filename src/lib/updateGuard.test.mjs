import assert from 'node:assert/strict'
import {
  shouldApply, showToast, isBusy, routeHolds, createFieldTracker, createHoldStore, fieldIgnored, fieldDirty,
  lastAutoReload, markAutoReload, LAUNCH_WINDOW_MS, RELOAD_GUARD_MS, LONG_HOLD_MS,
  noteOutbound, outboundStart, outboundRecent, OUTBOUND_HOLD_MS,
} from './updateGuard.js'

const now = 10_000_000
// nothing waiting
assert.equal(shouldApply({ needRefresh: false, reason: 'launch', busy: false, now }), 'no')
// waiting at launch, idle: apply quietly
assert.equal(shouldApply({ needRefresh: true, reason: 'launch', sinceLoadMs: 1500, busy: false, now }), 'apply')
// found mid-browse (periodic check): wait for a route change / tab switch instead of reloading under them
assert.equal(shouldApply({ needRefresh: true, reason: 'launch', sinceLoadMs: LAUNCH_WINDOW_MS + 1, busy: false, now }), 'wait')
for (const reason of ['route', 'visible', 'released']) assert.equal(shouldApply({ needRefresh: true, reason, sinceLoadMs: 9e9, busy: false, now }), 'apply')
// a form in progress holds it, whatever the moment
for (const reason of ['launch', 'route', 'visible', 'released']) assert.equal(shouldApply({ needRefresh: true, reason, busy: true, now }), 'hold')
// loop guard: one automatic reload a minute
assert.equal(shouldApply({ needRefresh: true, reason: 'launch', busy: false, lastAutoReloadAt: now - 5000, now }), 'guarded')
assert.equal(shouldApply({ needRefresh: true, reason: 'launch', busy: false, lastAutoReloadAt: now - RELOAD_GUARD_MS - 1, now }), 'apply')

// toast: never in normal use
assert.equal(showToast({ needRefresh: true, now }), false)
assert.equal(showToast({ needRefresh: true, heldSince: now - 60_000, now }), false)
assert.equal(showToast({ needRefresh: true, heldSince: now - LONG_HOLD_MS, now }), true)
assert.equal(showToast({ needRefresh: true, heldSince: now - LONG_HOLD_MS, dismissed: true, now }), false)
assert.equal(showToast({ needRefresh: true, guarded: true, now }), true)
assert.equal(showToast({ needRefresh: false, guarded: true, now }), false)

// busy
assert.equal(isBusy({}), false)
assert.equal(isBusy({ pathname: '/' }), false)
assert.equal(isBusy({ pathname: '/create' }), false) // Create holds through useUpdateHold once something is picked / typed
assert.equal(isBusy({ holds: 1, pathname: '/' }), true)
assert.equal(isBusy({ dirtyFields: 2 }), true)
assert.equal(routeHolds('/door/abc'), true)
assert.equal(routeHolds('/pay/x'), true)
assert.equal(routeHolds('/reserve/1'), true)
assert.equal(routeHolds('/claim/t'), true)
assert.equal(routeHolds('/calendar'), false)
assert.equal(routeHolds('/doors'), false)

// fields
const el = (o) => ({ tagName: 'INPUT', type: 'text', value: '', isConnected: true, closest: () => null, ...o })
assert.equal(fieldIgnored(el({ type: 'search' })), true)
assert.equal(fieldIgnored(el({ closest: (s) => (s.includes('role="search"') ? {} : null) })), true)
assert.equal(fieldIgnored(el({})), false)
assert.equal(fieldIgnored({ tagName: 'DIV' }), true)
assert.equal(fieldIgnored(el({ tagName: 'TEXTAREA', type: undefined })), false)
assert.equal(fieldDirty(el({ value: '  ' })), false)
assert.equal(fieldDirty(el({ value: 'Ugly Sweater' })), true)
assert.equal(fieldDirty(el({ value: 'x', isConnected: false })), false)
assert.equal(fieldDirty(el({ type: 'file', files: [] })), false)
assert.equal(fieldDirty(el({ type: 'file', files: [{}] })), true)

const tr = createFieldTracker()
const title = el({ value: 'Afro Night' })
const search = el({ type: 'search', value: 'dancehall' })
tr.touch(title); tr.touch(search)
assert.equal(tr.count(), 1)
title.value = ''
assert.equal(tr.count(), 0)
title.value = 'Afro Night'
title.isConnected = false // saved / closed / navigated away
assert.equal(tr.count(), 0)
assert.equal(tr.size(), 0)

// holds
const hs = createHoldStore()
const seen = []
hs.subscribe((n) => seen.push(n))
const r1 = hs.add(), r2 = hs.add()
assert.equal(hs.count(), 2)
r1(); r2(); r2()
assert.equal(hs.count(), 0)
assert.deepEqual(seen, [1, 0, 0])

// loop-guard storage
const store = new Map()
const ss = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
assert.equal(lastAutoReload(ss), 0)
markAutoReload(ss, 1234)
assert.equal(lastAutoReload(ss), 1234)
assert.equal(lastAutoReload(undefined), 0)
assert.equal(lastAutoReload({ getItem: () => { throw new Error('blocked') } }), 0)
// never while hidden (a share sheet or another app may be over the page)
assert.equal(shouldApply({ needRefresh: true, reason: 'hidden', busy: false, now }), 'wait')
// a share sheet / WhatsApp / another app just opened: busy while open and for 30 s after
assert.equal(outboundRecent(), false)
const done = outboundStart()
assert.equal(outboundRecent(Date.now() + 10 * 60_000), true) // still open, however long
done()
assert.equal(outboundRecent(), true)
assert.equal(outboundRecent(Date.now() + OUTBOUND_HOLD_MS + 1), false)
noteOutbound(now)
assert.equal(outboundRecent(now + 5000), true)
assert.equal(isBusy({ outbound: true }), true)
console.log('updateGuard ok')
