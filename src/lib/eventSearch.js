import { useSyncExternalStore } from 'react'

// The events search lives in the top bar but filters the page below it, so the two share this tiny store.
let state = { open: false, query: '', chip: null }
const subs = new Set()
const emit = () => subs.forEach(f => f())
const set = (next) => { if (next.open !== state.open || next.query !== state.query || next.chip !== state.chip) { state = next; emit() } }

export const getSearch = () => state
export const openSearch = () => set({ ...state, open: true })
export const setQuery = (query) => set({ ...state, query: String(query ?? '') })
// One quick date chip at a time (tonight / weekend / week / nextweek). Tapping the active one clears it.
export const toggleChip = (id) => set({ ...state, chip: state.chip === id ? null : id })
// Closing leaves search and clears the filter and the date chip, so the list is never filtered by a field you cannot see.
export const closeSearch = () => set({ open: false, query: '', chip: null })
export const subscribeSearch = (f) => { subs.add(f); return () => subs.delete(f) }
export const useEventSearch = () => useSyncExternalStore(subscribeSearch, getSearch, getSearch)
