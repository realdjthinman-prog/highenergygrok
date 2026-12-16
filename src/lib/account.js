// User profiles phase 2, the pure rules (no React, no Supabase, so node tests load them): sign-in methods, the venue form (the same rules
// as he_venue_clean in supabase/migrations/20270110000000_user_profiles_phase2.sql, so a claim and an edit check exactly the same way),
// the delete-account copy, the data download, and the guest cards.
import { normalizeIgHandle } from './roles.js'

// ---- sign-in methods ---------------------------------------------------------------------------------------------------
export const LINKABLE = [
  { key: 'google', label: 'Google', kind: 'oauth' },
  { key: 'facebook', label: 'Facebook', kind: 'oauth' },
  { key: 'phone', label: 'Phone', kind: 'phone' },
]
// user (supabase-js) + identities (getUserIdentities) + settings.external -> [{ key, label, kind, linked, detail, available }]
// "email" is listed (linked only) because email + password sign-in can't be added from here.
export function signInMethods(user, identities, external = null) {
  const ids = Array.isArray(identities) ? identities : (Array.isArray(user?.identities) ? user.identities : [])
  const has = (p) => ids.some(i => i?.provider === p)
  const detailOf = (p) => { const i = ids.find(x => x?.provider === p); const d = i?.identity_data || {}; return String(d.email || d.name || d.full_name || '').trim() }
  const phone = String(user?.phone || '').trim()
  const out = []
  if (has('email') || String(user?.email || '').trim()) out.push({ key: 'email', label: 'Email', kind: 'email', linked: true, detail: String(user?.email || '').trim(), available: true })
  for (const m of LINKABLE) {
    const linked = m.key === 'phone' ? (has('phone') || !!phone) : has(m.key)
    const available = !external || external[m.key] === true
    out.push({ ...m, linked, available, detail: m.key === 'phone' ? (phone ? '+' + phone.replace(/^\+/, '') : '') : detailOf(m.key) })
  }
  return out
}
// a failed link (the error coming back from Supabase, or in the return URL) -> one sentence
export function linkErrorText(err) {
  const code = String(err?.code || err?.error_code || '').toLowerCase()
  const m = String(err?.message || err?.error_description || err || '')
  if (code === 'manual_linking_disabled' || /manual linking is disabled/i.test(m)) return 'Adding a sign-in method isn’t switched on yet. Try again later.'
  if (code === 'identity_already_exists' || /already (linked|been linked|associated)|identity.*exists/i.test(m)) return 'That account already belongs to another High Energy account. Sign in with it there, or use a different one.'
  if (code === 'phone_exists' || /phone.*(already|exists|registered)/i.test(m)) return 'That number already belongs to another account.'
  if (/cancel|access_denied/i.test(m + code)) return 'Nothing was added.'
  return 'That sign-in method couldn’t be added. Try again.'
}

