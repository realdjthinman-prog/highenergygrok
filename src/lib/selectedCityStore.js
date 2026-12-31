import { eventCities, parseCityParam } from './categoryLanding.js'

export const CITY_STORAGE_KEY = 'he_landing_city_v1'
export const DEFAULT_CITY = 'Detroit'

// The city used to live in sessionStorage under this key. It now lives in localStorage under the same key so every
// tab shares it; a value already saved for the session is migrated on first read.
export function createCityStore(getWindow = () => (typeof window !== 'undefined' ? window : null), loadEvents = async () => {
  const { loadCalendarEvents } = await import('./events.js')
  const r = await loadCalendarEvents()
  return r.events || []
}) {
  let initialized = false
  let current = DEFAULT_CITY
  let memoryOnly = false
  let revision = 0
  const listeners = new Set()

  const storage = (name) => {
    try { return getWindow()?.[name] || null } catch { return null }
  }
  const get = (name) => {
    try { return storage(name)?.getItem(CITY_STORAGE_KEY) || null } catch { return null }
  }
  const read = () => get('localStorage') || (memoryOnly ? current : null) || get('sessionStorage') || DEFAULT_CITY

  function init() {
    if (initialized) return
    initialized = true
    const local = get('localStorage')
    const legacy = get('sessionStorage')
    if (local) current = local
    else if (legacy) current = legacy
    if (legacy) {
      try {
        const ls = storage('localStorage')
        if (ls) {
          if (!local) ls.setItem(CITY_STORAGE_KEY, legacy)
          storage('sessionStorage')?.removeItem(CITY_STORAGE_KEY)
        }
      } catch { /* keep the legacy value for this session */ }
    }
  }

  const emit = () => { for (const fn of [...listeners]) fn() }

  function onStorage(e) {
    if (e.key !== CITY_STORAGE_KEY && e.key !== null) return
    if (e.storageArea && e.storageArea !== storage('localStorage')) return
    memoryOnly = false
    revision += 1
    const next = (e.key === null ? null : e.newValue) || DEFAULT_CITY
    if (next !== current) {
      current = next
      emit()
    }
  }

  // Only a choice the user actually saved; null when the public picker is just showing its Detroit default.
  function savedChoice() {
    init()
    if (memoryOnly) return current
    return get('localStorage') || get('sessionStorage') || null
  }

  function getSnapshot() {
    init()
    return current
  }

  function set(next) {
    init()
    if (typeof next !== 'string' || !next) return
    revision += 1
    const changed = current !== next
    current = next
    try {
      const ls = storage('localStorage')
      if (!ls) throw new Error('no localStorage')
      ls.setItem(CITY_STORAGE_KEY, next)
      memoryOnly = false
      try { storage('sessionStorage')?.removeItem(CITY_STORAGE_KEY) } catch { /* ignore */ }
    } catch {
      memoryOnly = true
      try { storage('sessionStorage')?.setItem(CITY_STORAGE_KEY, next) } catch { /* keep in memory */ }
    }
    if (changed) emit()
  }

  function subscribe(fn) {
    init()
    const win = getWindow()
    if (!listeners.size && win) win.addEventListener('storage', onStorage)
    listeners.add(fn)
    // Catch changes made in another tab while nothing on this page was listening.
    if (!memoryOnly) {
      const saved = get('localStorage')
      if (saved && saved !== current) { current = saved; emit() }
    }
    return () => {
      listeners.delete(fn)
      if (!listeners.size && win) win.removeEventListener('storage', onStorage)
    }
  }

  // Applies ?city= and removes only that parameter, keeping the router state, other parameters and the hash.
  // Returns the search the router should now use when a parameter was consumed, otherwise null.
  function consumeUrl(search) {
    const win = getWindow()
    if (!win) return null
    const actual = search ?? win.location.search
    const params = new URLSearchParams(actual)
    if (!params.has('city')) return null
    init()
    const value = params.get('city')
    const city = parseCityParam(value)
    params.delete('city')
    const rest = params.toString()
    const nextSearch = rest ? '?' + rest : ''

    const here = new URLSearchParams(win.location.search)
    if (here.has('city')) {
      here.delete('city')
      const q = here.toString()
      try {
        win.history.replaceState(win.history.state, '', win.location.pathname + (q ? '?' + q : '') + win.location.hash)
      } catch { /* the city still applies */ }
    }

    if (city) {
      set(city)
    } else if (value && value.trim()) {
      // A newer city may exist only because a flyer named it. Check the events before ignoring it.
      const mine = ++revision
      Promise.resolve().then(loadEvents).then((events) => {
        if (mine !== revision) return
        const found = parseCityParam(value, eventCities(events))
        if (found) set(found)
      }).catch(() => {})
    }
    return nextSearch
  }

  function invalidatePending() { revision += 1 }

  return { getSnapshot, savedChoice, set, subscribe, consumeUrl, invalidatePending, read }
}

export const cityStore = createCityStore()
