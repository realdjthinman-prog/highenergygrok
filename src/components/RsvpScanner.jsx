import { useEffect, useRef, useState } from 'react'

// Camera QR scan with the browser's built-in BarcodeDetector (Chrome / Android, recent Safari). No library. Where it is missing the
// caller shows the code box instead (see canScan). onCode(text) gets each new code once; the caller closes the scanner when done.
export const canScan = () => typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia

export default function RsvpScanner({ onCode, onClose }) {
  const video = useRef(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let stream, raf, stopped = false, last = '', lastAt = 0
    async function start() {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (stopped) { stream.getTracks().forEach(t => t.stop()); return }
        video.current.srcObject = stream
        await video.current.play()
        const tick = async () => {
          if (stopped) return
          try {
            const codes = await detector.detect(video.current)
            const v = codes[0]?.rawValue
            const now = Date.now()
            if (v && (v !== last || now - lastAt > 4000)) { last = v; lastAt = now; onCode(v) }
          } catch { /* a frame that cannot be read: try the next one */ }
          raf = requestAnimationFrame(tick)
        }
        tick()
      } catch { setError('Camera not available. Use the code box instead.') }
    }
    start()
    return () => { stopped = true; cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()) }
  }, [onCode])
  return (
    <div className="space-y-2" data-testid="rsvp-scanner">
      {error ? <p className="text-sm text-red-400" role="alert">{error}</p> : <video ref={video} playsInline muted className="aspect-square w-full rounded-control bg-black object-cover" />}
      <button type="button" onClick={onClose} className="touch w-full rounded-control bg-raised px-3 text-sm">Stop scanning</button>
    </div>
  )
}
