import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useRegisterSW } from 'virtual:pwa-register/react'
import {
  shouldApply, showToast, isBusy, holdStore, fieldTracker, lastAutoReload, markAutoReload,
  CHECK_EVERY_MS, CHECK_THROTTLE_MS, LONG_HOLD_MS,
} from '../lib/updateGuard'

const loadedAt = Date.now()
const session = typeof window !== 'undefined' ? window.sessionStorage : undefined

// Field edits anywhere in the app mark that form as in progress until it leaves the screen.
if (typeof document !== 'undefined') {
  const touch = (e) => fieldTracker.touch(e.target)
  document.addEventListener('input', touch, true)
  document.addEventListener('change', touch, true)
}

// New versions download in the background and apply themselves quietly: right at launch, on a route change, or when
// the tab is hidden / shown again, but never while a form is in progress (Create / Edit event, flyer upload,
// checkout). Held updates apply as soon as the form is saved or left. The toast only shows as a fallback.
export default function UpdateToast() {
  const loc = useLocation()
  const lastCheck = useRef(0)
  const regRef = useRef(null)
  const [heldSince, setHeldSince] = useState(0)
  const [guarded, setGuarded] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [, setTick] = useState(0)

  const check = useCallback(() => {
    const r = regRef.current
    if (!r || r.installing || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
    if (Date.now() - lastCheck.current < CHECK_THROTTLE_MS) return
    lastCheck.current = Date.now()
    r.update().catch(() => {})
  }, [])

  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, r) {
      if (!r) return
      regRef.current = r
      lastCheck.current = Date.now() // registering just checked
      setInterval(() => { lastCheck.current = 0; check() }, CHECK_EVERY_MS)
    },
    onRegisterError: (e) => console.warn('Service worker registration failed', e),
  })

  const pathRef = useRef(loc.pathname)
  pathRef.current = loc.pathname

  const tryApply = useCallback((reason) => {
    const busy = isBusy({ holds: holdStore.count(), dirtyFields: fieldTracker.count(), pathname: pathRef.current })
    const verdict = shouldApply({ needRefresh, reason, sinceLoadMs: Date.now() - loadedAt, busy, lastAutoReloadAt: lastAutoReload(session) })
    if (verdict === 'apply') {
      markAutoReload(session)
      updateServiceWorker(true)
    } else if (verdict === 'hold') {
      setHeldSince((s) => s || Date.now())
    } else if (verdict === 'guarded') {
      setGuarded(true)
    }
  }, [needRefresh, updateServiceWorker])

  // a version found at launch (or by the periodic check)
  useEffect(() => { if (needRefresh) tryApply('launch') }, [needRefresh, tryApply])
  // route changes: leaving a form is the usual moment a held update goes in
  const firstRoute = useRef(true)
  useEffect(() => {
    if (firstRoute.current) { firstRoute.current = false; return }
    tryApply('route')
  }, [loc.key, tryApply])
  // the last Create / Edit hold released (saved or cancelled)
  useEffect(() => holdStore.subscribe((n) => { if (n === 0) setTimeout(() => tryApply('released'), 0) }), [tryApply])
  // back to the app: check for a new version (installed home-screen apps rarely reload), and apply a waiting one
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') check()
      tryApply(document.visibilityState === 'visible' ? 'visible' : 'hidden')
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [check, tryApply])
  // a long hold: re-render once it crosses the threshold so the fallback toast can show
  useEffect(() => {
    if (!heldSince || !needRefresh) return undefined
    const t = setTimeout(() => setTick((n) => n + 1), Math.max(0, heldSince + LONG_HOLD_MS - Date.now()) + 50)
    return () => clearTimeout(t)
  }, [heldSince, needRefresh])

  if (!showToast({ needRefresh, heldSince, guarded, dismissed })) return null
  return (
    <div className="fixed inset-x-3 z-50 animate-sheet-in bottom-[calc(var(--tabbar)+0.75rem)] md:bottom-4 md:left-auto md:right-4 md:w-96" role="status">
      <div className="flex items-center gap-3 rounded-card border border-white/15 bg-surface/95 p-3 pl-4 shadow-2xl backdrop-blur-xl">
        <p className="flex-1 text-sm">A new version is ready. It loads when you finish here.</p>
        <button type="button" onClick={() => { markAutoReload(session); updateServiceWorker(true) }} className="min-h-[44px] rounded-control bg-brand px-4 text-sm font-bold text-brand-fg">Reload</button>
        <button type="button" onClick={() => setDismissed(true)} className="touch rounded-full text-gray-400" aria-label="Later">✕</button>
      </div>
    </div>
  )
}
