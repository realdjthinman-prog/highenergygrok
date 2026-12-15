// Run with: node src/lib/shareSource.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
const { eventLink, eventLinkLabel, focusTarget, canGetEventQr, QR_OPTION_ENABLED } = await import('./shareSource.js')
const { linkLabel, fitLabel, qrCardSvg } = await import('./qrCard.js')
const { storyInfo, storyStickerLink } = await import('./storyImage.js')

assert.equal(eventLink('abc'), 'https://highenergy.app/e/abc')
assert.equal(eventLink('abc', 'qr'), 'https://highenergy.app/e/abc?src=qr')
assert.equal(eventLink('abc', 'story'), 'https://highenergy.app/e/abc?src=story')
assert.equal(eventLink('abc', 'evil'), 'https://highenergy.app/e/abc')
assert.equal(eventLinkLabel('abc'), 'highenergy.app/e/abc')

// /e/<id>?src=qr keeps src through the redirect into the swiper
assert.equal(focusTarget('abc', '?src=qr'), '/?focus=abc&src=qr')
assert.equal(focusTarget('abc', ''), '/?focus=abc')
assert.equal(focusTarget('a b', '?src=story&x=1'), '/?focus=a%20b&src=story&x=1')

// QR option is hidden for everyone for now (QR_OPTION_ENABLED = false), even for owners and admins
assert.equal(QR_OPTION_ENABLED, false)
const ev = { id: 'e1', owner_id: 'u1' }
assert.equal(canGetEventQr(ev, { userId: 'u1' }), false)
assert.equal(canGetEventQr(ev, { isAdmin: true }), false)
assert.equal(canGetEventQr({ id: 'e1' }, { userId: 'u1', owned: new Set(['e1']) }), false)
// When it is turned back on: owner or admin only (the promoter role alone no longer gets it on other people's events)
const on = { enabled: true }
assert.equal(canGetEventQr(ev, { ...on }), false)
assert.equal(canGetEventQr(ev, { ...on, userId: 'u2' }), false)
assert.equal(canGetEventQr(ev, { ...on, userId: 'u1' }), true)
assert.equal(canGetEventQr(ev, { ...on, isAdmin: true }), true)
assert.equal(canGetEventQr(ev, { ...on, userId: 'u2', roles: ['promoter'] }), false)
assert.equal(canGetEventQr({ ...ev, removed_at: 'x' }, { ...on, isAdmin: true }), false)
// after the data lockdown feed rows have no owner_id: my_event_ids() says which are mine
const locked = { id: 'e1' }
assert.equal(canGetEventQr(locked, { ...on, userId: 'u1' }), false)
assert.equal(canGetEventQr(locked, { ...on, userId: 'u1', owned: new Set(['e1']) }), true)
assert.equal(canGetEventQr(locked, { ...on, userId: null, owned: new Set(['e1']) }), false)

// Story text: the short link is printed; the sticker link is tagged
const info = storyInfo({ id: 'e1', title: 'Best of the Best', venue: 'CLUB CARIBBEAN', city: 'Detroit' })
assert.equal(info.link, 'highenergy.app/e/e1')
assert.equal(storyStickerLink({ id: 'e1' }), 'https://highenergy.app/e/e1?utm_source=instagram&utm_medium=story&utm_campaign=event')   // was ?src=story (still counted when opened)
assert.equal(storyStickerLink({ id: 'e1', slug: 'best-of-the-best' }, 'u1a2b3c4d'), 'https://highenergy.app/e/e1?utm_source=instagram&utm_medium=story&utm_campaign=best-of-the-best&ref=u1a2b3c4d')

// QR card
assert.equal(linkLabel('https://highenergy.app/e/e1?src=qr'), 'highenergy.app/e/e1')
assert.equal(linkLabel('https://www.highenergy.app/dj/mixology'), 'highenergy.app/dj/mixology')
assert.equal(fitLabel('Short', 30), 'Short')
assert.ok(fitLabel('A very long event title that goes on and on forever', 30).endsWith('…'))
const svg = qrCardSvg({ url: 'https://highenergy.app/e/e1?src=qr', title: 'Best <of> & Best' })
assert.ok(svg.startsWith('<svg'))
assert.ok(svg.includes('Best &lt;of&gt; &amp; Best'))
assert.ok(svg.includes('>highenergy.app/e/e1<'))
assert.ok(svg.includes('HIGH ENERGY')) // text fallback when no wordmark
assert.ok(qrCardSvg({ url: 'https://highenergy.app/dj/x', logoHref: 'data:image/png;base64,AA' }).includes('<image href="data:image/png;base64,AA"'))
console.log('shareSource / qrCard tests passed')
