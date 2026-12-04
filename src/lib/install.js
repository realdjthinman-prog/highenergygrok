// "Add to Home Screen" support.
//  - Chrome/Edge/Android fire `beforeinstallprompt`; we keep the event and trigger it from our own button.
//  - iOS Safari has no install API, so we show a how-to instead.
// Imported from main.jsx so the event is captured even before any component mounts.
import { useSyncExternalStore } from 'react'

let deferred = null
let installed = false
const listeners = new Set()
const emit = () => { snapshot = compute(); listeners.forEach(l => l()) }

export const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true)

const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent : '')
export const isIOS = () => /iphone|ipad|ipod/i.test(ua()) || (/macintosh/i.test(ua()) && navigator.maxTouchPoints > 1)
// iOS only offers "Add to Home Screen" from Safari itself, not from in-app browsers or other iOS browsers' share sheets reliably.
const isIOSSafari = () => isIOS() && /safari/i.test(ua()) && !/crios|fxios|edgios|instagram|fban|fbav/i.test(ua())

function compute() {
  if (installed || isStandalone()) return 'installed'
  if (deferred) return 'prompt'
  if (isIOSSafari()) return 'ios'
  return 'none'
}
let snapshot = 'none'

if (typeof window !== 'undefined') {
  snapshot = compute()
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; emit() })
  window.addEventListener('appinstalled', () => { installed = true; deferred = null; emit() })
}

export function useInstallState() {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb) },
    () => snapshot,
    () => 'none'
  )
}

export async function promptInstall() {
  if (!deferred) return false
  deferred.prompt()
  const { outcome } = await deferred.userChoice
  deferred = null
  emit()
  return outcome === 'accepted'
}

// Dismissal is remembered for 30 days.
const KEY = 'he-install-dismissed'
export const installDismissed = () => {
  try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < 30 * 864e5 } catch { return false }
}
export const dismissInstall = () => { try { localStorage.setItem(KEY, String(Date.now())) } catch { /* private mode */ } }
