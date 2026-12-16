// Quiet service-worker updates: a new version applies itself, but never on top of something the person is in the
// middle of (Create event, Edit event, a flyer upload, a checkout). Pure logic here (tested in updateGuard.test.mjs);
// the browser wiring is in components/UpdateToast.jsx and lib/useUpdateHold.js.

// Routes where a reload could interrupt a flow even with no typed field (camera scanning, payment / claim steps).
const HOLD_ROUTES = [/^\/door(\/|$)/, /^\/reserve\//, /^\/pay\//, /^\/claim\//, /^\/reset-password(\/|$)/]

export const LAUNCH_WINDOW_MS = 10_000      // right after opening, before the person starts doing anything
export const RELOAD_GUARD_MS = 60_000       // at most one automatic reload a minute (no reload loops)
export const LONG_HOLD_MS = 30 * 60_000     // held this long behind a form: offer the manual Reload toast
export const CHECK_EVERY_MS = 30 * 60_000   // look for a new version this often while open
export const CHECK_THROTTLE_MS = 60_000     // and on every return to the tab, at most once a minute

export function routeHolds(pathname = '') {
  return HOLD_ROUTES.some((re) => re.test(pathname))
}

// holds: active useUpdateHold() count; dirtyFields: edited form fields still on screen with something in them.
export function isBusy({ holds = 0, dirtyFields = 0, pathname = '', outbound = false } = {}) {
  return holds > 0 || dirtyFields > 0 || outbound || routeHolds(pathname)
}

// A share sheet / WhatsApp / another app was just opened from a tap: no reload while it is up or for a while after,
// so coming back (or cancelling) always lands on the same page.
export const OUTBOUND_HOLD_MS = 30_000
let outboundAt = 0
let outboundOpen = 0
export function noteOutbound(now = Date.now()) { outboundAt = now }
export function outboundStart(now = Date.now()) { outboundOpen++; outboundAt = now; return () => { outboundOpen = Math.max(0, outboundOpen - 1); outboundAt = Date.now() } }
export function outboundRecent(now = Date.now()) { return outboundOpen > 0 || (!!outboundAt && now - outboundAt < OUTBOUND_HOLD_MS) }

// reason: 'launch' | 'route' | 'visible' | 'hidden' | 'released'. Never while hidden: iOS may have a share sheet or another
// app over the page, and a reload under it is what people see as a crash.
export function shouldApply({ needRefresh, reason, sinceLoadMs = 0, busy, lastAutoReloadAt = 0, now = Date.now() }) {
  if (!needRefresh) return 'no'
  if (lastAutoReloadAt && now - lastAutoReloadAt < RELOAD_GUARD_MS) return 'guarded'
  if (reason === 'hidden') return 'wait'
  if (busy) return 'hold'
  if (reason === 'launch' && sinceLoadMs > LAUNCH_WINDOW_MS) return 'wait'
  return 'apply'
}

// Show the manual toast only when the quiet path cannot finish: held behind a form for a long time, or an
// automatic reload just happened and the new version is still waiting (so we never loop).
export function showToast({ needRefresh, heldSince = 0, guarded = false, dismissed = false, now = Date.now() }) {
  if (!needRefresh || dismissed) return false
  if (guarded) return true
  return !!heldSince && now - heldSince >= LONG_HOLD_MS
}

// A field counts as dirty while it is still on screen and holds something (typed text, a picked file, a tick).
// Search boxes never hold an update.
export function fieldIgnored(el) {
  if (!el || !el.tagName) return true
  const tag = el.tagName.toLowerCase()
  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && !el.isContentEditable) return true
  if (tag === 'input' && ['search', 'button', 'submit', 'reset', 'hidden', 'range', 'color'].includes((el.type || '').toLowerCase())) return true
  if (el.closest && el.closest('[role="search"],[data-update-ok]')) return true
  return false
}

export function fieldDirty(el) {
  if (!el || el.isConnected === false) return false
  const type = (el.type || '').toLowerCase()
  if (type === 'file') return !!(el.files && el.files.length)
  if (type === 'checkbox' || type === 'radio') return true
  if (el.isContentEditable) return !!(el.textContent || '').trim()
  return String(el.value ?? '').trim() !== ''
}

// Edited fields, kept until they leave the screen (the form closed, was saved, or the person navigated away).
export function createFieldTracker() {
  const fields = new Set()
  return {
    touch(el) { if (!fieldIgnored(el)) fields.add(el) },
    count() {
      let n = 0
      for (const el of fields) {
        if (el.isConnected === false) { fields.delete(el); continue }
        if (fieldDirty(el)) n++
      }
      return n
    },
    size: () => fields.size,
  }
}

// Holds from components (Create / Edit). A tiny store so UpdateToast can retry the moment the last hold goes away.
export function createHoldStore() {
  let holds = 0
  const subs = new Set()
  return {
    add() { holds++; return () => { holds = Math.max(0, holds - 1); subs.forEach((f) => f(holds)) } },
    count: () => holds,
    subscribe(f) { subs.add(f); return () => subs.delete(f) },
  }
}

export const holdStore = createHoldStore()
export const fieldTracker = createFieldTracker()

const RELOAD_KEY = 'he-sw-auto-reload'
export function lastAutoReload(storage) {
  try { return Number(storage?.getItem(RELOAD_KEY)) || 0 } catch { return 0 }
}
export function markAutoReload(storage, now = Date.now()) {
  try { storage?.setItem(RELOAD_KEY, String(now)) } catch { /* private mode: the guard just does not persist */ }
}
