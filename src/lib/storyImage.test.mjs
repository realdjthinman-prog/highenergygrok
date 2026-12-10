// Run with: node src/lib/storyImage.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
const { storyLayout, wrapLines, drawStory, storyInfo, STORY_W, STORY_H } = await import('./storyImage.js')

// a 1200x1500 flyer is scaled down to fit the 920x830 box, centred horizontally, whole (nothing cropped)
const a = storyLayout(1200, 1500)
assert.equal(a.h, 830); assert.equal(a.w, Math.round(1200 * 830 / 1500))
assert.ok(a.y >= 250 && a.y + a.h <= 1670) // inside the Story safe area
assert.ok(a.w <= 920 && a.h <= 1180); assert.ok(Math.abs(a.w / a.h - 0.8) < 0.01)
assert.equal(a.x, Math.round(80 + (920 - a.w) / 2))
// a very tall 9:16 flyer: height-bound; a small flyer is NOT enlarged
const t = storyLayout(1080, 1920); assert.equal(t.h, 830); assert.ok(t.w < 700)
const small = storyLayout(400, 500); assert.deepEqual([small.w, small.h, small.scale], [400, 500, 1])
// a wide flyer is width-bound
const wide = storyLayout(1600, 900); assert.equal(wide.w, 920); assert.equal(wide.h, Math.round(900 * 920 / 1600))

// text wrapping: at most two lines, ellipsis when cut
const m = (s) => s.length * 10
assert.deepEqual(wrapLines(m, 'BEST OF THE BEST 2026', 400, 2), ['BEST OF THE BEST 2026'])
const two = wrapLines(m, 'AFRO PLUS DANCEHALL THIRD ANNIVERSARY CELEBRATION WITH FRIENDS', 300, 2)
assert.equal(two.length, 2); assert.ok(two.every(l => m(l) <= 300)); assert.ok(two[1].endsWith('…'))

// drawStory on a recording fake: 1080x1920, flyer drawn whole inside the box, text drawn
const calls = []
const mkCtx = () => new Proxy({}, { get: (_, k) => (k === 'measureText' ? (s) => ({ width: s.length * 20 }) : (...args) => { calls.push([k, ...args]) }), set: (_, k, v) => { calls.push(['set', k, v]); return true } })
const mkCanvas = () => ({ width: 0, height: 0, getContext: () => mkCtx() })
const canvas = mkCanvas()
const L = drawStory(canvas, { width: 1200, height: 1500 }, { title: 'Best of the Best 2026', when: 'Sat, Dec 12 · 9PM', venue: 'Club Caribbean', site: 'x.app' }, { document: { createElement: () => mkCanvas() } })
assert.equal(canvas.width, STORY_W); assert.equal(canvas.height, STORY_H)
const fly = calls.filter(c => c[0] === 'drawImage' && c[2] === L.x && c[3] === L.y)
assert.equal(fly.length, 1); assert.deepEqual(fly[0].slice(4), [L.w, L.h])
assert.ok(calls.some(c => c[0] === 'fillText' && c[1] === 'BEST OF THE BEST 2026'))
assert.ok(calls.some(c => c[0] === 'fillText' && c[1] === 'SAT, DEC 12 · 9PM'))
assert.equal(storyInfo({ title: 'Best of the Best 2026', venue: 'CLUB CARIBBEAN', city: 'Detroit', event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00' }, new Date('2026-12-05T12:00:00Z'), 'h.app').venue, 'Club Caribbean · Detroit')
console.log('storyImage tests passed')
