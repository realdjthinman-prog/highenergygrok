// Follow entertainers, venues and promoters.
//
// Data model: a follow is { kind, key, name, id?, followedAt }. `kind` is entertainer | venue | promoter
// (missing kind = entertainer, so older device lists still work). `key` is normalizeName() of the shown name.
//
// Signed out: the list lives on this device (localStorage 'he-follows-v1').
// Signed in: public.user_follows (own rows only). Device follows are pushed up once, then cleared, like calendar saves.
// Table missing or denied: stays on the device (mode 'local') so follow still works. No follower counts anywhere.
// Never send user_id on write: it defaults to auth.uid(), and RLS refuses any other value.
import { useMemo, useSyncExternalStore } from 'react'
import { normalizeName, entertainersOf } from './entertainers.js'
import { kindOf, itemKey, toPush, loadFollows, upsertFollows, deleteFollow, missingFollowsTable } from './followRemote.js'
import { CAT_FOLLOW_KINDS } from './categoryFollow.js'

export { normalizeName, entertainersOf }

const STORAGE_KEY = 'he-follows-v1'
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


function asItem(e, kind = 'entertainer') {
  return { kind, key: e.key, name: e.name, ...(e.id ? { id: e.id } : {}), followedAt: e.followedAt || Date.now() }
}
function readItems() {
  return adapter.load().map(i => ({ ...i, kind: kindOf(i) })).filter(i => i.key && i.name)
}

let items = readItems()
let mode = 'local'
let client = null
let uid = null
let attachSeq = 0
const subs = new Set()
function commit(next, { persist = true } = {}) {
  items = next
  if (persist && mode === 'local') adapter.save(items)
  subs.forEach(fn => fn())
}
function ofKind(kind) { return items.filter(i => kindOf(i) === kind) }
function writeRemote(fn) {
  if (mode !== 'remote' || !client) return
  fn().then(({ error } = {}) => {
    if (!error) return
    if (missingFollowsTable(error)) { mode = 'local'; adapter.save(items) }
  }, () => {})
}

export const followStore = {
  list: () => ofKind('entertainer'),
  all: () => items,
  mode: () => mode,
  has: (key, kind = 'entertainer') => items.some(i => kindOf(i) === kind && i.key === key),
  followMany(list, kind = 'entertainer') {
    const have = new Set(ofKind(kind).map(i => i.key))
    const add = list.filter(e => e.key && !have.has(e.key)).map(e => asItem(e, kind))
    if (add.length) { commit([...items, ...add]); writeRemote(() => upsertFollows(client, add)) }
    return add.length
  },
  follow(e, kind = 'entertainer') { return followStore.followMany([e], kind) },
  unfollowMany(keys, kind = 'entertainer') {
    const drop = new Set(keys)
    const removed = items.filter(i => kindOf(i) === kind && drop.has(i.key))
    const next = items.filter(i => !(kindOf(i) === kind && drop.has(i.key)))
    if (next.length !== items.length) {
      commit(next)
      for (const i of removed) writeRemote(() => deleteFollow(client, kind, i.key))
    }
    return items.length
  },
  unfollow(key, kind = 'entertainer') { return followStore.unfollowMany([key], kind) },
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
  // Called by the app shell whenever the signed-in user changes. ?rolesMock=1 keeps the device list (fake uid).
  async attach(sb, userId) {
    const seq = ++attachSeq
    const local = readItems()
    const mock = typeof window !== 'undefined' && /[?&]rolesMock=1\b/.test(window.location.search)
    if (!userId || mock) { client = null; uid = null; mode = 'local'; commit(local); return }
    client = sb; uid = userId
    const { items: remote, error } = await loadFollows(sb)
    if (seq !== attachSeq) return
    if (error) { mode = 'local'; client = null; commit(local); return }
    const push = toPush(local, remote)
    let merged = remote
    if (push.length) {
      const r = await upsertFollows(sb, push)
      if (seq !== attachSeq) return
      if (r.error) { mode = 'local'; client = missingFollowsTable(r.error) ? null : sb; commit(local); return }
      const have = new Set(remote.map(itemKey))
      merged = [...remote, ...push.filter(i => !have.has(itemKey(i)))]
    }
    try { typeof localStorage !== 'undefined' && localStorage.removeItem(STORAGE_KEY) } catch { /* private mode */ }
    mode = 'remote'
    commit(merged, { persist: false })
  },
  _reset() { attachSeq++; items = []; mode = 'local'; client = null; uid = null; adapter.save(items); memory.value = null },
  _reload() { items = readItems(); subs.forEach(fn => fn()) },
}

if (typeof window !== 'undefined') {
  // Another tab changed the list.
  window.addEventListener('storage', (e) => { if (e.key === STORAGE_KEY && mode === 'local') followStore._reload() })
}

const EMPTY = []
export function useFollows() {
  const list = useSyncExternalStore(followStore.subscribe, followStore.all, () => EMPTY)
  return useMemo(() => {
    const entertainers = list.filter(i => kindOf(i) === 'entertainer')
    const keys = new Set(entertainers.map(i => i.key))
    const venues = new Set(list.filter(i => kindOf(i) === 'venue').map(i => i.key))
    const promoters = new Set(list.filter(i => kindOf(i) === 'promoter').map(i => i.key))
    // category follows: { genre: Set(keys), occasion, event_type, theme } and the items themselves (profile list)
    const cats = Object.fromEntries(CAT_FOLLOW_KINDS.map(k => [k, new Set(list.filter(i => kindOf(i) === k).map(i => i.key))]))
    const catItems = list.filter(i => CAT_FOLLOW_KINDS.includes(kindOf(i)))
    return {
      items: entertainers,
      keys,
      venues,
      promoters,
      cats,
      catItems,
      has: (key, kind = 'entertainer') => (cats[kind] || (kind === 'venue' ? venues : kind === 'promoter' ? promoters : keys)).has(key),
      follow: followStore.follow,
      unfollow: followStore.unfollow,
      followMany: followStore.followMany,
      unfollowMany: followStore.unfollowMany,
    }
  }, [list])
}
