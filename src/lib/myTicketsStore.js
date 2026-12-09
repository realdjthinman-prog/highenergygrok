// The signed-in account's reservations, shared by the card's Reserve pill (booked look) and the reserve sheet ("you hold N").
// One /api/rsvp/mine call per sign-in; the reserve sheet adds each new ticket locally, so no refetch is needed after reserving.
import { useEffect, useSyncExternalStore } from 'react'
import { getMine } from './rsvpApi'

let state = { uid: null, list: [], ready: false }
const subs = new Set()
const set = (patch) => { state = { ...state, ...patch }; subs.forEach(fn => fn()) }
let seq = 0

export const myTicketsStore = {
  get: () => state,
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
  async attach(uid, { force = false } = {}) {
    if (uid === state.uid && state.ready && !force) return
    const n = ++seq
    if (!uid) { set({ uid: null, list: [], ready: true }); return }
    if (!(force && uid === state.uid)) set({ uid, list: [], ready: false })
    try {
      const r = await getMine()
      if (n === seq) set({ list: Array.isArray(r?.reservations) ? r.reservations : [], ready: true })
    } catch { if (n === seq) set({ ready: true }) }
  },
  // a reservation just made on this device (shape of an /api/rsvp/mine row)
  add(row) { if (row?.token) set({ list: [row, ...state.list.filter(r => r.token !== row.token)] }) },
}

// -> the account's reservations (loads them once per sign-in)
export function useMyTickets(uid) {
  useEffect(() => { myTicketsStore.attach(uid || null) }, [uid])
  return useSyncExternalStore(myTicketsStore.subscribe, myTicketsStore.get, myTicketsStore.get)
}
