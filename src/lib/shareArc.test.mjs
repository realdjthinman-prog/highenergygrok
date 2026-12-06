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
const ox = origin360.left + origin360.width / 2
const oy = origin360.top + origin360.height / 2

const pts = layoutShareArc({ count: 3, origin: origin360, viewport: view360, topMin: headerFloor })
assert.equal(pts.length, 3)

for (const p of pts) {
  assert.ok(p.x >= M, `left margin ${p.x}`)
  assert.ok(p.x + SIZE <= view360.width - M, `right margin ${p.x}`)
  assert.ok(p.y >= headerFloor, `below header ${p.y}`)
  assert.ok(p.y + SIZE <= origin360.top, `above the Share pill ${p.y}`)
}

// Left to right, and a symmetric arc: the middle icon is highest, the ends match.
assert.ok(pts[0].x < pts[1].x && pts[1].x < pts[2].x)
assert.ok(pts[1].y < pts[0].y, 'middle icon higher than the first')
assert.ok(pts[1].y < pts[2].y, 'middle icon higher than the last')
assert.equal(Math.round(pts[0].y), Math.round(pts[2].y), 'ends of the arc sit at the same height')

// On a 360 phone the Share pill sits on the left, so a 3-icon group is too wide to
// stay centred on it without clipping. It shifts to the 12px margin and stays on screen.
assert.ok(Math.abs((pts[1].x + SIZE / 2) - ox) > 1, 'narrow left pill cannot keep the middle on Share')

// Every icon's "from" vector points back at the Share pill's centre (they bubble out of it).
for (const p of pts) {
  assert.ok(Math.abs((p.x + SIZE / 2 + p.fromX) - ox) < 0.001)
  assert.ok(Math.abs((p.y + SIZE / 2 + p.fromY) - oy) < 0.001)
}

// Narrow viewport: shrink the gaps rather than overflow the 12px margins.
const skinny = layoutShareArc({
  count: 3,
  origin: { left: 8, top: 400, width: 80, height: 56 },
  viewport: { width: 280, height: 600 },
  topMin: 12,
})
assert.equal(skinny.length, 3)
for (const p of skinny) {
  assert.ok(p.x >= M)
  assert.ok(p.x + SIZE <= 280 - M)
}

// Two icons (no flyer: Send + Copy) still stay on screen, above the pill, and centred.
const pair = layoutShareArc({ count: 2, origin: origin360, viewport: view360, topMin: headerFloor })
assert.equal(pair.length, 2)
assert.ok(pair[0].x < pair[1].x)
assert.ok(pair.every((p) => p.y + SIZE <= origin360.top && p.x >= M && p.x + SIZE <= 360 - M))
assert.equal(Math.round(pair[0].y), Math.round(pair[1].y), 'two icons sit at the same height')

// A wide desktop viewport should not spread the icons across the whole window —
// they stay a tight group centred on Share.
const wide = layoutShareArc({
  count: 3,
  origin: { left: 200, top: 760, width: 180, height: 56 },
  viewport: { width: 1280, height: 800 },
  topMin: 12,
})
const oxW = 200 + 90
assert.ok(Math.abs((wide[1].x + SIZE / 2) - oxW) < 1, 'wide: middle icon on Share')
assert.ok(wide[2].x + SIZE - wide[0].x < 400, 'should not span the desktop width')

assert.equal(layoutShareArc({ count: 0, origin: origin360, viewport: view360 }).length, 0)
assert.deepEqual(layoutShareArc({ count: 3, origin: null, viewport: view360 }), [])

// Timing: three icons settle in 220ms (160 + 2×30).
assert.equal(shareArcEnterMs(3), SHARE_ARC_IN_MS + 2 * SHARE_ARC_STAGGER_MS)
assert.equal(shareArcEnterMs(3), 220)
assert.ok(shareArcExitMs(3) < shareArcEnterMs(3), 'dismiss is snappier than open')
assert.equal(shareArcEnterMs(1), SHARE_ARC_IN_MS)

console.log('shareArc tests passed')
