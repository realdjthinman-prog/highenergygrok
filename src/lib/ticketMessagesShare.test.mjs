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
assert.match(sheet, /if \(canOpenSms\(\)\) \{ noteOutbound\(\); window\.location\.href = smsHref\(link\); return \}/, 'phones still open Messages with the claim link')
assert.match(sheet, /copyText\(link\)/, 'computers copy the claim link instead')
assert.match(sheet, /<Opt icon=\{ChatIcon\} label="Messages" onClick=\{messages\} testid="share-messages" \/>/)
// the sheet is the no-share-sheet fallback, which is mostly computers
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/124' }), false)
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', maxTouchPoints: 0 }), false)
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)' }), true)
console.log('ticketMessagesShare tests passed')
