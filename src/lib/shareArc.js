// Layout for the Share pop-out: the three (or two, if there is no flyer) action
// circles sit on a shallow horizontal arc centred above the Share pill, then the
// whole group is shifted so every circle stays on screen.
//
// Coordinates are viewport-space, top-left of each circle. `fromX` / `fromY` are
// the translation from that final spot back to the Share pill's centre — the CSS
// animation uses them so every icon appears to bubble out of Share (and collapse
// back into it). Pure maths, no DOM, so it is cheap to test.

export const SHARE_ARC_SIZE = 52
export const SHARE_ARC_MARGIN = 12
// Enter: 160ms per icon + 30ms stagger × 2 = 220ms until the last of three settles.
export const SHARE_ARC_IN_MS = 160
export const SHARE_ARC_STAGGER_MS = 30
// Exit is a touch quicker so dismiss feels decisive, not sticky.
export const SHARE_ARC_OUT_MS = 140
export const SHARE_ARC_OUT_STAGGER_MS = 24

export function layoutShareArc({
  count,
  origin,
  viewport,
  size = SHARE_ARC_SIZE,
  margin = SHARE_ARC_MARGIN,
  // Gap between the Share pill's top and the lowest icon's bottom.
  lift = 16,
  // How much the middle of the arc rises above the ends, in px.
  rise = 22,
  gap = 18,
  // Hard floor so icons never tuck under the header.
  topMin = 12,
}) {
  if (!(count > 0) || !origin || !viewport) return []

  const minX = margin
  const maxX = viewport.width - margin - size
  const available = Math.max(size, maxX - minX + size)

  let useGap = gap
  if (count > 1) {
    const preferred = count * size + (count - 1) * gap
    if (preferred > available) useGap = Math.max(8, (available - count * size) / (count - 1))
  }
  const step = size + useGap
  const span = count * size + Math.max(0, count - 1) * useGap

  // Centre the group on Share (a balanced arc: for three icons the middle one sits
  // on Share's centre and highest). Shift only if the group would clip the edges.
  let x0 = origin.left + origin.width / 2 - span / 2
  if (x0 + span - size > maxX) x0 = maxX - (span - size)
  if (x0 < minX) x0 = minX

  const baseTop = origin.top - lift - size
  const ox = origin.left + origin.width / 2
  const oy = origin.top + origin.height / 2

  const out = []
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0.5 : i / (count - 1)
    const x = x0 + i * step
    const y = Math.max(topMin, baseTop - rise * Math.sin(t * Math.PI))
    out.push({
      x,
      y,
      fromX: ox - (x + size / 2),
      fromY: oy - (y + size / 2),
    })
  }
  return out
}

export function shareArcEnterMs(count) {
  const n = Math.max(1, count)
  return SHARE_ARC_IN_MS + (n - 1) * SHARE_ARC_STAGGER_MS
}

export function shareArcExitMs(count) {
  const n = Math.max(1, count)
  return SHARE_ARC_OUT_MS + (n - 1) * SHARE_ARC_OUT_STAGGER_MS
}
