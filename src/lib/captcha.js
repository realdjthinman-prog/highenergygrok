// Cloudflare Turnstile loader (browser only). The pure helpers (captchaEnabled, captchaOptions, the messages) live in authCore.js.
// The script is added once, on demand, and only when a site key is set, so a site without VITE_TURNSTILE_SITE_KEY never talks to Cloudflare.
export const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

let loading = null
export function loadTurnstile(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return Promise.reject(new Error('no window'))
  if (win.turnstile) return Promise.resolve(win.turnstile)
  if (loading) return loading
  loading = new Promise((resolve, reject) => {
    const s = win.document.createElement('script')
    s.src = TURNSTILE_SCRIPT; s.async = true; s.defer = true
    s.onload = () => (win.turnstile ? resolve(win.turnstile) : (loading = null, reject(new Error('turnstile missing'))))
    s.onerror = () => { loading = null; s.remove(); reject(new Error('turnstile blocked')) }
    win.document.head.appendChild(s)
  })
  return loading
}
