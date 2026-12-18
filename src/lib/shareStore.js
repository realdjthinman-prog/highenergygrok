import { useSyncExternalStore, useEffect, useState, useCallback } from 'react'
import { toggleItem, moveItem, itemKey, SHARE_MAX_ITEMS } from './socialShare.js'
import { eventTitle } from './text.js'
import { formatDateRange } from './eventTime.js'
import { shareStatus, myShareConnections } from './socialShareApi.js'

// Share-out (users posting events to their OWN Instagram / Facebook) is hidden for everyone, admins included, until Meta App Review.
// Off: every entry point that keys off useShareStatus().enabled hides, ?share=1 doesn't reopen the sheet, and the sheet never renders.
// Flyer-import connections (connect_enabled) are untouched. Turn back on after App Review: set true here (or build with VITE_SHARE_OUT=1).
export const SHARE_OUT_UI_ENABLED = (() => {
  try { if (String(import.meta.env?.VITE_SHARE_OUT || '') === '1') return true } catch { /* no env */ }
  return false
})()

// One tiny app-wide store for "what am I sharing": the picked items (in pick order = carousel order), whether the
// selection mode is on, and whether the Share sheet is open. Kept in sessionStorage so the trip to Meta's dialog (Reconnect)
// and back doesn't lose the picks. Items carry just what the UI shows: { event_id, title, when, venue, flyer_url }.
const KEY = 'he-share-picks'
let state = { items: [], selecting: false, open: false, notice: '', returnError: '', returnConnected: 0 }
const subs = new Set()
try { const raw = sessionStorage.getItem(KEY); if (raw) { const items = JSON.parse(raw); if (Array.isArray(items)) state = { ...state, items: items.slice(0, SHARE_MAX_ITEMS) } } } catch { /* private mode / bad json */ }
function set(next) {
  state = { ...state, ...next }
  try { sessionStorage.setItem(KEY, JSON.stringify(state.items)) } catch { /* private mode */ }
  subs.forEach(fn => fn())
}
const get = () => state
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn) }
export const useShareSelection = () => useSyncExternalStore(subscribe, get, get)

export const shareSelection = {
  get,
  start(item) { set({ selecting: true, notice: '', ...(item ? { items: toggleItem(state.items, item).list } : {}) }) },
  stop() { set({ selecting: false, notice: '' }) },
  clear() { set({ items: [], selecting: false, open: false, notice: '' }) },
  toggle(item) { const r = toggleItem(state.items, item); set({ items: r.list, notice: r.blocked === 'max' ? `You can share up to ${SHARE_MAX_ITEMS} at a time.` : '' }); return r },
  remove(item) { set({ items: state.items.filter(x => itemKey(x) !== itemKey(item)) }) },
  move(from, to) { set({ items: moveItem(state.items, from, to) }) },
  setItems(items) { set({ items: items.slice(0, SHARE_MAX_ITEMS) }) },
  open(items) { set({ open: true, notice: '', ...(items ? { items: items.slice(0, SHARE_MAX_ITEMS) } : {}) }) },
  close() { set({ open: false }) },
  dismissNotice() { set({ notice: '' }) },
  setReturnError(code) { if (state.returnError !== code) set({ returnError: code || '' }) },
  setReturnConnected(n) { if (state.returnConnected !== n) set({ returnConnected: n || 0 }) },
}

// GET /status → { enabled } once per page. null while loading; off (or no backend yet) → hide every entry point.
let statusCache = null
const gate = (r) => (!r || SHARE_OUT_UI_ENABLED ? r : { ...r, enabled: false, dry_run: false })
export function useShareStatus(enabled = true) {
  const [s, setS] = useState(gate(statusCache))
  useEffect(() => {
    if (!enabled) return
    if (statusCache) { setS(gate(statusCache)); return }
    let live = true
    shareStatus().then(r => { if (!r?.unavailable) statusCache = r; if (live) setS(gate(r)) }, () => { if (live) setS({ enabled: false }) })
    return () => { live = false }
  }, [enabled])
  return s
}
// my_share_connections(): null while loading, [] after an error or none.
export function useShareConnections(enabled) {
  const [conns, setConns] = useState(null)
  const [error, setError] = useState('')
  const reload = useCallback(async () => {
    try { setConns(await myShareConnections()); setError('') } catch (e) { setError(e?.code || 'network'); setConns(c => c || []) }
  }, [])
  useEffect(() => { if (enabled) reload() }, [enabled, reload])
  return { conns, error, reload }
}

/** An events row → the pick the sheet shows (and the request sends only event_id). */
export const toShareItem = (ev) => ({ event_id: ev.id, title: eventTitle(ev), when: formatDateRange(ev), venue: ev.venue || '', flyer_url: ev.flyer_url || '' })
