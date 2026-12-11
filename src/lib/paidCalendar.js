// Paid Stripe tickets -> My Calendar (part 1, user OK 2026-12-11 1:46 PM ET). When the buyer comes back from Stripe to
// /t/<view>?paid=1, the ticket page already polls the existing `view` action (sync=1 asks Stripe itself while the seat is
// pending). Once that view says the ticket is PAID, the event is saved to My Calendar through savedStore, the same store the
// reserve flow uses. ?paid=1 alone never saves anything. The live checkout, success/cancel URLs and the webhook are untouched.
//
// Add-only: an event already in My Calendar is left alone (never toggled off), including one the server-side save (part 2,
// user_calendar_entries) already added: savedStore.attach loads those rows before this runs, and the store keeps ids in a Set.
import { savedStore } from './savedStore.js'

export const PAID_POLL_MS = 2000
export const PAID_WAIT_MS = 20000   // give up quietly if the payment is still not confirmed after ~20 s

// What the ticket view says about a return from checkout: 'paid' | 'pending' | 'unpaid'
export function paidState(view) {
  if (!view) return 'unpaid'
  const s = view.status
  if (s === 'paid') return 'paid'
  if (s === 'pending') return 'pending'
  return 'unpaid'
}

export function viewEventId(view) {
  return view?.event?.id || view?.seat?.event?.id || ''
}

// Only a paid return saves: ?paid=1 AND the view reports paid AND we know the event.
export function shouldSavePaid(search, view) {
  const paidParam = new URLSearchParams(search || '').get('paid') === '1'
  return paidParam && paidState(view) === 'paid' && !!viewEventId(view)
}

// Wait until the saved-events store has loaded (signed in: the account's user_calendar_entries), so "already saved" is known.
export function whenStoreReady(store = savedStore, timeoutMs = 8000) {
  if (store.get().ready) return Promise.resolve(true)
  return new Promise((resolve) => {
    const t = setTimeout(() => { off(); resolve(false) }, timeoutMs)
    const off = store.subscribe(() => { if (store.get().ready) { clearTimeout(t); off(); resolve(true) } })
  })
}

let chain = Promise.resolve()
// Add the event to My Calendar if it is not there. Never removes. Calls are queued so two at once cannot toggle twice.
export function ensureSaved(client, eventId, store = savedStore) {
  const run = async () => {
    if (!eventId) return { saved: false, already: false, error: null }
    await whenStoreReady(store)
    if (store.get().ids.has(eventId)) return { saved: true, already: true, error: null }
    const r = await store.toggle(client, eventId)
    return { saved: !!r.saved, already: false, error: r.error || null }
  }
  const p = chain.then(run, run)
  chain = p.catch(() => {})
  return p
}
