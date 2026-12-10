import assert from 'node:assert/strict'
import { importErrorCode, importErrorText, parseReturn, connectionState, cooldownLeftMs, clock, syncSummary, newCount, tabFromParam, errorNext, KNOWN_ERRORS, terseErrorText } from './socialImport.js'

assert.equal(importErrorCode({ details: 'too_soon', code: '429' }), 'too_soon')
assert.equal(importErrorCode({ error: 'account_taken' }), 'account_taken')
assert.equal(importErrorCode(new Error('Failed to fetch')), 'network')
assert.match(importErrorText('account_taken'), /another High Energy account/)
assert.equal(importErrorText('zzz', 'x'), 'x')
for (const c of ['sign_in','he_cannot_create','gate_unavailable','import_disabled','meta_not_configured','provider_unavailable','validation','not_found','too_soon','no_media','analysis_failed','already_published','already_linked','not_event_owner','not_dismissed','access_denied','csrf','bad_state','state_expired','no_pages','no_account','meta_error','no_code','db_error','account_taken']) assert.ok(KNOWN_ERRORS.includes(c), c)
assert.equal(errorNext('he_cannot_create'), 'request')

assert.deepEqual(parseReturn('?connected=2&skipped=account_taken'), { connected: 2, skipped: ['account_taken'], error: '' })
assert.deepEqual(parseReturn('?error=no_pages'), { connected: 0, skipped: [], error: 'no_pages' })
assert.deepEqual(parseReturn('?connected=abc&error=<x>'), { connected: 0, skipped: [], error: '' })

const now = Date.parse('2026-12-08T12:00:00Z')
const iso = (d) => new Date(now + d * 86400e3).toISOString()
assert.equal(connectionState({ status: 'active', data_access_expires_at: iso(60) }, now), 'active')
assert.equal(connectionState({ status: 'active', data_access_expires_at: iso(5) }, now), 'reconnect')
assert.equal(connectionState({ status: 'reauth_needed', data_access_expires_at: iso(60) }, now), 'reconnect')
assert.equal(connectionState({ status: 'error' }, now), 'error')

assert.equal(cooldownLeftMs(new Date(now - 30e3).toISOString(), now), 90e3)
assert.equal(cooldownLeftMs(new Date(now - 5 * 60e3).toISOString(), now), 0)
assert.equal(cooldownLeftMs(null, now), 0)
assert.equal(clock(90e3), '1:30'); assert.equal(clock(0), '0:00'); assert.equal(clock(1), '0:01')
assert.equal(syncSummary([{ status: 'ok', flyers: 2 }]), 'Found 2 new flyers.')
assert.equal(syncSummary([{ status: 'ok', flyers: 1, more: true }]), 'Found 1 new flyer. More posts are waiting for the next check.')
assert.equal(syncSummary([{ status: 'ok', flyers: 0 }]), 'Nothing new. We’ll keep checking.')
assert.equal(newCount([{ counts: { new: 2 } }, { counts: { new: 1 } }, {}]), 3)
assert.equal(tabFromParam('drafted'), 'drafted'); assert.equal(tabFromParam('x'), 'new')
console.log('socialImport tests ok')

// shared parser + shared copy (errorCodes.js)
import { parseErrorCode, SHARED_ERROR_COPY } from './errorCodes.js'
import { errorCode, roleErrorText } from './roles.js'
assert.equal(parseErrorCode({ details: 'too_soon', code: '429' }), 'too_soon')
assert.equal(parseErrorCode({ error: 'account_taken' }), 'account_taken')
assert.equal(parseErrorCode({ code: 'he_cannot_create' }), 'he_cannot_create')
assert.equal(errorCode({ error: 'gate_unavailable' }), 'gate_unavailable')
assert.equal(importErrorCode({ details: 'he_cannot_create' }), 'he_cannot_create')
assert.equal(roleErrorText('he_cannot_create'), SHARED_ERROR_COPY.he_cannot_create)
assert.equal(importErrorText('he_cannot_create'), SHARED_ERROR_COPY.he_cannot_create)
assert.equal(roleErrorText('gate_unavailable'), importErrorText('gate_unavailable'))
assert.equal(parseReturn('?connected=0&skipped=account_taken').connected, 0)
assert.deepEqual(parseReturn('?connected=0&skipped=account_taken').skipped, ['account_taken'])
console.log('shared error tests ok')
// no_pages may carry missing=<scopes not granted>; unknown params are ignored
assert.deepEqual(parseReturn('?error=no_pages&missing=business_management%2Cpages_read_engagement'), { connected: 0, skipped: [], error: 'no_pages' })
// terse banners: every known code has a short line (or the generic one), and the short line is one line at 360px
for (const k of KNOWN_ERRORS) assert.ok(terseErrorText(k).length <= 40, `terse text for ${k}`)
assert.equal(terseErrorText({ details: 'network' }), 'You look offline')
assert.equal(terseErrorText('zzz'), 'Something went wrong. Try again')
console.log('terse error tests ok')
