// Tests for the pure parts of save-flyer. Run: node src/lib/shareFlyer.test.mjs
import assert from 'node:assert/strict'
import { eventDateStamp, extFromMime, slugTitle, flyerFilename, flyerSaveSrc, saveFlyer, saveMedia } from './shareFlyer.js'

const ev = { id: 'abc-1', title: 'AFRO PLUS DANCEHALL "BASH" <3', event_date: '2026-12-12T00:00:00+00:00', flyer_url: '/storage/flyers/img_2838.jpeg' }

assert.equal(eventDateStamp('2026-12-12'), '2026-12-12')
assert.equal(eventDateStamp('2026-12-12T00:00:00+00:00'), '2026-12-12')
assert.equal(eventDateStamp(''), '')
assert.equal(eventDateStamp(null), '')
assert.equal(eventDateStamp('soon'), '')

assert.equal(extFromMime('image/jpeg'), 'jpg')
assert.equal(extFromMime('image/jpg'), 'jpg')
assert.equal(extFromMime('image/png'), 'png')
assert.equal(extFromMime('image/webp'), 'webp')
assert.equal(extFromMime('image/gif'), 'gif')
assert.equal(extFromMime(''), 'jpg')
assert.equal(extFromMime('application/octet-stream'), 'jpg')

assert.equal(slugTitle(ev), 'afro-plus-dancehall-bash-3')
assert.equal(slugTitle({ title: '!!!' }), 'event')
assert.equal(flyerFilename(ev, 'image/jpeg'), 'afro-plus-dancehall-bash-3-2026-12-12.jpg')
assert.equal(flyerFilename({ title: 'Show', event_date: '2026-01-09' }, 'image/png'), 'show-2026-01-09.png')
assert.equal(flyerFilename({ title: 'Show' }, 'image/jpeg'), 'show.jpg')

