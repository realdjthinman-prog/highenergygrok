import { useSyncExternalStore } from 'react'

// The events search lives in the top bar but filters the page below it, so the two share this tiny store.
// `results`: phones only. Submitting the search hides the search bar and shows the matches in a bottom sheet (SearchResultsSheet).
let state = { open: false, query: '', chip: null, results: false }
const subs = new Set()
const emit = () => subs.forEach(f => f())
const set = (next) => { if (next.open !== state.open || next.query !== state.query || next.chip !== state.chip || next.results !== state.results) { state = next; emit() } }

export const getSearch = () => state
export const openSearch = () => set({ ...state, open: true, results: false })
// Search submitted on a phone: the bar goes away (open: false), the query stays, the results sheet opens.
export const showResults = () => set({ ...state, open: false, results: !!state.query.trim() })
export const setQuery = (query) => set({ ...state, query: String(query ?? '') })
// One quick date chip at a time (tonight / weekend / week / nextweek). Tapping the active one clears it.
export const toggleChip = (id) => set({ ...state, chip: state.chip === id ? null : id })
// Closing leaves search and clears the filter and the date chip, so the list is never filtered by a field you cannot see.
export const closeSearch = () => set({ open: false, query: '', chip: null, results: false })
export const subscribeSearch = (f) => { subs.add(f); return () => subs.delete(f) }
export const useEventSearch = () => useSyncExternalStore(subscribeSearch, getSearch, getSearch)
