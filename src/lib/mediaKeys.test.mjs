import assert from 'node:assert/strict'
import { legacySource, r2KeyFromUrl, isSafeKey, isOwnUploadKey, uploadKey, eventMediaKey, safeName, publicUrl } from './mediaKeys.js'
const U = '0b6d1c1e-3f7a-4d2b-9c1e-2a3b4c5d6e7f'
const SB = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/'

// legacy paths keep their original names under legacy/
assert.deepEqual(legacySource('/storage/flyers/img_2838.jpeg'), { key: 'legacy/storage/flyers/img_2838.jpeg', src: 'https://highenergy.app/storage/flyers/img_2838.jpeg', alt: null, origin: 'highenergy' })
assert.equal(legacySource('https://highenergy.app/objects/uploads/fd586fa8-ad22-4fce-9476-5eb3087419b1').key, 'legacy/objects/uploads/fd586fa8-ad22-4fce-9476-5eb3087419b1')
assert.equal(legacySource('https://www.highenergy.app/objects/instagram/1786.jpg?x=1').key, 'legacy/objects/instagram/1786.jpg')
assert.equal(legacySource('storage/flyers/a.png').key, 'legacy/storage/flyers/a.png')
assert.equal(legacySource('/flyers/a.png').key, 'legacy/storage/flyers/a.png', '/flyers/ is the old short form')
assert.equal(legacySource('/objects//objects/uploads/a.jpg').key, 'legacy/objects/uploads/a.jpg')
assert.equal(legacySource('//highenergy.app/storage/flyers/a.jpg').key, 'legacy/storage/flyers/a.jpg')
// Replit hosts: same key as highenergy.app (one copy), with highenergy.app as the second source
const dev = legacySource('https://5dbd9ed5-97b0-4bb9-87ad-9e9762822f06-00-qrkbyko3uyiy.kirk.replit.dev/objects/uploads/01c00677-46bb-4591-a61a-de25331bfc4f')
assert.equal(dev.key, 'legacy/objects/uploads/01c00677-46bb-4591-a61a-de25331bfc4f')
assert.equal(dev.origin, 'replit'); assert.equal(dev.alt, 'https://highenergy.app/objects/uploads/01c00677-46bb-4591-a61a-de25331bfc4f')
assert.equal(legacySource('https://event-horizon--realdjthinman.replit.app/objects/uploads/x.png').src, 'https://event-horizon--realdjthinman.replit.app/objects/uploads/x.png')
// Supabase bucket: same u/<user>/ path in R2
assert.deepEqual(legacySource(SB + `u/${U}/1700-abc.jpg`), { key: `u/${U}/1700-abc.jpg`, src: SB + `u/${U}/1700-abc.jpg`, alt: null, origin: 'supabase' })
// not ours / not files
for (const x of ['https://www.instagram.com/p/abc/', 'https://www.facebook.com/events/1', 'https://www.eventbrite.com/e/1', 'data:image/png;base64,xx', 'blob:abc', '', null,
  '/storage/../etc/passwd', '/assets/x.png', 'https://highenergy.app/', 'https://evil.com/storage/flyers/a.jpg', SB + 'other/a.jpg', 'https://highenergy.app.evil.com/storage/flyers/a.jpg'])
  assert.equal(legacySource(x), null, String(x))

// R2 URLs -> key
assert.equal(r2KeyFromUrl('https://pub-0123456789abcdef0123456789abcdef.r2.dev/legacy/storage/flyers/a.jpg'), 'legacy/storage/flyers/a.jpg')
assert.equal(r2KeyFromUrl('https://media.highenergy.app/u/' + U + '/a.jpg'), `u/${U}/a.jpg`)
assert.equal(r2KeyFromUrl('https://pub-zz.r2.dev/a.jpg'), null)
assert.equal(r2KeyFromUrl('https://media.highenergy.app/../x'), null)
assert.equal(publicUrl('https://pub-x.r2.dev/', 'legacy/a.jpg'), 'https://pub-x.r2.dev/legacy/a.jpg')

// keys
assert.ok(isSafeKey('legacy/objects/uploads/x')); assert.ok(!isSafeKey('/x')); assert.ok(!isSafeKey('a//b')); assert.ok(!isSafeKey('a/../b')); assert.ok(!isSafeKey('a/b c'))
assert.ok(isOwnUploadKey(`u/${U}/1700-ab.jpg`, U)); assert.ok(isOwnUploadKey(`u/${U.toUpperCase()}/1700-ab.jpg`, U))
assert.ok(!isOwnUploadKey(`u/${U}/1700-ab.jpg`, '11111111-1111-4111-8111-111111111111'), 'someone else\'s folder')
assert.ok(!isOwnUploadKey(`u/${U}/sub/1.jpg`, U)); assert.ok(!isOwnUploadKey(`u/${U}/.hidden`, U)); assert.ok(!isOwnUploadKey('legacy/x.jpg', U))
assert.equal(uploadKey({ userId: U, name: 'My Flyer!.JPG', contentType: 'image/jpeg', now: 1, rand: 'ab' }), `u/${U}/1-ab-My-Flyer.JPG`)
assert.throws(() => uploadKey({ userId: U, name: 'x.exe', contentType: 'application/x-msdownload' }))
assert.match(uploadKey({ userId: U, name: 'clip', contentType: 'video/mp4' }), new RegExp(`^u/${U}/\\d+-[0-9a-f]{16}-clip\\.mp4$`))
assert.equal(eventMediaKey({ eventId: U, kind: 'recap-video', userId: U, name: 'a.mp4', contentType: 'video/mp4', now: 5, rand: 'cd' }), `events/${U}/recap/video/${U}-5-cd-a.mp4`)
assert.throws(() => eventMediaKey({ eventId: 'x', kind: 'audio', userId: U, name: 'a' }))
assert.equal(safeName('../../etc/passwd'), 'passwd.bin')
console.log('mediaKeys tests passed')
