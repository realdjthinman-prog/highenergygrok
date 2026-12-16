// Edit loads the per-tier quantities the same way wherever it is opened (feed / ☰ menu, My events, admin "All events").
//
// After ticketing step 12 the quantities live in the private column events.ticket_tier_quantities. My events reads it through
// my_events() and the admin "All events" list through admin_list_events, so those rows carry the key. The feed and the ☰ menu open
// Edit with the PUBLIC event row, which never has it, so after step 12 their quantity boxes would show empty.
//
// loadEditTierQuantities(ev): the event as Edit should open it.
//   * the row already carries ticket_tier_quantities (My events / admin list, or after a save) -> unchanged, no request.
//   * otherwise the signed-in user's own rows from my_events() (owner only: my_events() filters owner_id = auth.uid()).
//   * not among them (an admin editing someone else's event, or an owner past my_events()'s 200 rows) -> the existing
//     GET /api/rsvp/tier-stock?event_id=… (owner or admin, checked by he_can_manage), whose per-tier quantity is the stored limit.
//   * nothing found / not allowed / offline -> unchanged (the boxes then use the tier's own quantity, as before step 12).
// The ticket total (rsvp_capacity) rides along the same way: my_events() / the admin list carry it, tier-stock answers { capacity }.
import { supabase } from './supabase.js'

// A row Edit can open as is: it carries the tier quantities AND the ticket total (rsvp_capacity: host-only since oversell.sql, so a public row never has it).
export const hasTierQuantities = (ev) => !!ev && typeof ev === 'object' && Object.prototype.hasOwnProperty.call(ev, 'ticket_tier_quantities') && Object.prototype.hasOwnProperty.call(ev, 'rsvp_capacity')

// tier-stock answer { tiers: [{ id, quantity }] } -> { "<tier id>": n } with only the tiers that have a limit (null = no limit).
export function quantitiesFromStock(stock) {
  const out = {}
  for (const t of Array.isArray(stock?.tiers) ? stock.tiers : []) {
    const id = typeof t?.id === 'string' ? t.id.trim() : ''
    const n = Number(t?.quantity)
    if (id && t?.quantity != null && Number.isFinite(n) && n > 0) out[id] = n
  }
  return out
}

async function myEventsRows() {
  const { data, error } = await supabase.rpc('my_events')
  return error ? null : data
}

async function tierStock(eventId) {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  if (!token) return null
  const res = await fetch(`/api/rsvp/tier-stock?event_id=${encodeURIComponent(eventId)}`, { headers: { authorization: `Bearer ${token}` } })
  if (!res.ok) return null
  return res.json().catch(() => null)
}

export async function loadEditTierQuantities(ev, deps = {}) {
  if (!ev?.id || hasTierQuantities(ev)) return ev
  const mine = deps.myEvents || myEventsRows
  const stock = deps.tierStock || tierStock
  try {
    const rows = await mine()
    const row = (Array.isArray(rows) ? rows : []).find(r => r && r.id === ev.id)
    if (row && hasTierQuantities(row)) return { ...ev, ticket_tier_quantities: row.ticket_tier_quantities ?? null, rsvp_capacity: row.rsvp_capacity ?? null }
  } catch { /* fall through to tier-stock */ }
  try {
    const s = await stock(ev.id)
    if (s && Array.isArray(s.tiers)) return { ...ev, ticket_tier_quantities: quantitiesFromStock(s), rsvp_capacity: s.capacity ?? null }
  } catch { /* keep the public row */ }
  return ev
}
