// Admin calls for personal profile invites (admins only, checked in the database by he_is_admin()).
// Database: supabase/migrations/20270125000000_profile_invites.sql (live on prod).
import { supabase } from './supabase'
import { loadEvents } from './events'
import { getEventPasses } from './ticketApi'

export const NYE_EVENT_ID = '552742ab-024b-4184-9423-0a79ceb35ddf'
export const INVITE_ORIGIN = 'https://highenergy.app'

const friendly = (err) => {
  const msg = String(err?.message || '')
  const detail = String(err?.details || err?.detail || '')
  if (detail === 'forbidden' || /Admins only/i.test(msg)) return 'Admins only.'
  if (err?.code === 'PGRST202' || err?.code === '42883') return 'Profile invites are not switched on in the database yet.'
  if (/^over_cap:/i.test(msg)) return 'Over the giveaway limit: ' + msg.replace(/^over_cap:\s*/i, '') + '. Nothing was saved. Turn off some free tickets or raise the limit in Promoter passes.'
  if (/^(full|sold_out|tier_sold_out):/i.test(msg)) return msg.replace(/^\w+:\s*/, '') + '. Nothing was saved.'
  if (/^validation:/i.test(msg)) return msg.replace(/^validation:\s*/i, '') + '. Nothing was saved.'
  if (detail === 'bad_phone' || detail === 'bad_name' || detail === 'bad_rows') return msg
  return msg || 'Could not save the invites'
}

export async function adminListProfileInvites() {
  const { data, error } = await supabase.rpc('admin_list_profile_invites')
  if (error) throw Object.assign(new Error(friendly(error)), { code: error.details || error.code })
  return Array.isArray(data) ? data : []
}

export async function adminUpsertProfileInvites(rows) {
  const { data, error } = await supabase.rpc('admin_upsert_profile_invites', { p_rows: rows })
  if (error) throw Object.assign(new Error(friendly(error)), { code: error.details || error.code })
  return Array.isArray(data) ? data : []
}

// Upcoming events on the site for the free-ticket dropdown, NYE Ball at Club Caribbean first.
export async function loadInviteEvents() {
  const r = await loadEvents()
  const list = (r?.events || []).filter((e) => e && e.id && e.title)
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Detroit' })
  const up = list.filter((e) => String(e.end_date || e.event_date || '') >= today || e.id === NYE_EVENT_ID)
  const seen = new Set()
  const out = []
  for (const e of up) { if (!seen.has(e.id)) { seen.add(e.id); out.push(e) } }
  out.sort((a, b) => (a.id === NYE_EVENT_ID ? -1 : b.id === NYE_EVENT_ID ? 1 : String(a.event_date || '').localeCompare(String(b.event_date || ''))))
  return out
}

// Remaining giveaway for an event, from the existing passes report (admins can read any event's). -> { left_cents, cap_cents, per_ticket_cents } or null
export async function eventGiveaway(eventId) {
  try {
    const r = await getEventPasses(eventId)
    const g = r?.giveaway
    if (!g || g.cap_cents == null) return null
    return { left_cents: Math.max(0, Number(g.cap_cents) - Number(g.committed_cents || 0)), cap_cents: Number(g.cap_cents) }
  } catch { return null }
}

export const inviteUrl = (inv) => inv?.url || (INVITE_ORIGIN + '/i/' + (inv?.code || ''))

// "Hey Aaliyah, Thinman invited you to claim your VIP profile on High Energy https://highenergy.app/i/abc"
// plus " Your free ticket for New Year's Eve Ball is waiting too." when a free ticket is attached.
export function inviteMessage(inv, eventTitle = '') {
  const name = String(inv?.display_name || '').trim()
  const inviter = String(inv?.inviter_name || '').trim() || 'Thinman'
  const vip = inv?.vip_badge !== false ? 'VIP ' : ''
  let s = (name ? 'Hey ' + name + ', ' : 'Hey, ') + inviter + ' invited you to claim your ' + vip + 'profile on High Energy'
  if (inv?.free_event_id) s += '. Your free ticket' + (eventTitle ? ' for ' + eventTitle : '') + ' is waiting too.'
  // The link goes last, on its own line, with nothing after it, so Messages always detects it and builds the preview.
  return s + '\n' + inviteUrl(inv)
}

// Phone-specific Messages link: iOS wants "sms:+1…&body=", Android "sms:+1…?body=".
export function smsToHref(phone, body, ua = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
  const sep = /iPhone|iPad|iPod|Macintosh/i.test(ua) ? '&' : '?'
  return 'sms:' + encodeURIComponent(String(phone || '')).replace(/%2B/g, '+') + sep + 'body=' + encodeURIComponent(body)
}

// Admins: find a DJ / promoter / venue page to attach to an invite. -> [{ page_id, page_kind, name, ig_handle, image_url, city, events }]
// Empty until the verified promoter / VIP page migration is applied.
export async function adminInvitePageSearch(kind, q) {
  const t = String(q || '').trim()
  if (t.length < 2) return []
  const { data, error } = await supabase.rpc('admin_invite_page_search', { p_kind: kind, p_query: t })
  if (error) { if (error.code === 'PGRST202' || error.code === '42883') return []; throw new Error(friendly(error)) }
  return Array.isArray(data) ? data : []
}
