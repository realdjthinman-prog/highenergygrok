// The browser side of api/rsvp/[action].js. Guests need no account; the admin calls send the signed-in user's access token.
import { supabase } from './supabase'

export class RsvpError extends Error {
  constructor(code, message, status) { super(message || code); this.code = code; this.status = status }
}

async function accessToken() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token || ''
}

export async function call(action, { method = 'GET', query = '', body, auth = false } = {}) {
  const headers = { 'content-type': 'application/json' }
  if (auth) headers.authorization = `Bearer ${await accessToken()}`
  let res
  try {
    res = await fetch(`/api/rsvp/${action}${query}`, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body || {}) } : {}) })
  } catch (e) { throw new RsvpError('network', 'Could not reach the server. Check your connection and try again.', 0) }
  const j = await res.json().catch(() => null)
  if (!res.ok) throw new RsvpError(j?.error || 'error', j?.message, res.status)
  return j
}

export const reserve = (b) => call('reserve', { method: 'POST', body: b, auth: true })   // needs a signed-in account
export const getMine = () => call('mine', { auth: true })
export const getTicket = (token) => call('ticket', { query: `?token=${encodeURIComponent(token)}` })
export const getGuests = (eventId) => call('guests', { query: `?event_id=${encodeURIComponent(eventId)}`, auth: true })
export const checkIn = (token, { undo = false, eventId } = {}) => call('checkin', { method: 'POST', body: { token, undo, ...(eventId ? { event_id: eventId } : {}) }, auth: true })
// paid tickets (Stripe Checkout; card data stays on Stripe's page)
export const getPayConfig = () => call('config')
export const startCheckout = (b) => call('checkout', { method: 'POST', body: b, auth: true })   // -> { url, token }
export const cancelCheckout = (token) => call('cancel', { method: 'POST', body: { token }, auth: true })
export const syncTicket = (token) => call('ticket', { query: `?token=${encodeURIComponent(token)}&sync=1` })
export const setSellTickets = (eventId, on) => call('sell', { method: 'POST', body: { event_id: eventId, on }, auth: true })
export const getOrders = (eventId) => call('orders', { query: `?event_id=${encodeURIComponent(eventId)}`, auth: true })
export const refundTicket = (token) => call('refund', { method: 'POST', body: { token }, auth: true })
