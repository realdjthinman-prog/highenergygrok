import { fullErrorText } from './tierStock.js'
// The ONE module the ticket screens talk to: the browser side of the ticketing engine in api/rsvp/[action].js.
// Contract: docs/ticketing/API_CONTRACT.md on feat/ticketing-engine (Code Guardian, v1 @ 34d7ed8). Every action name, body and response
// shape below is taken from it; if the contract changes, change it HERE only.
//
// Modes:
//   - live:  VITE_TICKET_ENGINE=1 at build time (set once Code Guardian's SQL 01-06 and the actions are deployed).
//   - stub:  dev server only (`npm run dev`), opt in with ?tixStub=1 (kept for the tab in sessionStorage). Answers from an in-memory
//            fixture (ticketStub.js) shaped exactly like the contract, for the screenshots and local work. Never in a production build.
//   - off:   neither. The new screens stay out of the event card / My Tickets / menu, and the legacy RSVP flow (rsvpApi.js) runs as today.
// Until the engine is deployed, a call to a new action answers 404 "unknown action"; that becomes TicketError('engine_pending').
import { supabase } from './supabase'

export class TicketError extends Error {
  constructor(code, message, status, body) { super(message || code); this.code = code; this.status = status; this.body = body }
}

const DEV = !!import.meta.env?.DEV
const search = typeof window !== 'undefined' ? window.location.search : ''
function stubWanted() {
  if (!DEV) return false
  try {
    if (/[?&]tixStub=1\b/.test(search)) { sessionStorage.setItem('he-tix-stub', '1'); return true }
    if (/[?&]tixStub=0\b/.test(search)) { sessionStorage.removeItem('he-tix-stub'); return false }
    return sessionStorage.getItem('he-tix-stub') === '1'
  } catch { return false }
}
export const STUB = stubWanted()
export const LIVE = import.meta.env?.VITE_TICKET_ENGINE === '1'
// true when the new ticket screens should replace the legacy ones (event card picker, My Tickets, Pay links menu entry)
export const engineOn = () => STUB || LIVE

let stubMod = null
const stub = async () => (stubMod ||= (await import('./ticketStub.js')).createStub())

async function accessToken() {
  try { const { data } = await supabase.auth.getSession(); return data?.session?.access_token || '' } catch { return '' }
}

// Door-link phone mode (/d/<token>, api/_lib/doorLinks.js): every call carries "x-door: 1" and the httpOnly he_door cookie (the browser
// adds it; this code never sees it) and NEVER the account's Bearer, even when this browser is also signed in.
let doorMode = false
export const setDoorMode = (on) => { doorMode = !!on }
export const DOOR_SIGNED_OUT = 'he-door-signed-out'

