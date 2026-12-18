import assert from 'node:assert/strict'
import { computeInlinePresenterLayout } from './titleRowLayout.js'

// 1. 1-line normal title (390px card) -> inline on row 1
{
  const res = computeInlinePresenterLayout({
    boxRect: { left: 8, right: 382, top: 596, bottom: 623 },
    padRight: 8,
    titleRect: { left: 16, right: 374, top: 598, bottom: 621 },
    lineRects: [{ left: 16, right: 234, top: 598, bottom: 621, width: 218, height: 23 }],
    gap: 8,
    minInlineWidth: 84,
  })
  assert.equal(res.mode, 'inline')
  assert.equal(res.top, 2)
  assert.equal(res.height, 23)
  assert.equal(res.maxWidth, 132)
  assert.equal(res.right, 8)
}

// 2. 1-line long title -> inline on row 1 with tight maxWidth (presenter truncates, title intact)
{
  const res = computeInlinePresenterLayout({
    boxRect: { left: 8, right: 382, top: 596, bottom: 623 },
    padRight: 8,
    titleRect: { left: 16, right: 374, top: 598, bottom: 621 },
    lineRects: [{ left: 16, right: 273, top: 598, bottom: 621, width: 257, height: 23 }],
    gap: 8,
    minInlineWidth: 84,
  })
  assert.equal(res.mode, 'inline')
  assert.equal(res.maxWidth, 93)
}

// 3. 1-line packed title (< minInlineWidth left) -> stacked
{
  const res = computeInlinePresenterLayout({
    boxRect: { left: 8, right: 382, top: 596, bottom: 623 },
    padRight: 8,
    titleRect: { left: 16, right: 374, top: 598, bottom: 621 },
    lineRects: [{ left: 16, right: 323, top: 598, bottom: 621, width: 307, height: 23 }],
    gap: 8,
    minInlineWidth: 84,
  })
  assert.equal(res.mode, 'stacked')
}

// 4. 2-line title with room on row 2 (360px card) -> inline anchored to row 2
{
  const res = computeInlinePresenterLayout({
    boxRect: { left: 8, right: 352, top: 596, bottom: 646 },
    padRight: 8,
    titleRect: { left: 16, right: 344, top: 598, bottom: 644 },
    lineRects: [
      { left: 16, right: 339, top: 598, bottom: 621, width: 323, height: 23 },
      { left: 16, right: 130, top: 621, bottom: 644, width: 114, height: 23 },
    ],
    gap: 8,
    minInlineWidth: 84,
  })
  assert.equal(res.mode, 'inline')
  assert.equal(res.top, 25)
  assert.equal(res.height, 23)
  assert.equal(res.maxWidth, 206)
}

// 5. 2-line title where row 2 is also packed -> stacked
{
  const res = computeInlinePresenterLayout({
    boxRect: { left: 8, right: 352, top: 596, bottom: 646 },
    padRight: 8,
    titleRect: { left: 16, right: 344, top: 598, bottom: 644 },
    lineRects: [
      { left: 16, right: 339, top: 598, bottom: 621, width: 323, height: 23 },
      { left: 16, right: 290, top: 621, bottom: 644, width: 274, height: 23 },
    ],
    gap: 8,
    minInlineWidth: 84,
  })
  assert.equal(res.mode, 'stacked')
}

// 6. Clamped 3-line title (rect below titleRect.bottom) -> stacked
{
  const res = computeInlinePresenterLayout({
    boxRect: { left: 8, right: 352, top: 596, bottom: 646 },
    padRight: 8,
    titleRect: { left: 16, right: 344, top: 598, bottom: 644 },
    lineRects: [
      { left: 16, right: 339, top: 598, bottom: 621, width: 323, height: 23 },
      { left: 16, right: 335, top: 621, bottom: 644, width: 319, height: 23 },
      { left: 16, right: 120, top: 644, bottom: 667, width: 104, height: 23 },
    ],
    gap: 8,
    minInlineWidth: 84,
  })
  assert.equal(res.mode, 'stacked')
}

// 7. Empty rects -> stacked
{
  const res = computeInlinePresenterLayout({
    boxRect: { left: 0, right: 360, top: 0, bottom: 24 },
    titleRect: { left: 0, right: 360, top: 0, bottom: 24 },
    lineRects: [],
  })
  assert.equal(res.mode, 'stacked')
}

console.log('titleRowLayout tests passed')
