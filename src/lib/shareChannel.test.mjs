// Share links can carry the button that made them (?src=wa | copy | share); canonical and the bare link are unchanged.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildEventShare, eventShareUrl } from './eventShare.js'
import { eventLink, buildWhatsAppShare } from './whatsappShare.js'
import { eventLink as sourceLink, focusTarget, SHARE_SOURCES } from './shareSource.js'

const ev = { id: 'abc-123', title: 'Best Night', event_date: '2026-12-12', start_time: '21:00', venue: 'Club X', city: 'Detroit' }
const now = new Date('2026-12-03T17:00:00Z')
const O = 'https://highenergy.app'

assert.deepEqual(SHARE_SOURCES, ['story', 'qr', 'wa', 'copy', 'share'])
// the default stays the bare link everywhere (the admin multi-event share, old callers)
assert.equal(eventShareUrl(ev, O), O + '/e/abc-123')
assert.equal(buildEventShare(ev, now, O).url, O + '/e/abc-123')
assert.equal(eventLink(ev), O + '/e/abc-123')
assert.ok(!buildWhatsAppShare([ev], { now }).text.includes('src='))
// tagged
assert.equal(buildEventShare(ev, now, O, 'share').url, O + '/e/abc-123?src=share')
assert.ok(buildEventShare(ev, now, O, 'copy').copyText.endsWith('/e/abc-123?src=copy'))
assert.equal(buildEventShare(ev, now, O, 'bogus').url, O + '/e/abc-123', 'unknown tags are ignored')
assert.equal(eventLink(ev, O, 'wa'), O + '/e/abc-123?src=wa')
assert.equal(buildWhatsAppShare([ev], { now, src: 'wa' }).text, O + '/best-night', 'single-event WhatsApp omits tracking tags')
assert.equal(sourceLink('abc-123', 'wa'), O + '/e/abc-123?src=wa')
// the tag rides through the redirect into the swiper, and the id stays first
assert.equal(focusTarget('abc-123', '?src=wa'), '/?focus=abc-123&src=wa')
// the SEO canonical is built from the path only (middleware.js), never from the query string
const mw = fs.readFileSync(new URL('../../middleware.js', import.meta.url), 'utf8')
assert.ok(/canonicalUrl\(`\/e\/\$\{encodeURIComponent\(id\)\}`\)/.test(mw), 'event canonical is /e/<id> with no query')
console.log('shareChannel tests passed')
