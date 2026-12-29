
// Animations ship with their own <stem>-og.mp4: matchingPreviewUrl / previewExists decide whether to skip the worker call.
import assert from 'node:assert/strict'
import { matchingPreviewUrl, previewExists } from '../../api/_lib/ogPreview.js'

const U = '1b9fe066-15b8-4239-b19c-ec5830b97ba6'
const PUB = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev'
const V = PUB + '/u/' + U + '/1797605731081-ab12cd34-animation-552742ab-024b-4184-9423-0a79ceb35ddf.mp4'
const P = V.replace(/\.mp4$/, '-og.mp4')

assert.equal(matchingPreviewUrl(V, P), P)
assert.equal(matchingPreviewUrl(V, null), '')
assert.equal(matchingPreviewUrl(V, PUB + '/u/' + U + '/other-og.mp4'), '', 'different stem')
assert.equal(matchingPreviewUrl(V, V), '', 'not a preview')
assert.equal(matchingPreviewUrl(V, P.replace('pub-4b2a3cfdba984ff6a8a5ff0f22860593', 'pub-abc98107e6fb4ade9c5a4879ed270900')), '', 'different host')
assert.equal(matchingPreviewUrl('https://pub-abc98107e6fb4ade9c5a4879ed270900.r2.dev/flyers/x/abc.mp4', 'https://pub-abc98107e6fb4ade9c5a4879ed270900.r2.dev/flyers/x/abc-og.mp4') !== '', true, 'old modal-bucket host still recognized as R2')

assert.equal(await previewExists(V, { fetchImpl: async (u, init) => { assert.equal(u, P); assert.equal(init.method, 'HEAD'); return { ok: true } } }), true)
assert.equal(await previewExists(V, { fetchImpl: async () => ({ ok: false }) }), false)
assert.equal(await previewExists(V, { fetchImpl: async () => { throw new Error('net') } }), false)
assert.equal(await previewExists(PUB + '/events/e/recap/video/a.mp4', { fetchImpl: async () => { throw new Error('should not head recap') } }), false)
console.log('animation preview skip tests passed')
