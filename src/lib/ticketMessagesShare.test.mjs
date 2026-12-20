// Single ticket share sheet ("Share ticket": Messages / Mail / Copy link), shown where the browser has no share sheet.
// Messages must not be a raw sms: link: on a computer nothing handles sms:, so the navigation fails or leaves the page.
// Run: node src/lib/ticketMessagesShare.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { canOpenSms } from './shareIntents.js'

const src = readFileSync(new URL('../components/tix/SendSheets.jsx', import.meta.url), 'utf8')
const sheet = src.slice(src.indexOf('export function ShareFallbackSheet'))
assert.ok(sheet.length > 100, 'ShareFallbackSheet exists')
assert.doesNotMatch(sheet, /href=\{`sms:/, 'Messages is not a raw sms: anchor')
assert.doesNotMatch(src, /sms:\?/, 'no raw sms: href anywhere in the ticket send sheets')
assert.match(sheet, /data-testid|testid="share-messages"/)
assert.match(sheet, /if \(canOpenSms\(\)\) \{ noteOutbound\(\); window\.location\.href = smsHref\(message\); return \}/, 'phones still open Messages with the ticket message and claim link')
assert.match(sheet, /const message = ticketShareMessage\(/, 'Messages carries the ticket share wording')
assert.match(sheet, /copyText\(message\)/, 'computers copy the ticket message instead')
assert.match(sheet, /<Opt icon=\{ChatIcon\} label="Messages" onClick=\{messages\} testid="share-messages" \/>/)
// the sheet is the no-share-sheet fallback, which is mostly computers
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/124' }), false)
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', maxTouchPoints: 0 }), false)
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)' }), true)
console.log('ticketMessagesShare tests passed')

// ticket share wording (user, 2026-12-19)
import { ticketShareMessage, ticketDeal, passDeal, seatDeal, claimNameChoice } from './ticketShareText.js'
const U = 'https://highenergy.app/claim/abc?utm_source=x'
assert.equal(ticketShareMessage({ name: 'Jordan', deal: 'free', url: U }), 'Jordan, claim your free ticket\nhttps://highenergy.app/claim/abc')
assert.equal(ticketShareMessage({ name: 'Jordan', deal: 'discounted', url: U }), 'Jordan, claim your discounted ticket\nhttps://highenergy.app/claim/abc')
assert.equal(ticketShareMessage({ name: '', deal: 'free', url: U }), 'Claim your free ticket\nhttps://highenergy.app/claim/abc')
assert.equal(ticketShareMessage({ name: 'Jordan', deal: 'ticket', url: U }), 'Jordan, claim your ticket\nhttps://highenergy.app/claim/abc')
assert.equal(passDeal({ due_cents: 0, face_cents: 2000 }), 'free')
assert.equal(passDeal({ due_cents: 1200, face_cents: 2000 }), 'discounted')
assert.equal(passDeal({ due_cents: 2000, face_cents: 2000 }), 'ticket')
assert.equal(seatDeal({ status: 'comp' }), 'free')
assert.equal(seatDeal({ status: 'paid' }), 'ticket')
assert.deepEqual(claimNameChoice({ signedIn: true, displayName: 'Ada', ticketName: 'Jordan' }), { name: 'Ada', fromAccount: true })
assert.deepEqual(claimNameChoice({ signedIn: true, displayName: '', ticketName: 'Jordan' }), { name: 'Jordan', fromAccount: false })
assert.deepEqual(claimNameChoice({ signedIn: false, displayName: '', ticketName: 'Jordan' }), { name: 'Jordan', fromAccount: false })
assert.equal(ticketDeal({ dueCents: 500, faceCents: 500 }), 'ticket')
console.log('ticket share wording tests passed')
