import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { sha256OfBlob, precheckDuplicate, precheckMessage, serverFingerprint, fpForSubmit } from './fingerprintClient.js'
const blob = new Blob(['hello'])
assert.equal(await sha256OfBlob(blob, webcrypto.subtle), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
const sha = 'a'.repeat(64)
assert.deepEqual(await precheckDuplicate({ rpc: async () => ({ data: null, error: { message: 'x' } }) }, sha), [])
assert.deepEqual(await precheckDuplicate({ rpc: async () => { throw new Error('net') } }, sha), [])
assert.deepEqual(await precheckDuplicate({ rpc: async () => ({ data: [{ event_id: 1 }] }) }, sha), [{ event_id: 1 }])
assert.deepEqual(await precheckDuplicate({ rpc: async () => assert.fail('no call') }, 'bad'), [])
assert.equal(precheckMessage([], '2026-12-19'), null)
assert.equal(precheckMessage([{ event_id: 'e', title: 'Night', event_date: '2026-12-19', same_date: true, mine: true }], '2026-12-19').level, 'dup')
assert.match(precheckMessage([{ event_id: 'e', title: 'Night', event_date: '2026-12-19', same_date: true, mine: true }], '2026-12-19').text, /replace its flyer/)
assert.equal(precheckMessage([{ event_id: 'e', title: 'Night', event_date: '2026-11-19' }], '2026-12-19').level, 'info', 'other date: heads-up only')
assert.match(precheckMessage([{ event_id: 'e', title: 'Night', event_date: '2026-11-19' }], null).text, /new date/)
const ok = async () => ({ ok: true, status: 200, json: async () => ({ sha256: sha, phash: '0'.repeat(16), sig: 's' }) })
assert.equal((await serverFingerprint({ url: 'u', token: 't' }, ok)).sig, 's')
assert.equal(await serverFingerprint({ url: 'u', token: 't' }, async () => ({ ok: false, status: 500, json: async () => ({}) })), null)
await assert.rejects(() => serverFingerprint({ url: 'u', token: 't' }, async () => ({ ok: false, status: 422, json: async () => ({ code: 'unsupported', error: 'HEIC' }) })), /HEIC/)
assert.equal(await serverFingerprint({ url: 'u', token: null }, ok), null)
const media = { flyer_media_type: 'image', flyer_media_url: null, storage_paths: ['u/x/a.jpg'] }
assert.equal(fpForSubmit(media, null, sha).sha256, sha); assert.equal(fpForSubmit(media, { sha256: 'b'.repeat(64), sig: 's' }, sha).sig, 's')
assert.deepEqual(fpForSubmit(media, null, null).storage_paths, ['u/x/a.jpg'])
console.log('fingerprintClient tests passed')
{ // sha256Hex: string and bytes, same digest as sha256OfBlob
  const { sha256Hex, sha256OfBlob } = await import('./fingerprintClient.js')
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), await sha256OfBlob(new Blob(['abc'])))
  assert.equal(await sha256Hex(null), null)
  assert.equal(await sha256Hex('abc', null), null)
}
