import assert from 'node:assert/strict'
import {
  layoutShareArc,
  shareArcEnterMs,
  shareArcExitMs,
  SHARE_ARC_SIZE,
  SHARE_ARC_MARGIN,
  SHARE_ARC_IN_MS,
  SHARE_ARC_STAGGER_MS,
} from './shareArc.js'

const SIZE = SHARE_ARC_SIZE
const M = SHARE_ARC_MARGIN

// A typical 360-wide phone: Share is the left of three 56px-tall pills.
const origin360 = { left: 14, top: 760, width: 104, height: 56 }
const view360 = { width: 360, height: 844 }
const headerFloor = 72

const pts = layoutShareArc({ count: 4, origin: origin360, viewport: view360, topMin: headerFloor })
assert.equal(pts.length, 4)

for (const p of pts) {
  assert.ok(p.x >= M, `left margin ${p.x}`)
  assert.ok(p.x + SIZE <= view360.width - M, `right margin ${p.x}`)
  assert.ok(p.y >= headerFloor, `below header ${p.y}`)
  assert.ok(p.y + SIZE <= origin360.top, `above the Share pill ${p.y}`)
}

// Left to right, and a gentle arc: the two middle icons sit higher than the ends.
assert.ok(pts[0].x < pts[1].x && pts[1].x < pts[2].x && pts[2].x < pts[3].x)
assert.ok(pts[1].y < pts[0].y, 'second icon higher than the first')
assert.ok(pts[2].y < pts[3].y, 'third icon higher than the last')
assert.equal(Math.round(pts[1].y), Math.round(pts[2].y))

// Every icon's "from" vector points back at the Share pill's centre (they bubble out of it).
const ox = origin360.left + origin360.width / 2
const oy = origin360.top + origin360.height / 2
for (const p of pts) {
  assert.ok(Math.abs((p.x + SIZE / 2 + p.fromX) - ox) < 0.001)
  assert.ok(Math.abs((p.y + SIZE / 2 + p.fromY) - oy) < 0.001)
}

// First icon starts centred on Share, then the group is only shifted if it would clip.
// On 360 with a 104px Share pill that still fits, Send should sit on Share's centre.
assert.ok(Math.abs((pts[0].x + SIZE / 2) - ox) < 1)

// Narrow viewport: shrink the gaps rather than overflow the 12px margins.
const skinny = layoutShareArc({
  count: 4,
  origin: { left: 8, top: 400, width: 80, height: 56 },
  viewport: { width: 280, height: 600 },
  topMin: 12,
})
assert.equal(skinny.length, 4)
for (const p of skinny) {
  assert.ok(p.x >= M)
  assert.ok(p.x + SIZE <= 280 - M)
}

// Two icons (no flyer: Send + Copy) still stay on screen and above the pill.
const pair = layoutShareArc({ count: 2, origin: origin360, viewport: view360, topMin: headerFloor })
assert.equal(pair.length, 2)
assert.ok(pair[0].x < pair[1].x)
assert.ok(pair.every((p) => p.y + SIZE <= origin360.top && p.x >= M && p.x + SIZE <= 360 - M))

// A wide desktop viewport should not spread the icons across the whole window —
// they stay a tight group growing out of Share (first icon still on its centre).
const wide = layoutShareArc({
  count: 4,
  origin: { left: 200, top: 760, width: 180, height: 56 },
  viewport: { width: 1280, height: 800 },
  topMin: 12,
})
const oxW = 200 + 90
assert.ok(Math.abs((wide[0].x + SIZE / 2) - oxW) < 1)
assert.ok(wide[3].x + SIZE - wide[0].x < 400, 'should not span the desktop width')

assert.equal(layoutShareArc({ count: 0, origin: origin360, viewport: view360 }).length, 0)
assert.deepEqual(layoutShareArc({ count: 4, origin: null, viewport: view360 }), [])

// Timing: four icons settle in 250ms (160 + 3×30).
assert.equal(shareArcEnterMs(4), SHARE_ARC_IN_MS + 3 * SHARE_ARC_STAGGER_MS)
assert.equal(shareArcEnterMs(4), 250)
assert.ok(shareArcExitMs(4) < shareArcEnterMs(4), 'dismiss is snappier than open')
assert.equal(shareArcEnterMs(1), SHARE_ARC_IN_MS)

console.log('shareArc tests passed')
