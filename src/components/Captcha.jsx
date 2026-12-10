import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { loadTurnstile } from '../lib/captcha'

// The site key is public (it ships in the page). Unset = no widget, no script, auth works as before.
export const TURNSTILE_SITE_KEY = String(import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim()

// Cloudflare Turnstile widget. Mostly invisible ("interaction-only": it only shows itself when Cloudflare wants a click).
//   onToken(token)  the one-time token when the check passes, '' when it expires or errors
//   onError()       the script could not load (ad blocker, offline)
//   ref.reset()     call after a failed attempt: tokens are single use, so the next try needs a fresh one
const Captcha = forwardRef(function Captcha({ siteKey, onToken, onError }, ref) {
  const box = useRef(null)
  const wid = useRef(null)
  const cb = useRef({ onToken, onError })
  cb.current = { onToken, onError }

  useImperativeHandle(ref, () => ({
    reset() {
      cb.current.onToken('')
      try { if (wid.current != null) window.turnstile?.reset(wid.current) } catch { /* widget already gone */ }
    },
  }), [])

  useEffect(() => {
    let dead = false
    loadTurnstile().then(ts => {
      if (dead || !box.current) return
      wid.current = ts.render(box.current, {
        sitekey: siteKey, theme: 'dark', appearance: 'interaction-only',
        callback: (t) => cb.current.onToken(t),
        'expired-callback': () => cb.current.onToken(''),
        'error-callback': () => cb.current.onToken(''),
      })
    }).catch(() => { if (!dead) cb.current.onError?.() })
    return () => {
      dead = true
      try { if (wid.current != null) window.turnstile?.remove(wid.current) } catch { /* ignore */ }
      wid.current = null
    }
  }, [siteKey])

  return <div ref={box} className="flex justify-center" data-testid="captcha" />
})

export default Captcha