// one call. auth: send the Bearer when signed in. access: the guest pay-link access key (X-Ticket-Access).
async function call(action, { method = 'GET', query = {}, body, auth = true, access = '' } = {}) {
  if (STUB) return (await stub()).handle(action, { method, query, body, access, door: doorMode })
  const headers = { 'content-type': 'application/json' }
  if (doorMode) headers['x-door'] = '1'
  else if (auth) { const t = await accessToken(); if (t) headers.authorization = `Bearer ${t}` }
  if (access) headers['x-ticket-access'] = access
  const qs = Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
  let res
  try {
    res = await fetch(`/api/rsvp/${action}${qs ? `?${qs}` : ''}`, { method, headers, credentials: 'same-origin', ...(method === 'POST' ? { body: JSON.stringify(body || {}) } : {}) })
  } catch { throw new TicketError('network', 'Could not reach the server. Check your connection and try again.', 0) }
  const j = await res.json().catch(() => null)
  if (res.status === 404 && j?.message === 'unknown action') throw new TicketError('engine_pending', 'Tickets are being upgraded. Try again soon.', 404, j)
  if (res.status === 401 && j?.error === 'door_signed_out' && typeof window !== 'undefined') window.dispatchEvent(new Event(DOOR_SIGNED_OUT))
  if (!res.ok) throw new TicketError(j?.error || 'error', j?.message, res.status, j)
  return j
}
const idem = () => (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`)

// ── guests: booking and paying (§6.2-6.4) ──
export const getQuote = (eventId) => call('quote', { query: { event_id: eventId }, auth: true })
// items: [{ tier_id, qty }]; mode 'pay' | 'reserve'. -> { order_id, seats, total_due_cents, checkout_url, ticket_path }
// attr (optional): Meta Pixel attribution from src/lib/metaPixel.js beginCheckout(); undefined when the Pixel is off (then nothing extra is sent)
export const book = ({ eventId, mode, items, name, email, attr }) => call('book', { method: 'POST', body: { event_id: eventId, mode, items, name, email, idempotency_key: idem(), ...(attr ? { attr } : {}) } })
// guest checkout: a signed-out guest pays for tickets with a name and an email (no account). -> { order_id, checkout_url, amount_cents, ticket_path }
export const guestBook = ({ eventId, items, attr }) => call('guest-book', { method: 'POST', auth: false, body: { event_id: eventId, items, idempotency_key: idem(), ...(attr ? { attr } : {}) } })
// short guest checkout: after payment, the paid ticket page asks the holder (access key) whether the order still has no email
export const guestAfter = (viewId, access) => call('guest-after', { query: { view_id: viewId }, auth: false, access })
export const guestEmail = (viewId, email, access) => call('guest-email', { method: 'POST', auth: false, access, body: { view_id: viewId, email } })
// on-site Stripe Elements payment for event tickets (works signed-out or signed-in; no email/phone before paying)
export const createTicketIntent = ({ eventId, items, attr }) => call('tkt-intent', { method: 'POST', auth: true, body: { event_id: eventId, items, idempotency_key: idem(), ...(attr ? { attr } : {}) } })
export const confirmTicketIntent = ({ viewId, paymentIntent, access = '' }) => call('tkt-confirm', { method: 'POST', auth: true, access, body: { view_id: viewId, payment_intent: paymentIntent } })
export const sendGuestReceipt = ({ viewId, channel, email, phone, access = '' }) => call('guest-receipt', { method: 'POST', auth: true, access, body: { view_id: viewId, channel, ...(email ? { email } : {}), ...(phone ? { phone } : {}) } })
export const paySeats = (seatIds, attr) => call('pay', { method: 'POST', body: { seat_ids: seatIds, idempotency_key: idem(), ...(attr ? { attr } : {}) } })
export const cancelHold = (body) => call('cancel', { method: 'POST', body })
// Cancel unpaid seats (reserved / pending / free; §6.4a, v1.1): they become void and the spots go back on sale. Shown only when
// seat.actions.cancel is set. Errors: 409 already_paid / not_cancelable / event_ended, 403, 404. A pay-link guest sends the access key.
export const cancelSeats = (seatIds, { access = '' } = {}) => call('cancel-seat', { method: 'POST', body: { seat_ids: seatIds }, access })
// ── holder views (§6.5-6.7) ──
export const getMine = (when) => call('mine', { query: { when } })
// The ticket sheet opens on the last quote for this event straight away (prefetched when the event card shows its Tickets / Booked
// pill, or kept from the last open) and refreshes it in the background; the server re-checks every amount and the stock on book.
const QUOTE_TTL_MS = 60_000
const quotes = new Map()   // event id -> { at, p, value }
export function prefetchQuote(eventId, { maxAge = QUOTE_TTL_MS } = {}) {
  if (!eventId) return Promise.resolve(null)
  const hit = quotes.get(eventId)
  if (hit && Date.now() - hit.at < maxAge) return hit.p
  const entry = { at: Date.now(), value: null }
  entry.p = getQuote(eventId).then((v) => { entry.value = v; return v }, (e) => { if (quotes.get(eventId) === entry) quotes.delete(eventId); throw e })
  entry.p.catch(() => {})
  quotes.set(eventId, entry)
  return entry.p
}
export const cachedQuote = (eventId) => quotes.get(eventId)?.value || null
export function rememberQuote(eventId, value) { if (eventId && value) quotes.set(eventId, { at: Date.now(), value, p: Promise.resolve(value) }) }
// code-key for several QR tiles at once: tiles that mount together (My Tickets, the ticket sheet) share ONE request.
const keyBatches = new Map()   // access -> { ids, p }
export function batchCodeKeys(seatId, { access = '', waitMs = 15 } = {}) {
  let b = keyBatches.get(access)
  if (!b) {
    b = { ids: new Set() }
    b.p = new Promise((r) => setTimeout(r, waitMs)).then(() => { keyBatches.delete(access); return getCodeKeys([...b.ids].slice(0, 50), { access }) })
    keyBatches.set(access, b)
  }
  b.ids.add(seatId)
  return b.p
}
export const getView = (viewId, { sync = false, access = '' } = {}) => call('view', { query: { view_id: viewId, sync: sync ? 1 : '' }, access })
export const getGroup = (token, { sync = false } = {}) => call('group', { auth: false, query: { token, sync: sync ? 1 : '' } })
export const getCodeKeys = (seatIds, { access = '' } = {}) => call('code-key', { method: 'POST', body: seatIds ? { seat_ids: seatIds } : {}, access, auth: !access })
// ── transfer (§6.13-6.15) ──
export const transferSeat = (seatId, recipientName) => call('transfer', { method: 'POST', body: { seat_id: seatId, ...(recipientName ? { recipient_name: recipientName } : {}) } })
export const revokeSeat = (seatId) => call('revoke', { method: 'POST', body: { seat_id: seatId } })
export const claimPreview = (token) => call('claim', { query: { token }, auth: false })
// name (optional, v1.1): the new holder's name on the ticket ("Kim M."); without it the seat shows "Guest"
export const claimSeat = (token, name) => call('claim', { method: 'POST', body: { token, agreement_accepted: true, ...(name ? { name } : {}) } })
// ── door (§6.8-6.12, 6.16) ──
export const scan = ({ qr, eventId, linkId }) => call('scan', { method: 'POST', body: { qr, ...(eventId ? { event_id: eventId } : { link_id: linkId }) } })
export const admit = ({ scanId, seatId, count }) => call('admit', { method: 'POST', body: { scan_id: scanId, ...(seatId ? { seat_id: seatId } : {}), ...(count != null ? { count } : {}), idempotency_key: idem() } })
export const refuse = (scanId) => call('refuse', { method: 'POST', body: { scan_id: scanId } })
export const collect = ({ seatId, scanId }) => call('collect', { method: 'POST', body: { seat_id: seatId, ...(scanId ? { scan_id: scanId } : {}), idempotency_key: idem() } })
// Offline manual admit (API_CONTRACT v1.2 §6.9): the same `admit` action with a seat_id and NO scan_id. Managers only.
// Body: { seat_id, offline: true, idempotency_key, at, event_id | link_id }. `idempotency_key` is fixed when the admit is queued, so a replay
// returns the first answer with `replayed: true` and counts once; the same key on another seat is 409 `conflict`. `at` (ms) is the tap time.
export const manualAdmit = ({ seatId, eventId, linkId, at, idempotencyKey }) => call('admit', { method: 'POST', body: {
  seat_id: seatId, offline: true, idempotency_key: idempotencyKey || `manual-${seatId}-${at}`, at,
  ...(eventId ? { event_id: eventId } : linkId ? { link_id: linkId } : {}),
} })
// groupScanId: undo a whole group check-in (every seat that group admit checked in)
export const undoEntry = (seatId, groupScanId = null) => call('undo', { method: 'POST', body: groupScanId ? { scan_id: groupScanId, group: true } : { seat_id: seatId } })
export const getDoorGuests = ({ eventId, linkId, q }) => call('guests', { query: { event_id: eventId, link_id: linkId, q } })
// ── admin (§6.18) ──
export const refundSeats = (seatIds, amountCents = null) => call('refund', { method: 'POST', body: { seat_ids: seatIds, amount_cents: amountCents, idempotency_key: idem() } })
// ── pay links (§6.20) ──
export const getLink = (slug) => call('link', { query: { slug }, auth: false })
export const payLink = ({ slug, qty, email, name, attr }) => call('link-pay', { method: 'POST', body: { slug, qty, email, name, idempotency_key: idem(), ...(attr ? { attr } : {}) }, auth: false })
export const createLink = (b) => call('link-create', { method: 'POST', body: b })
export const updateLink = (linkId, fields) => call('link-update', { method: 'POST', body: { link_id: linkId, ...fields } })
export const closeLink = (linkId, reopen = false) => call('link-close', { method: 'POST', body: { link_id: linkId, reopen } })
export const getMyLinks = () => call('link-mine')
export const getLinkPayments = (linkId) => call('link-payments', { query: { link_id: linkId } })

// ── door links (api/_lib/doorLinks.js): the host's "Door staff" sheet and the staff phone ──
const doorCtx = ({ eventId, linkId }) => (eventId ? { event_id: eventId } : { link_id: linkId })
export const getDoorLinks = (c) => call('door-links', { query: doorCtx(c) })
export const doorOpen = (c) => call('door-open', { method: 'POST', body: doorCtx(c) })
export const doorSet = (c, doorLinkId, allowCollect) => call('door-set', { method: 'POST', body: { ...doorCtx(c), door_link_id: doorLinkId, allow_collect: !!allowCollect } })
export const doorOff = (c, doorLinkId) => call('door-off', { method: 'POST', body: { ...doorCtx(c), door_link_id: doorLinkId } })
export const doorPhoneOff = (c, sessionId) => call('door-phone-off', { method: 'POST', body: { ...doorCtx(c), session_id: sessionId } })
// -> { sent, to: "j…@g…", expires_at }; the code itself only ever goes into the staffer's e-mail
export const doorSendCode = (c, doorLinkId, { email, name }) => call('door-send-code', { method: 'POST', body: { ...doorCtx(c), door_link_id: doorLinkId, email, name: name || undefined } })
export const getDoorActivity = (c) => call('door-activity', { query: doorCtx(c) })
export const doorPublic = (token) => call('door-public', { query: { token }, auth: false })
export const doorRedeem = (token, code) => call('door-redeem', { method: 'POST', body: { token, code }, auth: false })
export const doorWhoAmI = () => call('door-session')
export const doorSignOut = () => call('door-signout', { method: 'POST', body: {} })
// ── party requests (5+ guests): the guest asks, an admin sends a custom quote by hand (api/rsvp/[action].js, supabase/deploy/ticketing-engine/10_party_requests.sql) ──
export const partyRequest = ({ eventId, guests, note, name, email }) => call('party-request', { method: 'POST', body: { event_id: eventId, guests, note: note || undefined, name, email } })
export const listPartyRequests = (status) => call('party-requests', { query: { status } })
export const setPartyRequest = ({ id, status, adminNote }) => call('party-request-set', { method: 'POST', body: { id, status, admin_note: adminNote || undefined } })

// ── party packages (the Birthday Package; api/_lib/partyPackages.js, supabase/deploy/birthday-packages) ──
// partyPhoto: files [{ kind: 'orig' | 'thumb', contentType, size }] -> { files: [{ kind, key, uploadUrl, headers }] } (PUT each to uploadUrl with those headers)
export const partyPhoto = (files) => call('party-photo', { method: 'POST', body: { files } })
// b: { eventId, tierId, name, email, honoree_name, honoree_birthday, names, note, consent, photo: { key, thumb_key, name, mime, bytes, w, h }, attr, key }
// -> { party_id, order_id, checkout_url, package_path, total_due_cents, cutoff }. 'key' keeps one idempotency key across retries of the same form.
export const partyBook = ({ eventId, tierId, key, attr, ...b }) => call('party-book', { method: 'POST', body: { event_id: eventId, tier_id: tierId, ...b, idempotency_key: key || idem(), ...(attr ? { attr } : {}) } })
export const getMyPackages = () => call('party-mine')
export const getEventPackages = (eventId) => call('party-packages', { query: { event_id: eventId } })
export const partyPhotoUrl = (id, size = 'orig') => call('party-photo-url', { query: { id, size } })
export const partyFlyerSend = (id, flyerUrl) => call('party-stage', { method: 'POST', body: { id, op: 'flyer', flyer_url: flyerUrl } })
export const partyCancel = (id) => call('party-stage', { method: 'POST', body: { id, op: 'cancel' } })
export const partyDecide = (id, approve, note) => call('party-decide', { method: 'POST', body: { id, approve: approve === true, ...(note ? { note } : {}) } })
export const partyLabel = (id, seatNo, label) => call('party-label', { method: 'POST', body: { id, seat_no: seatNo, label } })
export const getPartyShare = (slug) => call('party-share', { query: { slug }, auth: false })

// ── promoter passes (api/_lib/passActions.js, supabase/deploy/promoter-passes) ──
export const getPassSettings = () => call('pass-settings')
export const setPassSettings = (b) => call('pass-settings', { method: 'POST', body: b })
// b: { eventId, kind: 'link' | 'bundle' | 'person', label, tierId, dueCents, qty, hold, slug, expiresAt, name, email } -> { pass, links[{ key, url, kind, token }], event, giveaway }
export const passCreate = ({ eventId, tierId, dueCents, expiresAt, ...b }) => call('pass-create', { method: 'POST', body: { event_id: eventId, tier_id: tierId || undefined, due_cents: dueCents, expires_at: expiresAt || undefined, ...b } })
export const getEventPasses = (eventId) => call('pass-event', { query: { event_id: eventId } })
export const getPassStats = (id) => call('pass-stats', { query: { id } })
export const passManage = (id, op, seatId) => call('pass-manage', { method: 'POST', body: { id, op, ...(seatId ? { seat_id: seatId } : {}) } })
export const passPartner = (key) => call('pass-partner', { method: 'POST', body: { key } })
export const getPassLink = (key) => call('pass-link', { query: { key } })
export const passClaim = ({ key, name, email }) => call('pass-claim', { method: 'POST', body: { key, name, email } })
export const passPay = ({ seatId, key }) => call('pass-pay', { method: 'POST', body: { seat_id: seatId, key } })
export const passConfirm = ({ seatId, paymentIntent }) => call('pass-confirm', { method: 'POST', body: { seat_id: seatId, payment_intent: paymentIntent } })
export const getMyPasses = () => call('pass-mine')
export const passSend = (seatId, recipientName) => call('pass-send', { method: 'POST', body: { seat_id: seatId, ...(recipientName ? { recipient_name: recipientName } : {}) } })
// set (or clear, with '') the optional recipient name on a pass link you made / manage -> { saved, recipient_name }
export const setShareName = (key, recipientName) => call('share-name', { method: 'POST', body: { key, recipient_name: recipientName || '' } })
export const passTakeback = (seatId) => call('pass-takeback', { method: 'POST', body: { seat_id: seatId } })
export const passKeep = ({ seatId, name, email }) => call('pass-keep', { method: 'POST', body: { seat_id: seatId, name, email } })

// Error -> the guest's words. The API's own message is plain text already; these cover the codes the screens branch on.
const TEXT = {
  network: 'No connection. Try again.', not_ready: 'Not switched on yet', over_limit: 'You already booked this package', payments_off: 'Birthday packages are not open for payment yet', gone: 'That photo was deleted', engine_pending: 'Tickets are being upgraded. Try again soon.', unpaid: 'Pay first to send',
  already_sent: 'Already sent once · can’t be sent again', already_paid: 'Already paid · ask the host for a refund', not_cancelable: 'This ticket can’t be cancelled', already_entered: 'Used for entry · can’t be sent', event_ended: 'Event ended',
  already_claimed: 'Already claimed', own_ticket: 'This is already your ticket', expired: 'This link expired', revoked: 'The sender took this ticket back',
  sold_out: 'Sold out', over_cap: 'That is over the giveaway limit for this event', not_paid: 'The payment did not go through. Try again', revoked: 'The sender took this pass back', tier_sold_out: 'That ticket just sold out. Pick another.', not_ready: 'Party requests aren’t on yet. Try again soon.', closed: 'This link is closed', over_limit: 'That’s more than the limit for one payer', over_cap: 'That’s over the $500 limit per payer',
  payments_off: 'Card payments aren’t on yet', reserve_off: 'Reserve isn’t on for this event', full: 'This event is full', rate_limited: 'Too many tries. Wait a minute.',
}
export const ticketErrorText = (e) => {
  // buyers never see a spots count: an older "Only N spots left" never shows its number
  if (e?.code === 'full') return fullErrorText(e.message)
  return e?.message && e.code !== 'network' && e.code !== 'error' ? e.message : TEXT[e?.code] || 'Something went wrong. Try again.'
}

// ── door charges: the door types an amount, shows a QR, the guest pays it on their own phone ──
export const createDoorCharge = ({ eventId, amountCents, people }) => call('door-charge-create', { method: 'POST', body: { event_id: eventId, amount_cents: amountCents, people } })
export const getDoorChargeStatus = (chargeId) => call('door-charge-status', { query: { charge_id: chargeId } })
export const cancelDoorCharge = (chargeId) => call('door-charge-cancel', { method: 'POST', body: { charge_id: chargeId } })
export const admitDoorCharge = (chargeId, count) => call('door-charge-admit', { method: 'POST', body: { charge_id: chargeId, ...(count != null ? { count } : {}) } })
export const getDoorCharge = (token) => call('charge', { query: { token }, auth: false })
export const startDoorChargeIntent = (token, access = '') => call('charge-intent', { method: 'POST', body: { token }, access })
