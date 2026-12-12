import assert from 'node:assert/strict'
import { classifyCreateError, missingRequired, missingSummary } from './createErrors.js'

const kind = (err, phase) => classifyCreateError(err, phase).kind
const text = (err, phase) => classifyCreateError(err, phase).text

// --- reading the flyer ---
assert.equal(kind(new Error('Function returned 500: {"error":"Grok API error 500: boom"}')), 'failed')
assert.equal(text(new Error('Function returned 500: {"error":"Grok API error 500: boom"}')), 'Unable to gather event details.')
assert.ok(!/Function returned|500|\{/.test(text(new Error('Function returned 500: {"x":1}'))), 'no raw server text')
assert.equal(text(Object.assign(new Error('x'), { status: 504 })), 'Reading the flyer took too long. Try again.', 'timed out keeps its one short line')
assert.equal(text(new TypeError('Failed to fetch')), 'You look offline. Check your connection and try again.', 'offline keeps its one short line')
assert.equal(kind(Object.assign(new Error('x'), { status: 504 })), 'timeout')
assert.equal(kind(Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' })), 'timeout')
assert.equal(kind(new TypeError('Failed to fetch')), 'offline')
assert.equal(kind(new TypeError('Load failed')), 'offline')
assert.equal(kind(Object.assign(new Error('Posting access needed'), { code: 'he_cannot_create' })), 'he_cannot_create')
assert.equal(kind({ message: 'x', details: 'gate_unavailable' }), 'gate_unavailable')
assert.equal(kind(Object.assign(new Error('Sign in to read a flyer'), { code: 'sign_in', status: 401 })), 'sign_in')
assert.equal(kind(Object.assign(new Error('aborted'), { name: 'AbortError' })), 'cancelled')
assert.equal(text(Object.assign(new Error('aborted'), { name: 'AbortError' })), '', 'cancel shows nothing')

// file problems keep their own plain message
const big = Object.assign(new Error('That file is 80 MB. The limit is 50 MB. Trim or compress it and try again.'), { code: 'size' })
assert.deepEqual(classifyCreateError(big), { kind: 'file', text: big.message })
assert.equal(kind(Object.assign(new Error('bad type'), { code: 'type' })), 'file')

// --- publishing ---
assert.equal(kind({ message: 'duplicate key value violates unique constraint "events_pkey"', code: '23505' }, 'publish'), 'publish_failed')
assert.equal(text({ message: 'duplicate key value violates unique constraint "events_pkey"' }, 'publish'), 'Couldn’t publish. Try again.')
assert.equal(kind({ message: 'new row violates row-level security policy', code: '42501' }, 'publish'), 'sign_in')
assert.equal(kind(new Error('Could not upload the flyer (500)'), 'publish'), 'upload_failed')
assert.equal(kind(new TypeError('Failed to fetch'), 'publish'), 'offline')
assert.equal(kind({ message: 'x', details: 'he_cannot_create' }, 'publish'), 'he_cannot_create')

// --- required fields before publishing ---
assert.deepEqual(missingRequired({ title: 'A', event_date: '2026-12-12', venue: 'Club' }), {})
assert.deepEqual(missingRequired({ title: '  ', event_date: '', venue: null }), { title: 'Add the title', event_date: 'Add the date', venue: 'Add the venue' })
assert.deepEqual(missingRequired({ title: 'A', event_date: '2026-12-12', venue: '' }), { venue: 'Add the venue' })
assert.equal(missingSummary({}), '')
assert.equal(missingSummary({ title: 'x' }), 'Add the title before publishing.')
assert.equal(missingSummary({ title: 'x', venue: 'y' }), 'Add the title and venue before publishing.')
assert.equal(missingSummary({ title: 'x', event_date: 'y', venue: 'z' }), 'Add the title, date and venue before publishing.')

console.log('createErrors: ok')

// Grok failure codes reach the friendly text (Create page, import, Add a flyer).
import { classifyCreateError as cls, CREATE_ERROR_TEXT as T } from './createErrors.js'
import { callAnalyseFlyer as call } from './analyseFlyerApi.js'
const rep = (status, body) => async () => ({ ok: status < 400, status, text: async () => JSON.stringify(body) })
const want = {
  grok_auth: 'Flyer reader key isn\u2019t working \u2014 the site owner needs to update the xAI key.',
  grok_quota: 'Flyer reader is out of xAI credits \u2014 top up at console.x.ai.',
  grok_rate_limit: 'Too many flyer reads right now \u2014 try again in a minute.',
  grok_unavailable: 'Flyer reader is temporarily down \u2014 try again shortly.',
}
for (const [code, text] of Object.entries(want)) {
  assert.equal(T[code], text)
  let err
  await assert.rejects(call({ body: {}, fetchImpl: rep(502, { error: 'Grok API error 401: Incorrect API key, network', code }) }), e => { err = e; return e.code === code })
  for (const phase of ['read', 'publish']) {
    assert.deepEqual(cls(err, phase), { kind: code, text }, code + ' ' + phase)
  }
}
// an old function (no code) still gives the generic line
let old
await assert.rejects(call({ body: {}, fetchImpl: rep(502, { error: 'Grok API error 401' }) }), e => { old = e; return e.code === undefined })
assert.equal(cls(old, 'read').kind, 'failed')
