// Facebook / X / SMS share links. Run: node src/lib/shareIntents.test.mjs
import assert from 'node:assert/strict'
import { facebookShareUrl, xIntentUrl, smsHref, shareLine, canOpenSms, X_TEXT_MAX } from './shareIntents.js'

const url = 'https://highenergy.app/e/abc?utm_source=x&utm_medium=social&utm_campaign=c&ref=u1'
assert.equal(facebookShareUrl(url), 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(url))
const x = new URL(xIntentUrl({ text: 'Afro Night · Sat, Dec 12', url }))
assert.equal(x.origin + x.pathname, 'https://x.com/intent/post')
assert.equal(x.searchParams.get('text'), 'Afro Night · Sat, Dec 12'); assert.equal(x.searchParams.get('url'), url, 'the tags survive the round trip')
assert.ok(Array.from(new URL(xIntentUrl({ text: 'long '.repeat(100), url })).searchParams.get('text')).length <= X_TEXT_MAX, 'text is cut to fit')
assert.ok(new URL(xIntentUrl({ text: 'long '.repeat(100), url })).searchParams.get('text').endsWith('…'))
assert.equal(xIntentUrl({ text: 'a\n b ', url: 'u' }).includes('text=a%20b&'), true, 'one line')
const body = 'Afro Night\n' + url
assert.equal(smsHref(body), 'sms:?&body=' + encodeURIComponent(body))
assert.equal(decodeURIComponent(smsHref(body).split('body=')[1]), body)
assert.equal(shareLine({ title: 'Best of the Best', event_date: '2026-12-12', start_time: '21:00', venue: 'Club Caribbean', city: 'Detroit' }, new Date('2026-12-03T17:00:00Z')), 'Best of the Best · Sat, Dec 12 at 9 PM · Club Caribbean, Detroit')
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)' }), true)
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/124 Mobile' }), true)
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', maxTouchPoints: 5 }), true, 'iPad in desktop mode')
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/124', maxTouchPoints: 0 }), false)
assert.equal(canOpenSms({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/124' }), false)
assert.equal(canOpenSms(null), false)
console.log('shareIntents tests passed')
