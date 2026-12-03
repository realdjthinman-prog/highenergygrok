// Follow entertainers.
//
// Data model (rebuild): an event's `performers` column is an array of names (strings) or {id?, name} objects.
// There are no accounts yet, so a follow is a small record stored in localStorage:
//     { key, name, id?, followedAt }
// `key` is the normalized name (see normalizeName) so "DJ Pressure", "Dj pressure" and "Pressure" match.
//
// Mirrors the original app, where `user_subscriptions(subscriber_id, subscribed_to_id)` links a user to an
// entertainer/promoter profile. Moving to Supabase later = implement the same 5 methods of `adapter` against a
// table like entertainer_follows(user_id, entertainer_key, entertainer_name, entertainer_id, created_at);
// every component goes through useFollows(), so none of them need to change.
import { useMemo, useSyncExternalStore } from 'react'

const STORAGE_KEY = 'he-follows-v1'
const PREFIXES = /^(dj|mc|deejay|selecta|the)\s+/

export function normalizeName(name) {
  let s = String(name ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const stripped = s.replace(PREFIXES, '')
  if (stripped) s = stripped
  return s.replace(/\s+/g, '') // "Sound Station" == "Soundstation"
}

// Entertainers on an event as [{ key, name, id? }], de-duplicated.
export function entertainersOf(ev) {
  const raw = ev?.performers ?? ev?.entertainers
  const out = []
  const seen = new Set()
  for (const p of Array.isArray(raw) ? raw : []) {
    const name = String(typeof p === 'string' ? p : p?.name ?? '').trim()
    const key = normalizeName(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({ key, name, ...(p && typeof p === 'object' && p.id ? { id: p.id } : {}) })
  }
  return out
}

// Entertainers on this event that the user follows. `keys` is a Set of follow keys.
export const followedOn = (ev, keys) => entertainersOf(ev).filter(e => keys.has(e.key))

// Next live/upcoming event for one entertainer; falls back to their most recent past one.
// `events` must already be in chronological order. Returns { event, past } or null.
export function nextEventFor(key, events, statusOf, now = new Date()) {
  let last = null
  for (const ev of events) {
    if (!entertainersOf(ev).some(e => e.key === key)) continue
    if (statusOf(ev, now) !== 'past') return { event: ev, past: false }
    last = ev
  }
  return last ? { event: last, past: true } : null
}

// Index of the next event after `from` (wrapping) that is live/upcoming and features a followed entertainer.
export function nextFollowedIndex(events, keys, from, statusOf, now = new Date()) {
  const hits = []
  events.forEach((ev, i) => { if (statusOf(ev, now) !== 'past' && followedOn(ev, keys).length) hits.push(i) })
  if (!hits.length) return -1
  return hits.find(i => i > from) ?? hits[0]
}

// ---- storage adapter (swap for Supabase later) -------------------------------------------------------------
const memory = { value: null }
const adapter = {
  load() {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : memory.value
      const data = raw ? JSON.parse(raw) : null
      return Array.isArray(data?.items) ? data.items.filter(i => i && i.key && i.name) : []
    } catch { return [] }
  },
  save(items) {
    const raw = JSON.stringify({ v: 1, items })
    try { typeof localStorage !== 'undefined' ? localStorage.setItem(STORAGE_KEY, raw) : (memory.value = raw) }
    catch { memory.value = raw } // private mode / quota: keep for this session
  },
}

let items = adapter.load()
const subs = new Set()
function commit(next) {
  items = next
  adapter.save(items)
  subs.forEach(fn => fn())
}

export const followStore = {
  list: () => items,
  has: (key) => items.some(i => i.key === key),
  followMany(list) {
    const have = new Set(items.map(i => i.key))
    const add = list.filter(e => e.key && !have.has(e.key)).map(e => ({ key: e.key, name: e.name, ...(e.id ? { id: e.id } : {}), followedAt: Date.now() }))
    if (add.length) commit([...items, ...add])
    return add.length
  },
  follow(e) { return followStore.followMany([e]) },
  unfollowMany(keys) {
    const drop = new Set(keys)
    const next = items.filter(i => !drop.has(i.key))
    if (next.length !== items.length) commit(next)
    return items.length
  },
  unfollow(key) { return followStore.unfollowMany([key]) },
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
  _reset() { items = []; adapter.save(items); memory.value = null },
  _reload() { items = adapter.load(); subs.forEach(fn => fn()) },
}

if (typeof window !== 'undefined') {
  // Another tab changed the list.
  window.addEventListener('storage', (e) => { if (e.key === STORAGE_KEY) followStore._reload() })
}

const EMPTY = []
export function useFollows() {
  const list = useSyncExternalStore(followStore.subscribe, followStore.list, () => EMPTY)
  return useMemo(() => {
    const keys = new Set(list.map(i => i.key))
    return {
      items: list,
      keys,
      has: (key) => keys.has(key),
      follow: followStore.follow,
      unfollow: followStore.unfollow,
      followMany: followStore.followMany,
      unfollowMany: followStore.unfollowMany,
    }
  }, [list])
}
