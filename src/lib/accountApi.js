// User profiles phase 2: the one module the account and venue screens talk to (sign-in methods, venues, delete account, download my
// data, guest cards). Database: supabase/migrations/20270110000000_user_profiles_phase2.sql. Until it is applied every database call
// answers "not deployed" and the screens keep what the site did before (no Venues / Delete / Download rows, today's guest names). This module
// never touches the phase 1 profile store, so a missing phase 2 function can't switch profiles off.
// ?profilesMock=1 answers from memory (screenshots); nothing reaches the database.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { parseErrorCode } from './errorCodes'
import { PROFILES_MOCK, isMissing, ProfileError } from './profileApi'
import { authRedirectUrl } from './authCore'
import { cardMaps, exportDocument, exportFileName, venuePatch } from './account'
import { normalizePhone } from './phoneNumber'

const search = typeof window !== 'undefined' ? window.location.search : ''
const mockPhase2Off = /[?&]phase2=off\b/.test(search)
const mockBlocked = /[?&]deleteBlocked=1\b/.test(search)
const wait = (v) => new Promise(r => setTimeout(() => r(v), 120))

let phase2 = PROFILES_MOCK ? !mockPhase2Off : null   // null = not known yet
const subs = new Set()
const setPhase2 = (v) => { if (phase2 !== v) { phase2 = v; subs.forEach(f => f(v)) } }
export function usePhase2() {
  const [v, setV] = useState(phase2)
  useEffect(() => { subs.add(setV); if (phase2 === null) probePhase2(); return () => subs.delete(setV) }, [])
  return v
}

async function rpc(name, args) {
  if (PROFILES_MOCK && mockPhase2Off) throw new ProfileError('not_deployed')
  let res
  try { res = await supabase.rpc(name, args) } catch (e) { throw new ProfileError('network', e?.message) }
  if (res.error) {
    if (isMissing(res.error)) { setPhase2(false); throw new ProfileError('not_deployed', res.error.message) }
    throw new ProfileError(parseErrorCode(res.error) || 'error', res.error.message)
  }
  setPhase2(true)
  return res.data
}
let probing = null
export function probePhase2() {
  if (phase2 !== null) return Promise.resolve(phase2)
  if (!probing) probing = myVenues().then(() => phase2, () => phase2).finally(() => { probing = null })
  return probing
}

// ---- mock ----------------------------------------------------------------------------------------------------------------
const MOCK_VENUES = [
  { venue_id: 'v-1', name: 'Spot Lounge', address: '100 Woodward Ave', city: 'Detroit', state: 'MI', logo_url: null, events: 31, claimed: false, mine: false },
  { venue_id: 'v-2', name: 'Spotlight Hall', address: '2 Grand River', city: 'Detroit', state: 'MI', logo_url: null, events: 4, claimed: true, mine: false },
]
const mockStage = (search.match(/[?&]venueStage=([a-z-]+)/) || [])[1] || 'none'
let mockMine = mockStage === 'owner'
  ? { venues: [{ venue_id: 'v-1', name: 'Spot Lounge', address: '100 Woodward Ave', city: 'Detroit', state: 'MI', zip: '48226', phone: '(313) 555-0100', website: 'https://spotlounge.com', instagram: 'spotlounge', bio: 'Afrobeats and amapiano every Friday.', logo_url: null, events: 31, managers: 1 }], request: { id: 'r-v', role: 'venue', status: 'approved', venue_id: 'v-1', venue_name: 'Spot Lounge' } }
  : { venues: [], request: mockStage === 'pending' ? { id: 'r-v', role: 'venue', status: 'pending', ig_handle: 'spotlounge', venue_id: 'v-1', venue_name: 'Spot Lounge', created_at: new Date(Date.now() - 7200e3).toISOString() } : null }

// ---- venues --------------------------------------------------------------------------------------------------------------
export async function venuePageSearch(q) {
  const t = String(q || '').trim()
  if (t.length < 2) return []
  if (PROFILES_MOCK && !mockPhase2Off) { const k = t.toLowerCase(); return wait(MOCK_VENUES.filter(v => (v.name + ' ' + v.address).toLowerCase().includes(k))) }
  return (await rpc('venue_page_search', { p_query: t })) || []
}
// { venueId } to claim a listed venue, or { newVenue: form } for one that isn't listed yet
export async function requestVenueClaim({ venueId = null, newVenue = null, igHandle, note = null }) {
  if (PROFILES_MOCK && !mockPhase2Off) {
    const v = MOCK_VENUES.find(x => x.venue_id === venueId)
    mockMine = { ...mockMine, request: { id: 'r-new', role: 'venue', status: 'pending', ig_handle: String(igHandle).replace(/^@/, ''), venue_id: venueId, new_venue: newVenue ? venuePatch(newVenue) : null, venue_name: v?.name || newVenue?.name, created_at: new Date().toISOString() } }
    return wait(mockMine.request)
  }
  return rpc('request_venue_claim', { p_venue_id: venueId, p_new_venue: newVenue ? venuePatch(newVenue) : null, p_ig_handle: igHandle, p_note: note })
}
export async function myVenues() {
  if (PROFILES_MOCK && !mockPhase2Off) { setPhase2(true); return wait(structuredClone(mockMine)) }
  return rpc('my_venues', {})
}
export async function updateVenue(venueId, form) {
  if (PROFILES_MOCK && !mockPhase2Off) {
    const p = venuePatch(form)
    mockMine = { ...mockMine, venues: mockMine.venues.map(v => (v.venue_id === venueId ? { ...v, ...p } : v)) }
    return wait(mockMine.venues.find(v => v.venue_id === venueId))
  }
  return rpc('venue_update', { p_venue_id: venueId, p: venuePatch(form) })
}

