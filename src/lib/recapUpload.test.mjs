// Recap upload: Android "Failed to fetch" hardening. Run: node src/lib/recapUpload.test.mjs
import assert from 'node:assert/strict'
import { snapshotRecapFile, uploadRecapFile, RECAP_FILE_UNREADABLE } from './recapUpload.js'
import { validateRecapFile } from './recap.js'

// Minimal Image stub: dimensions are optional metadata.
globalThis.Image = class { set src(_) { setTimeout(() => this.onerror && this.onerror(), 0) } }
globalThis.URL.createObjectURL = () => 'blob:stub'
globalThis.URL.revokeObjectURL = () => {}

const E = 'cf6a3cec-278d-46b7-aeb2-03dfb6eec182'
const U = '0359e37d-6c69-48f0-8313-121cc1c87843'
const supabase = {
  auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) },
  storage: { from: () => ({ upload: async () => ({ error: { message: 'new row violates row-level security policy' } }), getPublicUrl: (p) => ({ data: { publicUrl: 'https://sb/' + p } }) }) },
}

// 1. snapshot copies bytes into a new in-memory File with the same name and type
{
  const src = new File([new Uint8Array([1, 2, 3, 4])], 'VID_1.mp4', { type: 'video/mp4' })
  const copy = await snapshotRecapFile(src)
  assert.notEqual(copy, src)
  assert.equal(copy.name, 'VID_1.mp4')
  assert.equal(copy.type, 'video/mp4')
  assert.equal(copy.size, 4)
  assert.deepEqual([...new Uint8Array(await copy.arrayBuffer())], [1, 2, 3, 4])
}

// 2. unreadable picker file -> clear message, not "Failed to fetch"
{
  const bad = { name: 'clip.mp4', type: 'video/mp4', size: 10, arrayBuffer: async () => { throw new DOMException('nope', 'NotReadableError') } }
  await assert.rejects(snapshotRecapFile(bad), (e) => e.message === RECAP_FILE_UNREADABLE)
  await assert.rejects(uploadRecapFile(supabase, bad, { eventId: E, userId: U, fetchImpl: async () => { throw new Error('should not upload') } }), (e) => e.message === RECAP_FILE_UNREADABLE)
}

// 3. upload sends the in-memory copy; a video whose poster upload fails still publishes
{
  const puts = []
  const fetchImpl = async (url, init) => {
    if (url === '/api/media-upload') {
      const body = JSON.parse(init.body)
      return { ok: true, status: 200, json: async () => ({ files: body.files.map(f => ({ uploadUrl: 'https://r2/' + f.path, publicUrl: 'https://pub/' + f.path, headers: {} })) }) }
    }
    puts.push({ url, body: init.body, isBlob: typeof Blob !== 'undefined' && init.body instanceof Blob })
    // no poster for images
    return { ok: true, status: 200 }
  }
  // jsdom-less: video metadata needs DOM, so use an image file for the happy path and check body type
  const img = new File([new Uint8Array(20)], 'p.jpg', { type: 'image/jpeg' })
  const out = await uploadRecapFile(supabase, img, { eventId: E, userId: U, fetchImpl })
  assert.match(out.url, /^https:\/\/pub\/events\//)
  assert.equal(puts.length, 1)
  assert.equal(puts[0].isBlob, true)
  assert.notEqual(puts[0].body, img, 'PUT body is the in-memory copy')
}

// 4. R2 PUT rejected at network level -> readable message
{
  const fetchImpl = async (url) => {
    if (url === '/api/media-upload') return { ok: true, status: 200, json: async () => ({ files: [{ uploadUrl: 'https://r2/x', publicUrl: 'https://pub/x', headers: {} }] }) }
    throw new TypeError('Failed to fetch')
  }
  const img = new File([new Uint8Array(20)], 'p.jpg', { type: 'image/jpeg' })
  await assert.rejects(uploadRecapFile(supabase, img, { eventId: E, userId: U, fetchImpl }), (e) => /Could not upload image\. The connection to storage failed/.test(e.message))
}

// 5. presign request itself fails -> readable message, no Supabase fallback RLS error
{
  const img = new File([new Uint8Array(20)], 'p.jpg', { type: 'image/jpeg' })
  await assert.rejects(uploadRecapFile(supabase, img, { eventId: E, userId: U, fetchImpl: async () => { throw new TypeError('Failed to fetch') } }), (e) => /connection to storage failed/.test(e.message) && !/row-level/.test(e.message))
}

// 6. phone MIME quirks are accepted by extension; real unsupported types still rejected
assert.deepEqual(validateRecapFile({ name: 'VID_1.mp4', type: 'application/octet-stream', size: 100 }), { ok: true, mediaType: 'video', contentType: 'video/mp4' })
assert.deepEqual(validateRecapFile({ name: 'clip.mov', type: 'video/quicktime; codecs="hvc1"', size: 100 }), { ok: true, mediaType: 'video', contentType: 'video/quicktime' })
assert.equal(validateRecapFile({ name: 'evil.svg', type: 'image/svg+xml', size: 100 }).ok, false)
assert.equal(validateRecapFile({ name: 'a.3gp', type: 'video/3gpp', size: 100 }).ok, false)

console.log('recap upload tests passed')
