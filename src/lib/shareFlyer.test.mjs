// Tests for the pure parts of save-flyer. Run: node src/lib/shareFlyer.test.mjs
import assert from 'node:assert/strict'
import { eventDateStamp, extFromMime, slugTitle, flyerFilename, flyerSaveSrc, saveFlyer } from './shareFlyer.js'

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

assert.equal(flyerSaveSrc(ev), '/api/flyer?u=%2Fstorage%2Fflyers%2Fimg_2838.jpeg&w=1920')
assert.equal(flyerSaveSrc({ flyer_url: 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/me/a.png' }), '/api/flyer?s=me%2Fa.png&w=1920')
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
  share: async () => { const e = new Error('cancel'); e.name = 'AbortError'; throw e },
  toJpeg: async (b) => b,
  download: () => { throw new Error('should not download after cancel') },
}), 'cancelled')

downloaded = []
assert.equal(await saveFlyer(ev, {
  fetch: okFetch(jpeg),
  File,
  canShareFiles: () => true,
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

console.log('shareFlyer tests OK')
