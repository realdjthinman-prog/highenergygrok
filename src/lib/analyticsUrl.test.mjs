import assert from 'node:assert/strict'
import fs from 'node:fs'
import { scrubAnalyticsUrl, analyticsBeforeSend } from './analyticsUrl.js'

const S = scrubAnalyticsUrl
assert.equal(S('https://highenergy.app/'), 'https://highenergy.app/')
assert.equal(S('https://highenergy.app/e/abc-123'), 'https://highenergy.app/e/abc-123', 'public event links are kept')
assert.equal(S('https://highenergy.app/ticket/SECRETTOKEN?paid=1'), 'https://highenergy.app/ticket/:token')
assert.equal(S('https://highenergy.app/claim/SECRET'), 'https://highenergy.app/claim/:token')
assert.equal(S('https://highenergy.app/t/viewid123?paid=1#x'), 'https://highenergy.app/t/:id')
assert.equal(S('https://highenergy.app/pay/some-slug'), 'https://highenergy.app/pay/:slug')
assert.equal(S('https://highenergy.app/reserve/abc'), 'https://highenergy.app/reserve/:id')
assert.equal(S('https://highenergy.app/admin/share'), null)
assert.equal(S('https://highenergy.app/door/link/xyz'), null)
assert.equal(S('https://highenergy.app/reset-password#access_token=zzz'), null)
assert.equal(S('https://highenergy.app/?focus=abc&app=1&utm_source=ig&s=wa'), 'https://highenergy.app/?utm_source=ig&s=wa')
assert.equal(S('https://highenergy.app/me/calendar#access_token=zzz'), 'https://highenergy.app/me/calendar', 'hash dropped')
assert.equal(S('not a url'), 'not a url', 'never throws')
assert.equal(analyticsBeforeSend({ type: 'pageview', url: 'https://highenergy.app/admin/ideas' }), null)
assert.deepEqual(analyticsBeforeSend({ type: 'pageview', url: 'https://highenergy.app/t/abc' }), { type: 'pageview', url: 'https://highenergy.app/t/:id' })

// Wiring: the component is mounted, and nothing under /_vercel/ is hijacked (middleware, SPA rewrite, service worker).
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const main = read('../main.jsx')
assert.match(main, /from '@vercel\/analytics\/react'/)
assert.match(main, /<Analytics beforeSend=\{analyticsBeforeSend\}/)
const vj = JSON.parse(read('../../vercel.json'))
const spa = vj.rewrites.find(r => r.destination === '/index.html')
assert.ok(new RegExp('^' + spa.source + '$').test('/me/calendar'), 'app routes still fall back to the app')
assert.ok(!new RegExp('^' + spa.source + '$').test('/_vercel/insights/view'), 'the SPA rewrite must not swallow /_vercel/insights/*')
assert.match(read('../../vite.config.js'), /navigateFallbackDenylist: \[[^\]]*\\\/_vercel\\\//, 'service worker leaves /_vercel/ to the network')
assert.match(read('../../middleware.js'), /matcher: \[[^\]]*_vercel/, 'middleware skips /_vercel')
console.log('analyticsUrl tests passed')
