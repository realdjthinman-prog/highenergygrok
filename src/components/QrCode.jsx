import { useMemo } from 'react'
import { qrPath } from '../lib/qr'

// White tile + dark modules so any phone camera can read it, whatever the page theme.
export default function QrCode({ text, label = 'QR code', className = 'h-48 w-48' }) {
  const q = useMemo(() => { try { return qrPath(text) } catch { return null } }, [text])
  if (!q) return null
  return (
    <svg viewBox={`0 0 ${q.size} ${q.size}`} role="img" aria-label={label} className={`${className} rounded-lg bg-white`} shapeRendering="crispEdges" data-testid="qr">
      <rect width={q.size} height={q.size} fill="#fff" />
      <path d={q.d} fill="#000" />
    </svg>
  )
}
