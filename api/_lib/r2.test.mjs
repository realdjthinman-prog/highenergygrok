import assert from 'node:assert/strict'
import { r2Config, r2CredentialShape, sanitizeR2Text, parseR2ErrorXml, formatR2Error, encodeR2Key, safeContentType, safeAmzMeta, preflightR2, makeR2 } from './r2.js'

// env values are trimmed; missing/invalid public base still fails ok
const base = {
  R2_ACCOUNT_ID: '  0123456789abcdef0123456789abcdef  ',
  R2_ACCESS_KEY_ID: '\nAABBCCDDEEFF00112233445566778899\n',
  R2_SECRET_ACCESS_KEY: '  ' + 'ab'.repeat(32) + '  ',
  R2_BUCKET: '  high-energy-media  ',
  R2_PUBLIC_BASE: ' https://pub-0123456789abcdef0123456789abcdef.r2.dev/ ',
}
const cfg = r2Config(base)
assert.equal(cfg.ok, true)
assert.equal(cfg.accountId, '0123456789abcdef0123456789abcdef')
assert.equal(cfg.accessKeyId, 'AABBCCDDEEFF00112233445566778899')
assert.equal(cfg.secretAccessKey, 'ab'.repeat(32))
assert.equal(cfg.bucket, 'high-energy-media')
assert.equal(cfg.publicBase, 'https://pub-0123456789abcdef0123456789abcdef.r2.dev')
assert.equal(r2Config({ ...base, R2_ACCESS_KEY_ID: '   ' }).ok, false)
assert.ok(r2Config({ ...base, R2_ACCESS_KEY_ID: '   ' }).missing.includes('R2_ACCESS_KEY_ID'))

// credential shape: lengths and classes only, never values
const goodShape = r2CredentialShape(cfg)
assert.equal(goodShape.ok, true)
assert.deepEqual(goodShape.issues, [])
const bad = r2CredentialShape({
  accountId: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
  accessKeyId: 'cf-api-token-value-is-usually-about-40ch',
  secretAccessKey: 'short',
  bucket: 'high-energy-media',
})
assert.equal(bad.ok, false)
assert.ok(bad.issues.some(s => /R2_ACCOUNT_ID looks like a host or URL/.test(s)))
assert.ok(bad.issues.some(s => /R2_ACCESS_KEY_ID length is 40 \(non-hex\), should be 32 hex characters/.test(s)))
assert.ok(bad.issues.some(s => /R2_SECRET_ACCESS_KEY length is 5 \(non-hex\), should be 64 hex characters/.test(s)))
const leaked = JSON.stringify(bad)
assert.ok(!leaked.includes('cf-api-token-value-is-usually-about-40ch'))
assert.ok(!leaked.includes('https://0123456789abcdef'))
assert.equal(r2CredentialShape({ accountId: 'abcd', accessKeyId: 'ab'.repeat(16), secretAccessKey: 'cd'.repeat(32), bucket: 'b' }).issues.some(s => /R2_ACCOUNT_ID length is 4 \(hex\)/.test(s)), true)

// XML error parsing + sanitizer
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Error>
  <Code>InvalidArgument</Code>
  <Message>Credential access key has length 40, should be 32</Message>
