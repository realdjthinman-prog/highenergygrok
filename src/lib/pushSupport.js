// Web push helpers (pure: no React, no Supabase) for follow alerts. The private half of this key pair lives only in the
// Supabase function secret VAPID_PRIVATE_KEY; VITE_VAPID_PUBLIC_KEY overrides the built-in public key if it is ever rotated.
export const DEFAULT_VAPID_PUBLIC_KEY = 'BF9BQGmxHkvn1DGJQjHS7fdLpSp2N5TnPiSmKfiOhP-Gye_jb9k6JzOC29vbE9nF-QffufLSAwukV2rgKObGwgU'
export const vapidPublicKey = (env = (typeof import.meta !== 'undefined' && import.meta.env) || {}) =>
  String(env.VITE_VAPID_PUBLIC_KEY || DEFAULT_VAPID_PUBLIC_KEY).trim()

// What the phone alerts switch can do on this device:
//   'available'   ask / subscribe
//   'denied'      the browser blocked notifications for the site (only the browser settings can undo it)
//   'ios-install' iPhone / iPad Safari: push works only from the Home Screen app (iOS 16.4+)
//   'unsupported' no service worker / Push API (old browser, in-app browser ...)
export function pushState({ hasServiceWorker, hasPushManager, hasNotification, isIOS, standalone, permission } = {}) {
  if (isIOS && !standalone) return 'ios-install'
  if (!hasServiceWorker || !hasPushManager || !hasNotification) return 'unsupported'
  if (permission === 'denied') return 'denied'
  return 'available'
}

export function urlBase64ToUint8Array(base64) {
  const s = String(base64 || '').replace(/-/g, '+').replace(/_/g, '/')
  const padded = s + '='.repeat((4 - (s.length % 4)) % 4)
  const bin = typeof atob === 'function' ? atob(padded) : Buffer.from(padded, 'base64').toString('binary')
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

// PushSubscription.toJSON() -> save_push_subscription() arguments (null when the browser gave us something unusable).
export function subscriptionArgs(json, userAgent = '') {
  const endpoint = String(json?.endpoint || '')
  const p256dh = String(json?.keys?.p256dh || '')
  const auth = String(json?.keys?.auth || '')
  if (!/^https:\/\//.test(endpoint) || !/^[A-Za-z0-9_-]{80,100}=*$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,32}=*$/.test(auth)) return null
  return { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_user_agent: String(userAgent || '').slice(0, 300) || null }
}

// The settings RPCs are missing until the follow-alerts SQL is applied: the section hides itself instead of erroring.
export const alertsNotReady = (error) => !!error && (
  error.code === 'PGRST202' || error.code === '42883' || /get_notification_settings|could not find the function/i.test(error.message || '')
)

export function settingsLine(s) {
  if (!s) return ''
  const on = [s.email_alerts && 'email', s.push_alerts && 'phone'].filter(Boolean)
  return on.length ? `Alerts on: ${on.join(' and ')}` : 'Only in the app'
}
