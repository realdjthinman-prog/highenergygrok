// The rotating ticket code (ticketCode.js): base32, the HMAC code, the ±1 window, stale screenshots, QR parsing, guest access keys.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { base32, codeFor, verifyCode, windowAt, parseQr, newAccessKey, accessHash, CODE, STALE_WINDOWS } from './ticketCode.js'

// RFC 4648 test vectors (no padding)
for (const [plain, b32] of [['', ''], ['f', 'MY'], ['fo', 'MZXQ'], ['foo', 'MZXW6'], ['foob', 'MZXW6YQ'], ['fooba', 'MZXW6YTB'], ['foobar', 'MZXW6YTBOI']]) {
  assert.equal(base32(Buffer.from(plain)), b32, `base32(${plain})`)
}

const secret = randomBytes(32)
const hex = secret.toString('hex'), b64u = secret.toString('base64url')
const view = '7Fq2Lm9xKp0ZaBcDeFgHiJ'
const t0 = Date.UTC(2026, 11, 12, 3, 0, 15)
const w = windowAt(t0)
assert.equal(w, Math.floor(t0 / 30000), 'window = floor(unix_s / 30)')
const c = codeFor(secret, view, w)
assert.match(c, CODE, '8 chars of base32')
assert.equal(c, base32(createHmac('sha256', secret).update(`HE1|${view}|${w}`).digest()).slice(0, 8), 'the contract formula')
assert.equal(codeFor(hex, view, w), c, 'hex secret (from the database)')
assert.equal(codeFor(b64u, view, w), c, 'base64url secret (what the browser holds)')
assert.notEqual(codeFor(secret, view, w + 1), c, 'changes every window')
assert.notEqual(codeFor(secret, view.replace('7', '8'), w), c, 'bound to the seat')
assert.notEqual(codeFor(randomBytes(32), view, w), c, 'bound to the secret')

// accept w-1, w, w+1 (clock skew), report which window matched
assert.deepEqual(verifyCode(hex, view, c, t0), { mode: 'live', window: w })
assert.deepEqual(verifyCode(hex, view, c, t0 + 30000), { mode: 'live', window: w }, 'one window late is fine')
assert.deepEqual(verifyCode(hex, view, c, t0 - 30000), { mode: 'live', window: w }, 'phone clock a window ahead')
assert.deepEqual(verifyCode(hex, view, c.toLowerCase(), t0), { mode: 'live', window: w }, 'typed in lower case')
// an older code (a screenshot) is stale, up to 12 hours back; older or wrong is no match
assert.deepEqual(verifyCode(hex, view, c, t0 + 5 * 60000), { mode: 'stale', window: w })
assert.equal(verifyCode(hex, view, c, t0 + (STALE_WINDOWS + 5) * 30000).mode, 'none', 'too old')
assert.equal(verifyCode(hex, view, 'AAAAAAAA', t0).mode, 'none')
assert.equal(verifyCode(hex, view, 'short', t0).mode, 'none')
assert.equal(verifyCode(hex, view, null, t0).mode, 'none')
assert.equal(verifyCode(randomBytes(32).toString('hex'), view, c, t0).mode, 'none', 'a rotated secret (transfer / refund) kills old codes')

// QR text
assert.deepEqual(parseQr(`https://highenergy.app/t/${view}#c=${c}`), { kind: 'live', view_id: view, code: c })
assert.deepEqual(parseQr(`https://highenergygrok-git-x.vercel.app/t/${view}?paid=1#c=${c.toLowerCase()}`), { kind: 'live', view_id: view, code: c })
assert.deepEqual(parseQr(`https://highenergy.app/t/${view}`), { kind: 'static', view_id: view }, 'the receipt link without a code')
assert.deepEqual(parseQr(`https://highenergy.app/t/${view}#a=secretkey`), { kind: 'static', view_id: view }, 'an access-key link is not a code')
assert.deepEqual(parseQr(`${view}.${c}`), { kind: 'live', view_id: view, code: c }, 'typed entry')
assert.deepEqual(parseQr(view), { kind: 'static', view_id: view })
assert.deepEqual(parseQr('https://highenergy.app/ticket/A1B2C3D4E5F60718293A4B5C6D7E8F90'), { kind: 'legacy', token: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' })
assert.deepEqual(parseQr('a1b2c3d4e5f60718293a4b5c6d7e8f90'), { kind: 'legacy', token: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' })
for (const bad of ['', 'hello', 'https://evil.example/x', `t/${view}x`, 'x'.repeat(600), null]) assert.equal(parseQr(bad).kind, 'bad', String(bad).slice(0, 20))

// guest access key: random, 32 chars, only the sha256 is stored
const k = newAccessKey()
assert.match(k, /^[A-Za-z0-9_-]{32}$/)
assert.notEqual(newAccessKey(), k)
assert.match(accessHash(k), /^[0-9a-f]{64}$/)
assert.equal(accessHash(k), accessHash(k))
assert.equal(accessHash('short'), null); assert.equal(accessHash(''), null)
console.log('ticket code tests PASSED')
