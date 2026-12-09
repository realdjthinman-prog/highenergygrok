import { useEffect, useState } from 'react'
import { getQuote } from './ticketApi'
import { payAtDoorQuote } from './ticketEngine'

// Is this seat's event reserve-only (card checkout off, "pay at the door")? The seat's own flag wins when the server sends one
// (`pay_at_door`, or event.sell_tickets); otherwise the public `quote` for its event answers, once per event per page load.
// Only an unpaid reserved seat asks. Unknown / failed = false, so the usual Pay button stays (the server still decides).
const cache = new Map()   // event_id -> Promise<boolean>
const askDoor = (eventId) => {
  if (!cache.has(eventId)) cache.set(eventId, getQuote(eventId).then(payAtDoorQuote, () => { cache.delete(eventId); return false }))
  return cache.get(eventId)
}
export function usePayAtDoor(seat) {
  const known = seat?.pay_at_door === true || seat?.event?.sell_tickets === false
  const eventId = seat?.event?.id || null
  const ask = !known && seat?.status === 'reserved' && !!eventId
  const [door, setDoor] = useState(false)
  useEffect(() => {
    if (!ask) return undefined
    let live = true
    askDoor(eventId).then(d => { if (live) setDoor(d) })
    return () => { live = false }
  }, [ask, eventId])
  return known || (ask && door)
}
// the seat as the UI should show it
export const withDoor = (seat, door) => (door && seat && seat.pay_at_door !== true ? { ...seat, pay_at_door: true } : seat)
