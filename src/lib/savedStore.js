// One app-wide "saved events" store, shared by the card's Calendar pill and both calendars.
//   signed out           -> saves live on this device (localStorage 'he-saved-v1'), with a sign-in nudge
//   signed in            -> user_calendar_entries (RLS: own rows); device saves are pushed up once, then cleared
//   table missing/denied -> stays on the device (mode 'local') so the button still works
import { useSyncExternalStore } from 'react'
import { loadSavedIds, toggleSaved, saveMany, toPush, missingTable, withSaved } from './savedEvents.js'
import { trackAction } from './trackAction.js'

const KEY = 'he-saved-v1'
const memory = { raw: null }
function readLocal() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : memory.raw
    const data = raw ? JSON.parse(raw) : null
    return new Set(Array.isArray(data?.ids) ? data.ids.filter(x => typeof x === 'string') : [])
  } catch { return new Set() }
}
function writeLocal(ids) {
  const raw = JSON.stringify({ v: 1, ids: [...ids] })
  try { typeof localStorage !== 'undefined' ? localStorage.setItem(KEY, raw) : (memory.raw = raw) } catch { memory.raw = raw }
}

let state = { ids: readLocal(), mode: 'local', uid: null, ready: false, synced: 0 }
const subs = new Set()
const set = (patch) => { state = { ...state, ...patch }; subs.forEach(fn => fn()) }

let attachSeq = 0
export const savedStore = {
  get: () => state,
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
  // Called by the app shell whenever the signed-in user changes.
  async attach(client, uid) {
    const seq = ++attachSeq
    const local = readLocal()
    if (!uid) { set({ ids: local, mode: 'local', uid: null, ready: true }); return }
    set({ uid })
    const { ids: remote, error } = await loadSavedIds(client, uid)
    if (seq !== attachSeq) return
    if (error) { set({ ids: local, mode: 'local', ready: true, error: missingTable(error) ? 'missing' : 'error' }); return }
    const push = toPush(local, remote)
    let synced = 0
    if (push.length) {
      const r = await saveMany(client, uid, push)
      if (seq !== attachSeq) return
      if (!r.error) { synced = push.length; push.forEach(id => remote.add(id)); writeLocal(new Set()) }
    } else if (local.size) writeLocal(new Set())
    set({ ids: remote, mode: 'remote', ready: true, synced, error: null })
  },
  // Returns { saved, where: 'local' | 'remote', error }
  async toggle(client, eventId) {
    const was = state.ids.has(eventId)
    set({ ids: withSaved(state.ids, eventId, !was) })
    if (state.mode !== 'remote' || !state.uid) {
      writeLocal(state.ids)
      if (!was) trackAction('calendar_save', { eventId, channel: 'device' }, { client })   // counted once per save, never an un-save
      return { saved: !was, where: 'local', error: null }
    }
    const r = await toggleSaved(client, { userId: state.uid, eventId, saved: was })
    if (r.error) { set({ ids: withSaved(state.ids, eventId, was) }); return { saved: was, where: 'remote', error: r.error } }
    if (!was) trackAction('calendar_save', { eventId, channel: 'account' }, { client })
    return { saved: !was, where: 'remote', error: null }
  },
  _reset() { attachSeq++; memory.raw = null; try { localStorage.removeItem(KEY) } catch { /* none */ } state = { ids: new Set(), mode: 'local', uid: null, ready: false, synced: 0 } },
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === KEY && state.mode === 'local') set({ ids: readLocal() }) })
}

export function useSaved() {
  return useSyncExternalStore(savedStore.subscribe, savedStore.get, savedStore.get)
}