assert.equal(flyerSaveSrc(ev), '/api/flyer?u=%2Fstorage%2Fflyers%2Fimg_2838.jpeg&download=1&name=afro-plus-dancehall-bash-3-2026-12-12', 'original quality, as an attachment')
assert.equal(flyerSaveSrc({ flyer_url: 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/me/a.png' }), '/api/flyer?s=me%2Fa.png&download=1&name=untitled-event')
assert.equal(flyerSaveSrc({}), '')
assert.equal(flyerSaveSrc(null), '')

function blobOf(type = 'image/webp', size = 32) {
  return new Blob([new Uint8Array(size)], { type })
}
function okFetch(blob = blobOf()) {
  return async () => new Response(blob, { status: 200, headers: { 'content-type': blob.type } })
}

assert.equal(await saveFlyer({ title: 'X' }), 'failed', 'no flyer url')

let downloaded = []
const jpeg = blobOf('image/jpeg')
assert.equal(await saveFlyer(ev, {
  fetch: okFetch(jpeg),
  canShareFiles: () => false,
  toJpeg: async (b) => b,
  download: (b, name) => downloaded.push({ type: b.type, name, size: b.size }),
}), 'downloaded')
assert.equal(downloaded.length, 1)
assert.equal(downloaded[0].name, 'afro-plus-dancehall-bash-3-2026-12-12.jpg')

let shared = []
downloaded = []
assert.equal(await saveFlyer(ev, {
  fetch: okFetch(jpeg),
  File,
  canShareFiles: () => true,
  mobile: true,
  share: async (payload) => { shared.push(payload) },
  toJpeg: async (b) => b,
  download: (b, name) => downloaded.push(name),
}), 'shared')
assert.equal(shared.length, 1)
assert.equal(shared[0].files[0].name, 'afro-plus-dancehall-bash-3-2026-12-12.jpg')
assert.equal(shared[0].title, 'Afro Plus Dancehall "Bash" <3')
assert.equal(downloaded.length, 0, 'file share should not also download')

assert.equal(await saveFlyer(ev, {
  fetch: okFetch(jpeg),
  File,
  canShareFiles: () => true,
  mobile: true,
  share: async () => { const e = new Error('cancel'); e.name = 'AbortError'; throw e },
  toJpeg: async (b) => b,
  download: () => { throw new Error('should not download after cancel') },
}), 'cancelled')

downloaded = []
assert.equal(await saveFlyer(ev, {
  fetch: okFetch(jpeg),
  File,
  canShareFiles: () => true,
  mobile: true,
  share: async () => { throw new Error('share failed') },
  toJpeg: async (b) => b,
  download: (b, name) => downloaded.push(name),
}), 'downloaded', 'a non-cancel share error falls back to download')
assert.equal(downloaded[0], 'afro-plus-dancehall-bash-3-2026-12-12.jpg')

assert.equal(await saveFlyer(ev, {
  fetch: async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e },
  download: () => { throw new Error('no download') },
}), 'cancelled')

assert.equal(await saveFlyer(ev, { fetch: async () => new Response('nope', { status: 404 }) }), 'failed')
assert.equal(await saveFlyer(ev, { fetch: async () => { throw new TypeError('Failed to fetch') } }), 'failed')
assert.equal(await saveFlyer(ev, {
  fetch: async () => new Response(blobOf('image/webp', 0), { status: 200 }),
}), 'failed', 'empty body')

// conversion to jpeg is used for the filename when the proxy returns webp
downloaded = []
assert.equal(await saveFlyer(ev, {
  fetch: okFetch(blobOf('image/webp')),
  canShareFiles: () => false,
  toJpeg: async () => blobOf('image/jpeg', 40),
  download: (b, name) => downloaded.push({ type: b.type, name }),
}), 'downloaded')
assert.equal(downloaded[0].name, 'afro-plus-dancehall-bash-3-2026-12-12.jpg')
assert.equal(downloaded[0].type, 'image/jpeg')

// if conversion fails, the original bytes still download with the matching extension
downloaded = []
assert.equal(await saveFlyer(ev, {
  fetch: okFetch(blobOf('image/webp')),
  canShareFiles: () => false,
  toJpeg: async () => { throw new Error('canvas') },
  download: (b, name) => downloaded.push({ type: b.type, name }),
}), 'downloaded')
assert.equal(downloaded[0].name, 'afro-plus-dancehall-bash-3-2026-12-12.webp')

// desktop: even where file share exists, a plain download
downloaded = []
assert.equal(await saveFlyer(ev, { fetch: okFetch(jpeg), File, canShareFiles: () => true, mobile: false, share: async () => { throw new Error('no') }, download: (b, n) => downloaded.push(n) }), 'downloaded')

// videos: the original file (same-origin redirect for highenergy.app), shared as a video file on phones
let fetched = []; shared = []
const vid = { key: 'm1', type: 'video', role: 'live', src: 'https://highenergy.app/objects/uploads/v.mov', poster: '' }
assert.equal(await saveMedia(vid, ev, { index: 1, File, mobile: true, canShareFiles: () => true, share: async (p) => { shared.push(p) },
  fetch: async (u) => { fetched.push(u); return new Response(blobOf('video/quicktime', 64), { status: 200 }) } }), 'shared')
assert.equal(fetched[0], '/api/flyer?u=%2Fobjects%2Fuploads%2Fv.mov&raw=1')
assert.equal(shared[0].files[0].name, 'afro-plus-dancehall-bash-3-2026-12-12-live-2.mov')
assert.equal(shared[0].files[0].type, 'video/quicktime')
// a video whose bytes cannot be fetched (CORS) falls back to opening the link
let clicked = []
const doc = { body: { appendChild() {} }, createElement: () => ({ click() { clicked.push(this.href) }, remove() {} }) }
assert.equal(await saveMedia({ ...vid, src: 'https://cdn.example/v.mp4' }, ev, { fetch: async () => { throw new TypeError('cors') }, window: null, document: doc }), 'opened')
assert.deepEqual(clicked, ['https://cdn.example/v.mp4'])
// an extra promo flyer image saves the original through the proxy
fetched = []
await saveMedia({ key: 'm2', type: 'image', role: 'flyer', src: '/objects/uploads/b.jpeg', poster: '/objects/uploads/b.jpeg' }, ev,
  { fetch: async (u) => { fetched.push(u); return new Response(jpeg, { status: 200 }) }, toJpeg: async b => b, download: () => {} })
assert.equal(fetched[0], '/api/flyer?u=%2Fobjects%2Fuploads%2Fb.jpeg&download=1&name=afro-plus-dancehall-bash-3-2026-12-12-flyer')
assert.equal(extFromMime('video/mp4'), 'mp4'); assert.equal(extFromMime('video/quicktime'), 'mov'); assert.equal(extFromMime('audio/mpeg'), 'mp3')

// too big to hold in memory: open the file instead
clicked = []
assert.equal(await saveMedia(vid, ev, { maxBytes: 100, window: { open: (u) => { clicked.push(u); return {} } }, fetch: async () => new Response(blobOf('video/mp4', 500), { status: 200, headers: { 'content-length': '500' } }) }), 'opened')
assert.deepEqual(clicked, ['/api/flyer?u=%2Fobjects%2Fuploads%2Fv.mov&raw=1'])

assert.equal(await saveMedia(vid, ev, { maxBytes: 100, window: { open: () => null }, fetch: async () => new Response(blobOf('video/mp4', 500), { status: 200, headers: { 'content-length': '500' } }) }), 'failed', 'blocked tab')

// default: the original bytes are saved as-is (no re-encode), named by their real type
downloaded = []
const orig = blobOf('image/png', 77)
assert.equal(await saveFlyer(ev, { fetch: okFetch(orig), canShareFiles: () => false, download: (b, name) => downloaded.push({ b, name }) }), 'downloaded')
assert.equal(downloaded[0].b.type, 'image/png'); assert.equal(downloaded[0].b.size, 77, 'untouched'); assert.equal(downloaded[0].name, 'afro-plus-dancehall-bash-3-2026-12-12.png')

console.log('shareFlyer tests OK')
