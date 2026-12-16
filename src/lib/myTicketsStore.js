// The signed-in account's reservations, shared by the card's Reserve pill (booked look) and the reserve sheet ("you hold N").
// One /api/rsvp/mine call per sign-in; the reserve sheet adds each new ticket locally, so no refetch is needed after reserving.
import { useEffect, useSyncExternalStore } from 'react'
import { getMine } from './rsvpApi'
import { engineOn, getCodeKeys } from './ticketApi'
import { getKv, saveCodeKeys, seatKeyName } from './ticketKeys'

// mine: the whole /api/rsvp/mine answer (engine seats included), so the ticket sheet can show held tickets without its own call.
let state = { uid: null, list: [], ready: false, mine: null }
const subs = new Set()
const set = (patch) => { state = { ...state, ...patch }; subs.forEach(fn => fn()) }
let seq = 0

export const myTicketsStore = {
  get: () => state,
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
  async attach(uid, { force = false } = {}) {
    if (uid === state.uid && state.ready && !force) return
    const n = ++seq
    if (!uid) { set({ uid: null, list: [], ready: true, mine: null }); return }
    if (!(force && uid === state.uid)) set({ uid, list: [], ready: false, mine: null })
    try {
      const r = await getMine()
      if (n === seq) { set({ list: Array.isArray(r?.reservations) ? r.reservations : [], ready: true, mine: r || null }); warmQrKeys(r) }
    } catch { if (n === seq) set({ ready: true }) }
  },
  // a fresher /api/rsvp/mine answer from elsewhere (the ticket sheet's background refresh)
  setMine(uid, r) { if (uid && uid === state.uid && r) set({ mine: r, list: Array.isArray(r.reservations) ? r.reservations : state.list, ready: true }) },
  // a reservation just made on this device (shape of an /api/rsvp/mine row)
  add(row) { if (row?.token) set({ list: [row, ...state.list.filter(r => r.token !== row.token)] }) },
}

// -> the account's reservations (loads them once per sign-in)
export function useMyTickets(uid) {
  useEffect(() => { myTicketsStore.attach(uid || null) }, [uid])
  return useSyncExternalStore(myTicketsStore.subscribe, myTicketsStore.get, myTicketsStore.get)
}

// Live QR secrets for the upcoming tickets this account can show, fetched in ONE call right after sign-in / app open, so a ticket's QR
// draws at once from the device cache instead of waiting on its own code-key call when the ticket opens. Only seats with no saved key.
let warmed = ''
async function warmQrKeys(r) {
  try {
    if (!engineOn() || !Array.isArray(r?.seats)) return
    const ids = r.seats.filter(x => x?.seat_id && x.view_id && x.kind !== 'link' && x.list_state !== 'sent_out' && x.actions?.show_qr).map(x => x.seat_id)
    const sig = ids.join(',')
    if (!ids.length || sig === warmed) return
    warmed = sig
    const missing = []
    for (const id of ids) if (!(await getKv(seatKeyName(id)))) missing.push(id)
    if (missing.length) await saveCodeKeys(await getCodeKeys(missing.slice(0, 50)))
  } catch { /* the QR tile fetches its own key */ }
}
