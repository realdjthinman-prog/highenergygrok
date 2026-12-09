import { useEffect, useRef, useState } from 'react'

// Camera QR scan. Uses the browser's built-in BarcodeDetector where it exists (Chrome / Android); everywhere else, including iPhone
// Safari, it reads the video frames with jsQR (loaded only when the scanner opens). Rear camera, inline playback (iOS needs playsinline).
// onCode(text) gets each new code once; the caller closes the scanner when done. The code is only READ here: whether it is valid is
// decided by the server (the check-in endpoint).
export const canScan = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

const SCAN_EVERY_MS = 180
const MAX_SIDE = 640   // downscale frames before decoding: faster, and plenty for a QR code

// bare: just the camera (the door screen draws its own frame and has no Stop button); paused: keep the camera, report nothing.
export default function RsvpScanner({ onCode, onClose, bare = false, paused = false, className = '' }) {
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const video = useRef(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let stream, raf, timer, stopped = false, last = '', lastAt = 0
    const report = (v) => {
      const now = Date.now()
      if (pausedRef.current) return
      if (v && (v !== last || now - lastAt > 4000)) { last = v; lastAt = now; onCode(v) }
    }
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (stopped) { stream.getTracks().forEach(t => t.stop()); return }
        const v = video.current
        v.setAttribute('playsinline', 'true')
        v.srcObject = stream
        await v.play()
        let detector = null
        if ('BarcodeDetector' in window) { try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }) } catch { detector = null } }
        let jsQR = null
        if (!detector) jsQR = (await import('jsqr')).default
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        const tick = async () => {
          if (stopped) return
          try {
            if (v.readyState >= 2 && v.videoWidth) {
              if (detector) {
                const codes = await detector.detect(v)
                report(codes[0]?.rawValue)
              } else {
                const scale = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight))
                canvas.width = Math.round(v.videoWidth * scale); canvas.height = Math.round(v.videoHeight * scale)
                ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
                const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
                report(jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data)
              }
            }
          } catch { /* a frame that cannot be read: try the next one */ }
          if (!stopped) timer = setTimeout(() => { raf = requestAnimationFrame(tick) }, detector ? 0 : SCAN_EVERY_MS)
        }
        tick()
      } catch { setError('Camera not available. Use the code box instead.') }
    }
    start()
    return () => { stopped = true; cancelAnimationFrame(raf); clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()) }
  }, [onCode])
  if (bare) {
    return error ? <p className="absolute inset-x-3 bottom-3 text-center text-[11px] leading-snug text-white/40" role="alert">Camera off · use the code box</p>
      : <video ref={video} playsInline muted autoPlay className={`h-full w-full object-cover ${className}`} data-testid="rsvp-scanner" />
  }
  return (
    <div className="space-y-2" data-testid="rsvp-scanner">
      {error ? <p className="text-sm text-red-400" role="alert">{error}</p> : <video ref={video} playsInline muted autoPlay className="aspect-square w-full rounded-control bg-black object-cover" />}
      <button type="button" onClick={onClose} className="touch w-full rounded-control bg-raised px-3 text-sm">Stop scanning</button>
    </div>
  )
}