// ---- sign-in methods (Supabase manual identity linking) -----------------------------------------------------------------------
export async function getIdentities() {
  if (PROFILES_MOCK) return wait([{ provider: 'phone', identity_data: {} }])
  const { data, error } = await supabase.auth.getUserIdentities()
  if (error) throw error
  return data?.identities || []
}
// Google / Facebook: leaves the site for the provider and comes back to /profile?linked=<provider> (through /signin, which finishes the
// sign-in hop). Needs "Allow manual linking" switched on in Supabase Auth; otherwise Supabase answers manual_linking_disabled.
export async function linkProvider(provider) {
  if (PROFILES_MOCK) return { mock: true }
  const opts = { redirectTo: authRedirectUrl(window.location.origin, '/profile?linked=' + provider) }
  if (provider === 'facebook') opts.scopes = 'email public_profile'
  const { data, error } = await supabase.auth.linkIdentity({ provider, options: opts })
  if (error) throw error
  return data
}
// Phone: text a code to the new number (updateUser), then check it (verifyOtp type phone_change).
export async function addPhoneStart(input) {
  const n = normalizePhone(input)
  if (!n.ok) throw new Error(n.error)
  if (PROFILES_MOCK) return wait(n.e164)
  const { error } = await supabase.auth.updateUser({ phone: n.e164 })
  if (error) throw error
  return n.e164
}
export async function addPhoneVerify(e164, code) {
  if (PROFILES_MOCK) return wait({ ok: true })
  const { data, error } = await supabase.auth.verifyOtp({ phone: e164, token: String(code || '').replace(/\D/g, ''), type: 'phone_change' })
  if (error) throw error
  return data
}

// ---- delete account -----------------------------------------------------------------------------------------------------------
export async function deleteCheck() {
  if (PROFILES_MOCK && !mockPhase2Off) {
    return wait(mockBlocked
      ? { ok: false, upcoming_tickets: 1, bookings: 3, blockers: [
          { kind: 'events', count: 1, items: [{ id: 'e1', name: 'Afro Fridays', date: new Date(Date.now() + 5 * 864e5).toISOString() }], why: 'You’re the only one who manages these upcoming events. Remove them, or ask us to hand them to someone else, before you delete your account.' },
          { kind: 'venues', count: 1, items: [{ id: 'v-1', name: 'Spot Lounge' }], why: 'You’re the only manager of these venue pages. Let go of them first (the page stays up; the venue can claim it again).' }] }
      : { ok: true, blockers: [], upcoming_tickets: 1, bookings: 3 })
  }
  return rpc('account_delete_check', {})
}
export async function releasePage(kind, id) {
  if (PROFILES_MOCK && !mockPhase2Off) return wait({ ok: true, blockers: [], upcoming_tickets: 1, bookings: 3 })
  return rpc('release_my_page', { p_kind: kind, p_id: id })
}
// -> { ok } ; throws ProfileError('blocked') with .blockers
export async function deleteAccount() {
  if (PROFILES_MOCK) return wait({ ok: true, mock: true })
  const { data } = await supabase.auth.getSession()
  const t = data.session?.access_token
  if (!t) throw new ProfileError('sign_in')
  let r
  try { r = await fetch('/api/rsvp/account-delete', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t }, body: JSON.stringify({ confirm: 'DELETE' }) }) }
  catch (e) { throw new ProfileError('network', e?.message) }
  const j = await r.json().catch(() => ({}))
  if (!r.ok) { const e = new ProfileError(j.error || 'error', j.message); e.blockers = j.blockers || []; throw e }
  // the sign-in account is gone: drop the local session
  try { await supabase.auth.signOut({ scope: 'local' }) } catch { /* already gone */ }
  return j
}

// ---- download my data -----------------------------------------------------------------------------------------------------------
export async function downloadMyData(user) {
  let data, ids = []
  if (PROFILES_MOCK && !mockPhase2Off) data = { exported_at: new Date().toISOString(), profile: { display_name: 'Ada Okafor' }, roles: [], bookings: [], tickets: [], passes_made: [], passes_claimed: [] }
  else data = await rpc('my_data_export', {})
  try { ids = await getIdentities() } catch { ids = [] }
  const doc = exportDocument(data, user, ids)
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = exportFileName(); document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  return doc
}

// ---- guest cards ----------------------------------------------------------------------------------------------------------------
// kind: 'event' | 'pay_link' | 'pass' | 'passes' | 'package'. -> { bySeat, byUnit } (empty maps until it loads, when the SQL isn't applied,
// or when the caller may not see the list: every screen then shows today's names).
const EMPTY = cardMaps([])
const MOCK_CARDS = [{ display_name: 'Ada Okafor', avatar_url: 'https://i.pravatar.cc/120?img=47' }, { display_name: 'Kwame B.', avatar_url: '' }, { display_name: '', avatar_url: 'https://i.pravatar.cc/120?img=12' }]
export function useGuestCards(kind, id, mockSeats = null) {
  const [maps, setMaps] = useState(EMPTY)
  useEffect(() => {
    if (!kind || !id) { setMaps(EMPTY); return }
    let live = true
    if (PROFILES_MOCK) {
      if (!mockPhase2Off && Array.isArray(mockSeats)) setMaps(cardMaps(mockSeats.map((s, i) => ({ ...MOCK_CARDS[i % MOCK_CARDS.length], ...s }))))
      return () => { live = false }
    }
    rpc('guest_cards', { p_kind: kind, p_id: id }).then(rows => { if (live) setMaps(cardMaps(rows)) }, () => { if (live) setMaps(EMPTY) })
    return () => { live = false }
  }, [kind, id, mockSeats ? mockSeats.length : 0]) // eslint-disable-line react-hooks/exhaustive-deps
  return maps
}
