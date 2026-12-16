import { useMemo } from 'react'
import { qrPath } from '../lib/qr'

// White tile + dark modules so any phone camera can read it, whatever the page theme.
// bolt: the live ticket's look (user 2026-12-16: "just use a lighting bolt in the center"): error correction H, the centre modules cleared
// and a small black badge with a gold bolt drawn there. Every other QR (door pairing, share, pay links) stays plain.
export const BOLT_CLEAR = 0.22
export default function QrCode({ text, label = 'QR code', className = 'h-48 w-48', bolt = false }) {
  const q = useMemo(() => { try { return qrPath(text, 4, bolt ? { ecl: 'H', clear: BOLT_CLEAR } : {}) } catch { return null } }, [text, bolt])
  if (!q) return null
  const h = q.hole
  return (
    <svg viewBox={`0 0 ${q.size} ${q.size}`} role="img" aria-label={label} className={`${className} rounded-lg bg-white`} shapeRendering="crispEdges" data-testid="qr" data-bolt={h ? '1' : undefined}>
      <rect width={q.size} height={q.size} fill="#fff" />
      <path d={q.d} fill="#000" />
      {h && (
        <g shapeRendering="geometricPrecision" data-testid="qr-bolt">
          <rect x={h.x + 0.6} y={h.y + 0.6} width={h.s - 1.2} height={h.s - 1.2} rx={(h.s - 1.2) * 0.24} fill="#0b0b0b" />
          <path transform={`translate(${h.x + h.s * 0.2} ${h.y + h.s * 0.2}) scale(${(h.s * 0.6) / 24})`} d="M14 1 3.5 13.6h6.9L8.8 23 20.5 9.9h-7z" fill="#ECAE13" />
        </g>
      )}
    </svg>
  )
}
