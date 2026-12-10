import { useSyncExternalStore } from 'react'

// The event on screen in the events swiper, plus the function that opens its Edit sheet, so the ☰ menu
// (rendered by the app shell, outside the swiper) can offer "Edit event" for the event in view. Null on other pages.
let state = { ev: null, openEdit: null }
const subs = new Set()
export function setCurrentEvent(ev, openEdit) {
  if (state.ev === ev && state.openEdit === openEdit) return
  state = { ev: ev || null, openEdit: openEdit || null }
  subs.forEach(f => f())
}
const subscribe = (f) => { subs.add(f); return () => subs.delete(f) }
export const useCurrentEvent = () => useSyncExternalStore(subscribe, () => state, () => state)
