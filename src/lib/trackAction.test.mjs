import assert from 'node:assert/strict'
import { trackAction, isBotClient, sessionId, isMissingRpc, _resetTracking, TRACK_ACTIONS, SESSION_KEY } from './trackAction.js'

const EV = '3f2c9d52-0b1a-4c3e-8d11-5a6b7c8d9e0f'
const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m } }
const human = { webdriver: false, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1' }
const mk = (res = { data: null, error: null }) => { const calls = []; return { calls, client: { rpc: (fn, args) => { calls.push([fn, args]); return Promise.resolve(res) } } } }
const settle = () => new Promise(r => setTimeout(r, 5))
const base = (o = {}) => ({ hostname: 'highenergy.app', nav: human, storage: store(), ...o })

// bots
assert.equal(isBotClient(human), false)
assert.equal(isBotClient({ webdriver: true, userAgent: 'Mozilla/5.0' }), true)
assert.equal(isBotClient({ webdriver: false, userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1)' }), true)
assert.equal(isBotClient({ webdriver: false, userAgent: 'HeadlessChrome/120' }), true)
assert.equal(isBotClient(null), true)

// session id: random, url-safe, stable once stored
const st = store()
const a = sessionId(st); const b = sessionId(st)
assert.match(a, /^[A-Za-z0-9_-]{8,64}$/); assert.equal(a, b); assert.equal(st.m.get(SESSION_KEY), a)
_resetTracking()
assert.notEqual(sessionId(store()), a, 'a new device gets a new id')
// storage that throws (private mode) still gives an id and does not throw
_resetTracking()
assert.match(sessionId({ getItem() { throw new Error('x') }, setItem() { throw new Error('x') } }), /^[A-Za-z0-9_-]{8,64}$/)

// sends the RPC with the right arguments
_resetTracking()
let m = mk()
assert.equal(trackAction('share', { eventId: EV, channel: 'WA', ref: 'event card!' }, base({ client: m.client })), true)
await settle()
assert.equal(m.calls.length, 1)
assert.equal(m.calls[0][0], 'track_action')
assert.deepEqual({ ...m.calls[0][1], p_session: 'x' }, { p_action: 'share', p_event_id: EV, p_channel: 'wa', p_ref: 'eventcard', p_session: 'x' })

_resetTracking()
// duplicate inside 3 s is sent once; later is sent again; another channel is separate
assert.equal(trackAction('share', { eventId: EV, channel: 'wa' }, base({ client: m.client, now: () => 1000 })), true)
assert.equal(trackAction('share', { eventId: EV, channel: 'wa' }, base({ client: m.client, now: () => 2000 })), false)
assert.equal(trackAction('share', { eventId: EV, channel: 'copy' }, base({ client: m.client, now: () => 2000 })), true)
assert.equal(trackAction('share', { eventId: EV, channel: 'wa' }, base({ client: m.client, now: () => 5000 })), true)

// refused: unknown action, bots, not the live site
_resetTracking(); m = mk()
assert.equal(trackAction('purchase', { eventId: EV }, base({ client: m.client })), false)
assert.equal(trackAction('share', { eventId: EV }, base({ client: m.client, nav: { webdriver: true, userAgent: 'x' } })), false)
assert.equal(trackAction('share', { eventId: EV }, base({ client: m.client, hostname: 'localhost' })), false)
assert.equal(trackAction('share', { eventId: EV }, base({ client: m.client, hostname: 'highenergygrok-git-x.vercel.app' })), false)
// a bad event id is dropped to null, not sent
assert.equal(trackAction('ticket_tap', { eventId: 'not-a-uuid; drop table' }, base({ client: m.client })), true)
await settle()
assert.equal(m.calls[0][1].p_event_id, null)
assert.ok(TRACK_ACTIONS.includes('calendar_save') && TRACK_ACTIONS.includes('landing_view') && TRACK_ACTIONS.includes('picker_view') && TRACK_ACTIONS.length === 7)

// failure never throws and a missing RPC switches tracking off for the session
_resetTracking()
const boom = { rpc: () => { throw new Error('network') } }
assert.equal(trackAction('share', { eventId: EV, channel: 'a' }, base({ client: boom })), true)
const rej = { rpc: () => Promise.reject(new Error('offline')) }
assert.equal(trackAction('share', { eventId: EV, channel: 'b' }, base({ client: rej })), true)
await settle()
m = mk({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.track_action' } })
assert.equal(trackAction('share', { eventId: EV, channel: 'c' }, base({ client: m.client })), true)
await settle()
assert.equal(trackAction('share', { eventId: EV, channel: 'd' }, base({ client: m.client })), false, 'stops after the RPC proved missing')
assert.equal(m.calls.length, 1)
assert.equal(isMissingRpc({ code: '42883' }), true); assert.equal(isMissingRpc({ code: '500', message: 'boom' }), false); assert.equal(isMissingRpc(null), false)
console.log('trackAction tests passed')
