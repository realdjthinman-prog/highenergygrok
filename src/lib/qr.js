import qrcode from 'qrcode-generator'

// A QR code as one SVG path (no image files, no network): { size, d } with a 4-module quiet zone around it.
// Error correction M; the ticket link is short, so this is a small code that scans from a screenshot.
export function qrPath(text, margin = 4) {
  const qr = qrcode(0, 'M')
  qr.addData(String(text))
  qr.make()
  const n = qr.getModuleCount()
  let d = ''
  for (let r = 0; r < n; r++) {
    let c = 0
    while (c < n) {
      if (!qr.isDark(r, c)) { c++; continue }
      let e = c
      while (e < n && qr.isDark(r, e)) e++
      d += `M${c + margin} ${r + margin}h${e - c}v1h-${e - c}z`
      c = e
    }
  }
  return { size: n + margin * 2, d }
}
