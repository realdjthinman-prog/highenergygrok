// Run with: node src/lib/flyerRatio.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
const { webpSize, clampRatio, knownFlyerSize, DEFAULT_RATIO } = await import('./flyerRatio.js')

// Best of the Best's real blur_data_url (1200x1500 flyer): a 20x25 lossy WebP
const best = 'data:image/webp;base64,UklGRioBAABXRUJQVlA4IB4BAACQBgCdASoUABkAPu1srFEppaQiqAqpMB2JbACxHt6/d4Fh/ngBi7hvJwl5tdBPA1vX1gavtFJuler+t2WAAP673qXkAmOtVAQnF5+oY0MOyXoYHQ8hDReiLI0P+Uvjv8aM9e3AMcY4xb1tX/NjV8oz9JLuHd5V1E4wb1q4GqtMFNTtxfqQTcGz14jFGXCsc+Pyg9XcduMH20qwqeKFVC2CZ32R82n5zlAvlORlf/JAn2Jq2Y6AiecQBNZ9oKeX/Ge0k+FemXLM6R4nRCbyq/TuxAL92eZvLmmjwq13qqgjBwOP0WSvjsa5y3hYq01XLcY9y72xJ44jlmW/nOQ24BuuHgYTJL8EbxwfI669xV2j/8r42oc369UlynDTAAAA'
assert.deepEqual(webpSize(best), { w: 20, h: 25 })
assert.equal(knownFlyerSize({ blur_data_url: best }).ratio, 0.8)
// a lossless header (VP8L): 2x3 -> signature 0x2f then (w-1)|(h-1)<<14
const vp8l = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8L'), Buffer.alloc(4), Buffer.from([0x2f, 1, 0x80, 0, 0]), Buffer.alloc(8)])
assert.deepEqual(webpSize('data:image/webp;base64,' + vp8l.toString('base64')), { w: 2, h: 3 })
assert.equal(webpSize('data:image/png;base64,AAAA'), null)
assert.equal(webpSize(null), null)
assert.equal(webpSize('data:image/webp;base64,UklGRg=='), null)
// stored size on the event row (no blur preview): exact ratio before the image loads; wins over the 4:5 default,
// loses to nothing but a ratio remembered from a real load; a half-filled pair is ignored
assert.equal(knownFlyerSize({ flyer_width: 1200, flyer_height: 1800 }).ratio, 1200 / 1800)
assert.equal(knownFlyerSize({ flyer_width: '1325', flyer_height: '2048' }).ratio, 1325 / 2048)
assert.equal(knownFlyerSize({ flyer_width: 1200, flyer_height: null }).ratio, DEFAULT_RATIO)
assert.equal(knownFlyerSize({ flyer_width: 0, flyer_height: 0, blur_data_url: best }).ratio, 0.8)
assert.equal(knownFlyerSize({ flyer_width: 100, flyer_height: 1 }).ratio, 2.2) // clamped like every other source
// no information: 4:5, until the image loads
assert.equal(knownFlyerSize({}).ratio, DEFAULT_RATIO)
assert.equal(clampRatio(0.1), 0.4)
assert.equal(clampRatio(9), 2.2)
assert.equal(clampRatio(NaN), DEFAULT_RATIO)
console.log('flyerRatio tests passed')