</Error>`
assert.deepEqual(parseR2ErrorXml(xml), { code: 'InvalidArgument', message: 'Credential access key has length 40, should be 32' })
const r = new Response(xml, { status: 400, headers: { 'content-type': 'application/xml' } })
assert.equal(await formatR2Error('PUT', r), 'R2 PUT 400 InvalidArgument: Credential access key has length 40, should be 32')
assert.equal(await formatR2Error('HEAD', new Response('', { status: 403 })), 'R2 HEAD 403')

const secretXml = `<Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match. Authorization: AWS4-HMAC-SHA256 Credential=AABBCCDDEEFF00112233445566778899/20260101/auto/s3/aws4_request Signature=${'a'.repeat(64)}</Message></Error>`
const formatted = await formatR2Error('GET', new Response(secretXml, { status: 403 }))
assert.match(formatted, /^R2 GET 403 SignatureDoesNotMatch:/)
assert.ok(!formatted.includes('AABBCCDDEEFF00112233445566778899'), 'access key id never appears')
assert.ok(!formatted.includes('a'.repeat(64)), 'signature hex never appears')
assert.match(formatted, /\[redacted\]|\[64 hex chars\]|\[32 hex chars\]/)
const token = 'x'.repeat(48)
assert.ok(!sanitizeR2Text(`token ${token} used`).includes(token))
assert.equal(sanitizeR2Text('ok'), 'ok')

// key encoding: extensionless, spaces, plus, percent — per segment, no double-encoding of slashes
assert.equal(encodeR2Key('legacy/objects/uploads/d7f4dafa-a9d1-4618-a7a0-89ce98f519de'), 'legacy/objects/uploads/d7f4dafa-a9d1-4618-a7a0-89ce98f519de')
assert.equal(encodeR2Key('legacy/storage/flyers/img_7128.jpg'), 'legacy/storage/flyers/img_7128.jpg')
assert.equal(encodeR2Key('legacy/storage/flyers/a b.jpg'), 'legacy/storage/flyers/a%20b.jpg')
assert.equal(encodeR2Key('u/x/a+b.jpg'), 'u/x/a%2Bb.jpg')
assert.equal(encodeR2Key('u/x/100%.jpg'), 'u/x/100%25.jpg')
assert.ok(!encodeR2Key('legacy/a/b').includes('%2F'))

assert.equal(safeContentType(''), 'application/octet-stream')
assert.equal(safeContentType('  '), 'application/octet-stream')
assert.equal(safeContentType('image/jpeg; charset=utf-8'), 'image/jpeg')
assert.equal(safeContentType('not a type'), 'application/octet-stream')
assert.equal(safeContentType('video/quicktime'), 'video/quicktime')
assert.equal(safeAmzMeta('abc123'), 'abc123')
assert.equal(safeAmzMeta('naïve'), '')
assert.equal(safeAmzMeta('line\nfeed'), '')

// preflight PUTs a tiny object then DELETEs it; a 400 surfaces the XML code/message
const store = new Map()
const log = []
const r2Fetch = async (input, init = {}) => {
  const req = input instanceof Request ? input : new Request(input, init)
  const url = req.url
  log.push(`${req.method} ${new URL(url).pathname}`)
  assert.match(req.headers.get('authorization') || '', /^AWS4-HMAC-SHA256 /)
  assert.ok(!String(req.headers.get('authorization')).includes(cfg.secretAccessKey))
  const key = decodeURIComponent(new URL(url).pathname.replace(/^\/high-energy-media\//, ''))
  if (req.method === 'PUT') {
    const len = req.headers.get('content-length')
    const b = Buffer.from(await req.arrayBuffer())
    assert.equal(Number(len), b.length, 'preflight PUT sets Content-Length')
    store.set(key, b)
    return new Response(null, { status: 200, headers: { etag: '"abc"' } })
  }
  if (req.method === 'DELETE') { store.delete(key); return new Response(null, { status: 204 }) }
  return new Response('', { status: 404 })
}
const r2 = makeR2(cfg, r2Fetch)
const pf = await preflightR2(r2, 1700000000000)
assert.deepEqual(pf, { ok: true })
assert.ok(log.some(l => l.startsWith('PUT /high-energy-media/_preflight/1700000000000.txt')))
assert.ok(log.some(l => l.startsWith('DELETE /high-energy-media/_preflight/1700000000000.txt')))
assert.equal(store.size, 0, 'preflight object is deleted')

const failFetch = async (input, init = {}) => {
  const req = input instanceof Request ? input : new Request(input, init)
  if (req.method === 'PUT') {
    return new Response(`<Error><Code>InvalidArgument</Code><Message>Credential access key has length 40, should be 32</Message></Error>`, { status: 400 })
  }
  return new Response('', { status: 404 })
}
const failed = await preflightR2(makeR2(cfg, failFetch), 1)
assert.equal(failed.ok, false)
assert.equal(failed.error, 'R2 PUT 400 InvalidArgument: Credential access key has length 40, should be 32')

// signed request uses path-style endpoint, region auto, encoded key
const signed = []
const signFetch = async (input) => {
  const req = input instanceof Request ? input : new Request(input)
  signed.push(req)
  return new Response(null, { status: 200, headers: { etag: '"e"' } })
}
const r2s = makeR2(cfg, signFetch)
await r2s.put('legacy/objects/uploads/d7f4dafa-a9d1-4618-a7a0-89ce98f519de', Buffer.from('hi'), { contentType: 'video/quicktime' })
const putReq = signed[0]
assert.equal(putReq.method, 'PUT')
assert.equal(new URL(putReq.url).origin, `https://${cfg.accountId}.r2.cloudflarestorage.com`)
assert.equal(new URL(putReq.url).pathname, '/high-energy-media/legacy/objects/uploads/d7f4dafa-a9d1-4618-a7a0-89ce98f519de')
assert.match(putReq.headers.get('authorization') || '', /\/auto\/s3\/aws4_request/, 'requests are signed with region auto')
assert.equal(putReq.headers.get('content-length'), '2')
assert.equal(putReq.headers.get('content-type'), 'video/quicktime')
assert.ok(!JSON.stringify({ url: putReq.url, auth: 'redacted' }).includes(cfg.secretAccessKey))

console.log('r2 lib tests passed')
