// Pure layout solver for EventTitleRow: decides whether the presenter byline sits
// inline right-aligned on the title's last visible line (row 1 for 1-line titles,
// row 2 for 2-line titles) or falls back to a stacked row underneath.
export function computeInlinePresenterLayout({
  boxRect,
  padRight = 0,
  titleRect,
  lineRects,
  gap = 8,
  minInlineWidth = 84,
}) {
  if (!boxRect || !titleRect || !Array.isArray(lineRects) || lineRects.length === 0) {
    return { mode: 'stacked' }
  }

  const valid = lineRects.filter(r => r && r.width > 0.5 && r.height > 0.5)
  if (valid.length === 0) return { mode: 'stacked' }

  // If line-clamp clipped extra lines below titleRect.bottom, the last visible line is
  // filled with an ellipsis — fall back to stacked so we never overlap the clamped text.
  const visible = []
  let wasClamped = false
  for (const r of valid) {
    if (r.top < titleRect.bottom - 1) visible.push(r)
    else wasClamped = true
  }
  if (wasClamped || visible.length === 0) return { mode: 'stacked' }

  // Group fragments belonging to the last visible line (within 4px vertical tolerance).
  const lastTopRef = Math.max(...visible.map(r => r.top))
  const lastLine = visible.filter(r => Math.abs(r.top - lastTopRef) <= 4)

  const lastRight = Math.max(...lastLine.map(r => r.right))
  const lastTop = Math.min(...lastLine.map(r => r.top))
  const lastBottom = Math.max(...lastLine.map(r => r.bottom))
  const lastHeight = Math.max(1, lastBottom - lastTop)

  const contentRight = boxRect.right - padRight
  const remaining = Math.floor(contentRight - lastRight - gap)

  if (remaining < minInlineWidth) return { mode: 'stacked' }

  return {
    mode: 'inline',
    top: Math.round(lastTop - boxRect.top),
    height: Math.round(lastHeight),
    maxWidth: remaining,
    right: Math.round(padRight),
  }
}
