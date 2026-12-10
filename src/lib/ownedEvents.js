import { useSyncExternalStore } from 'react'
import { supabase } from './supabase'

// "Which events are mine?" events.owner_id is private (the database no longer shows who owns an event to anyone but the owner and
// admins), so the browser asks once per sign-in: my_event_ids() -> a Set of event ids, kept here and read through useOwnedIds().
// Pure helpers (eventPerms.isOwnEvent) take that Set as an optional argument; they still honour ev.owner_id when a row carries it (the My events screen does).

const NONE = new Set()
let owned = NONE
let forUser = null
let inflight = null
const listeners = new Set()
const emit = () => listeners.forEach(l => l())

/** Reload the set for the current session (cheap: one RPC). Call after posting an event. Never throws. */
export async function refreshOwnedIds() {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    const uid = session?.user?.id || null
    if (!uid) { if (owned !== NONE) { owned = NONE; forUser = null; emit() } return owned }
    if (inflight) return inflight
    inflight = (async () => {
      const { data, error } = await supabase.rpc('my_event_ids')
      if (error || !Array.isArray(data)) return owned // keep what we had (e.g. the SQL is not live yet)
      const next = new Set(data.map(x => (typeof x === 'string' ? x : x?.my_event_ids)).filter(Boolean))
      const same = next.size === owned.size && [...next].every(id => owned.has(id))
      if (!same || forUser !== uid) { owned = next; forUser = uid; emit() }
      return owned
    })().finally(() => { inflight = null })
    return inflight
  } catch { return owned }
}

export const getOwnedIds = () => owned
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l) }
/** React hook: the Set of the signed-in user's event ids (empty when signed out). */
export const useOwnedIds = () => useSyncExternalStore(subscribe, getOwnedIds, () => NONE)