// ---- the venue form ------------------------------------------------------------------------------------------------------
export const VENUE_FIELDS = ['name', 'address', 'city', 'state', 'zip', 'phone', 'website', 'instagram', 'bio']
export const VENUE_BIO_MAX = 500
const tidy = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
// a venue (he_venue_json) or nothing -> the form's strings
export function venueForm(v) {
  const f = {}
  for (const k of VENUE_FIELDS) f[k] = v?.[k] == null ? '' : String(v[k])
  if (f.instagram) f.instagram = '@' + f.instagram.replace(/^@/, '')
  return f
}
export function cleanWebsite(raw) {
  let w = String(raw ?? '').trim()
  if (!w) return ''
  if (!/^https?:\/\//i.test(w)) w = 'https://' + w
  w = w.replace(/^http:\/\//i, 'https://')
  return w
}
const WEB = /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?(\/[^\s<>"]*)?$/i
// -> { field: code } for what's wrong (empty object = ok). Codes are the SQL's DETAIL codes.
export function venueProblems(f) {
  const p = {}
  const name = tidy(f.name), addr = tidy(f.address), city = tidy(f.city), st = String(f.state ?? '').trim(), zip = String(f.zip ?? '').trim()
  const phone = String(f.phone ?? '').trim(), web = cleanWebsite(f.website), ig = String(f.instagram ?? '').trim(), bio = String(f.bio ?? '').trim()
  if (name.length < 2 || name.length > 80) p.name = 'venue_name'
  if (addr.length < 3 || addr.length > 200) p.address = 'venue_address'
  if (!city || city.length > 80) p.city = 'venue_city'
  if (st.length < 2 || st.length > 40) p.state = 'venue_state'
  if (zip && !/^[0-9A-Za-z][0-9A-Za-z -]{1,9}$/.test(zip)) p.zip = 'venue_zip'
  if (phone && (!/^[0-9+() .-]{7,24}$/.test(phone) || !(phone.replace(/\D/g, '').length >= 7 && phone.replace(/\D/g, '').length <= 15))) p.phone = 'venue_phone'
  if (web && (web.length > 200 || !WEB.test(web))) p.website = 'venue_website'
  if (ig && !normalizeIgHandle(ig)) p.instagram = 'venue_ig'
  if (bio.length > VENUE_BIO_MAX) p.bio = 'venue_bio'
  return p
}
// the form -> what venue_update / request_venue_claim get (the whole form every time: an empty field clears it)
export function venuePatch(f) {
  return {
    name: tidy(f.name), address: tidy(f.address), city: tidy(f.city), state: String(f.state ?? '').trim(),
    zip: String(f.zip ?? '').trim() || null, phone: String(f.phone ?? '').trim() || null, website: cleanWebsite(f.website) || null,
    instagram: normalizeIgHandle(f.instagram) || null, bio: String(f.bio ?? '').trim() || null,
  }
}
export const VENUE_COPY = {
  venue_name: 'Enter the venue name (2 to 80 characters).',
  venue_address: 'Enter the street address.',
  venue_city: 'Enter the city.',
  venue_state: 'Enter the state.',
  venue_zip: 'Check the ZIP code.',
  venue_phone: 'Check the phone number.',
  venue_website: 'Check the website address.',
  venue_ig: 'Check the Instagram handle.',
  venue_bio: 'Keep “About” under ' + VENUE_BIO_MAX + ' characters.',
  venue_missing: 'Fill in the venue details.',
  already_manager: 'You already manage that venue.',
  request_pending: 'You already have a venue request waiting. We’ll review it soon.',
  forbidden: 'You don’t manage this venue.',
  not_found: 'That venue no longer exists.',
  bad_ig_handle: 'That Instagram handle doesn’t look right. Use @yourname or your instagram.com link.',
  blocked: 'Something still needs you first. See the list above.',
  confirm: 'Type DELETE to confirm.',
  auth_delete_failed: 'Your details were removed, but the sign-in couldn’t be deleted. Try again.',
  not_deployed: 'This isn’t switched on yet. Try again later.',
  network: 'You look offline. Check your connection and try again.',
  sign_in: 'Sign in first, then try again.',
}
export function venueRequestState(req) {
  if (!req) return 'none'
  return req.status === 'pending' ? 'pending' : req.status === 'approved' ? 'approved' : req.status === 'denied' ? 'denied' : 'none'
}

// ---- delete account ------------------------------------------------------------------------------------------------------
export const BLOCKER_TITLE = { admin: 'You’re an admin', events: 'Upcoming events you manage', passes: 'Promoter passes you made', pay_links: 'Pay links you made',
  packages: 'Birthday packages you’re hosting', venues: 'Venue pages you manage', pages: 'DJ pages you manage' }
// blockers you can clear yourself from the sheet ("Let go"): venue and DJ pages
export const releasable = (kind) => kind === 'venues' || kind === 'pages'
export const releaseKind = (kind) => (kind === 'venues' ? 'venue' : 'page')
export const DELETE_WORD = 'DELETE'
export const deleteConfirmed = (typed) => String(typed ?? '').trim().toUpperCase() === DELETE_WORD

// ---- download my data ----------------------------------------------------------------------------------------------------
export const exportFileName = (now = new Date()) => 'highenergy-my-data-' + new Date(now).toISOString().slice(0, 10) + '.json'
// my_data_export() + what only the browser knows (the sign-in account) -> the file's object
export function exportDocument(data, user, identities) {
  const ids = Array.isArray(identities) ? identities : (user?.identities || [])
  return {
    about: 'Everything High Energy Events (highenergy.app) keeps about your account.',
    account: user ? { user_id: user.id, email: user.email || null, phone: user.phone ? '+' + String(user.phone).replace(/^\+/, '') : null, created_at: user.created_at || null,
      last_sign_in_at: user.last_sign_in_at || null, sign_in_methods: ids.map(i => i?.provider).filter(Boolean), name: user.user_metadata?.full_name || user.user_metadata?.name || null,
      contact_email: user.user_metadata?.contact_email || null } : null,
    ...(data && typeof data === 'object' ? data : {}),
  }
}

// ---- guest cards ---------------------------------------------------------------------------------------------------------
// rows from guest_cards() -> { bySeat: Map(seat_id -> card), byUnit: Map('<pass_id>:<no>' -> card) }. A card has a name and / or a picture.
export function cardMaps(rows) {
  const bySeat = new Map(), byUnit = new Map()
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r?.seat_id) continue
    const card = { name: String(r.display_name || '').trim(), avatar: typeof r.avatar_url === 'string' && /^https:\/\//.test(r.avatar_url) ? r.avatar_url : '' }
    if (!card.name && !card.avatar) continue
    bySeat.set(r.seat_id, card)
    if (r.pass_id && r.unit_no != null) byUnit.set(r.pass_id + ':' + r.unit_no, card)
  }
  return { bySeat, byUnit }
}
// the name a list shows: the guest's chosen name when they have one, else today's text
export const cardName = (card, fallback) => (card?.name || fallback)
