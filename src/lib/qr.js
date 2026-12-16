import qrcode from 'qrcode-generator'

// A QR code as one SVG path (no image files, no network): { size, d, n, hole } with a 4-module quiet zone around it.
// Error correction M by default; the ticket link is short, so this is a small code that scans from a screenshot.
// opts.ecl: 'L' | 'M' | 'Q' | 'H'. opts.clear: leave a k x k square of modules empty in the middle (for a badge; use with 'H' only).
// hole = { x, y, s } in the SVG's units (quiet zone included), or null.
export function qrPath(text, margin = 4, { ecl = 'M', clear = 0 } = {}) {
  const qr = qrcode(0, ecl)
  qr.addData(String(text))
  qr.make()
  const n = qr.getModuleCount()
  const k = clear > 0 ? centerClear(n, clear) : 0
  const lo = Math.floor((n - k) / 2), hi = lo + k
  const cut = (r, c) => k > 0 && r >= lo && r < hi && c >= lo && c < hi
  let d = ''
  for (let r = 0; r < n; r++) {
    let c = 0
    while (c < n) {
      if (!qr.isDark(r, c) || cut(r, c)) { c++; continue }
      let e = c
      while (e < n && qr.isDark(r, e) && !cut(r, e)) e++
      d += `M${c + margin} ${r + margin}h${e - c}v1h-${e - c}z`
      c = e
    }
  }
  return { size: n + margin * 2, d, n, hole: k > 0 ? { x: lo + margin, y: lo + margin, s: k } : null }
}

// The side (in modules) of the centre square to clear: about frac of the code's width, odd/even like n so it sits exactly in the middle.
// 0.22 of a 41-module code (ticket links at level H) = 9 x 9 = under 5% of the modules, well inside H's ~30% recovery.
export function centerClear(n, frac = 0.22) {
  let k = Math.max(3, Math.round(n * frac))
  if ((n - k) % 2) k++
  return Math.min(k, n - 16)   // never reaches the three finder patterns
}
