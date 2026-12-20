// The ONE module the profile screens talk to (welcome sheet, booking check, profile editor, DJ application, admin).
// Database: supabase/migrations/20270109000000_user_profiles.sql. Until that migration is applied every call answers
// "not available" (PostgREST PGRST202 / 42883 / 42P01 / 404) and the screens fall back to what the site did before:
// no welcome sheet, the old phone contact sheet, the old profile page. Real errors are thrown with their stable code
// (error.details) for profileErrorText.
// ?profilesMock=1 answers from an in-memory mock (for previews and screenshots); nothing reaches the database.
import { useSyncExternalStore } from 'react'
import { supabase } from './supabase'
import { parseErrorCode } from './errorCodes'
import { FALLBACK_GENRES, avatarCrop, AVATAR_SIZE, AVATAR_MAX_BYTES } from './profile'
import { setBookingGate } from './phoneAuth'

export class ProfileError extends Error {
  constructor(code, message) { super(message || code); this.code = code; this.details = code }
}

const search = typeof window !== 'undefined' ? window.location.search : ''
export const PROFILES_MOCK = /[?&]profilesMock=1\b/.test(search)
const mockStage = (search.match(/[?&]profileStage=([a-z-]+)/) || [])[1] || 'new'

export const isMissing = (error) => !!error && (error.code === 'PGRST202' || error.code === '42883' || error.code === '42P01' || error.code === 'PGRST205'
  || error.status === 404 || /could not find the (function|table)|does not exist/i.test(error.message || ''))

// ---- the store: { uid, available: null (unknown) | true | false, profile, loading } ------------------------------
let state = { uid: null, available: null, profile: null, loading: false }
const subs = new Set()
const emit = (patch) => { state = { ...state, ...patch }; subs.forEach(fn => fn()) }
export const profileStore = {
  get: () => state,
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
  // the app shell calls this whenever the signed-in user changes
  async attach(uid) {
    if (!uid) { emit({ uid: null, profile: null, loading: false }); return }
    if (state.uid === uid && (state.profile || state.loading)) return
    emit({ uid, profile: null, loading: true })
    try {
      const p = await getMyProfile()
      if (state.uid === uid) emit({ profile: p, loading: false, available: p ? true : false })
    } catch {
      // a real error (offline, 500): fall back to the old behaviour for this visit rather than leave a booking with no sheet to open
      if (state.uid === uid) emit({ loading: false, available: state.available ?? false })
    }
  },
  set(profile) { emit({ profile, available: true }) },
  async reload() { const p = await getMyProfile(); emit({ profile: p, available: p ? true : state.available }); return p },
}
export function useProfile() {
  return useSyncExternalStore(profileStore.subscribe, profileStore.get, profileStore.get)
}

// Same as rpc, but a missing function never marks profiles themselves as unavailable (newer, optional migrations).
async function rpcOptional(name, args) {
  let res
  try { res = await supabase.rpc(name, args) } catch (e) { throw new ProfileError('network', e?.message) }
  if (res.error) {
    if (isMissing(res.error)) throw new ProfileError('not_deployed', res.error.message)
    throw new ProfileError(parseErrorCode(res.error) || 'error', res.error.message)
  }
  return res.data
}

async function rpc(name, args) {
  let res
  try { res = await supabase.rpc(name, args) } catch (e) { throw new ProfileError('network', e?.message) }
  if (res.error) {
    if (isMissing(res.error)) { emit({ available: false }); throw new ProfileError('not_deployed', res.error.message) }
    throw new ProfileError(parseErrorCode(res.error) || 'error', res.error.message)
  }
  return res.data
}

// ---- mock ---------------------------------------------------------------------------------------------------------
const MOCK_PEOPLE = [
  { person_id: 'p-1', name: 'DJ Benga', handle: 'dj-benga', ig_handle: 'djbenga', image_url: null, primary_type: 'dj', city: 'Detroit', events: 14, claimed: false, mine: false },
  { person_id: 'p-2', name: 'Benga Sound', handle: 'benga-sound', ig_handle: null, image_url: null, primary_type: 'sound_system', city: 'Detroit', events: 3, claimed: true, mine: false },
  { person_id: 'p-3', name: 'Stiflah', handle: 'stiflah', ig_handle: 'djstiflah', image_url: null, primary_type: 'dj', city: 'Detroit', events: 22, claimed: false, mine: false },
]
let mockProfile = {
  exists: mockStage !== 'new', display_name: mockStage === 'new' ? null : 'Ada Okafor', avatar_url: null, avatar_status: null,
  city: mockStage === 'new' ? null : 'Detroit', region: mockStage === 'new' ? null : 'MI', country: 'US', city_source: 'ip',
  genres: mockStage === 'new' ? [] : ['afrobeats', 'amapiano'], intent: mockStage === 'dj-pending' ? 'dj' : 'going_out',
  age_confirmed: mockStage !== 'new', onboarded: mockStage !== 'new', welcome_skips: 0,
  dj_request: mockStage === 'dj-pending' ? { id: 'r-1', role: 'dj', status: 'pending', ig_handle: 'adaspins', person_id: 'p-1', new_name: null, created_at: new Date(Date.now() - 3600e3).toISOString() } : null,
  dj_page: null, is_dj: false,
}
const wait = (v) => new Promise(r => setTimeout(() => r(v), 120))

// ---- calls --------------------------------------------------------------------------------------------------------
// my_profile() -> the profile json, or null when the profile tables aren't there yet.
export async function getMyProfile() {
  if (PROFILES_MOCK) { emit({ available: true }); return wait({ ...mockProfile }) }
  try { const p = await rpc('my_profile', {}); emit({ available: true }); return p }
  catch (e) { if (e.code === 'not_deployed') return null; throw e }
}
// Partial save: only the keys present change (save_my_profile). Returns the fresh profile and updates the store.
export async function saveMyProfile(patch) {
  if (PROFILES_MOCK) {
    const p = { ...mockProfile, exists: true }
    for (const k of ['display_name', 'city', 'region', 'country', 'city_source', 'genres', 'intent', 'instagram', 'facebook', 'tiktok']) if (k in patch) p[k] = patch[k] || (k === 'genres' ? [] : null)
    if (patch.age_confirmed) p.age_confirmed = true
    if (patch.onboarded) p.onboarded = true
    if (patch.skip_welcome) { p.welcome_skips = (p.welcome_skips || 0) + 1; if (p.welcome_skips >= 2) p.onboarded = true }
    if (patch.remove_avatar) { p.avatar_url = null; p.avatar_status = null }
    mockProfile = p; profileStore.set({ ...p }); return wait({ ...p })
  }
  const p = await rpc('save_my_profile', { p: patch })
  profileStore.set(p)
  return p
}

let genreCache = null
export async function listGenres() {
  if (PROFILES_MOCK) return FALLBACK_GENRES
  if (genreCache) return genreCache
  try {
    const { data, error } = await supabase.from('genre_options').select('slug,label,sort').eq('active', true).order('sort')
    if (error || !Array.isArray(data) || !data.length) return FALLBACK_GENRES
    genreCache = data.map(g => ({ slug: g.slug, label: g.label }))
    return genreCache
  } catch { return FALLBACK_GENRES }
}

export async function djPageSearch(q) {
  const t = String(q || '').trim()
  if (t.length < 2) return []
  if (PROFILES_MOCK) { const k = t.toLowerCase().replace(/^@/, ''); return wait(MOCK_PEOPLE.filter(p => p.name.toLowerCase().includes(k) || (p.ig_handle || '').includes(k))) }
  return (await rpc('dj_page_search', { p_query: t })) || []
}

// { igHandle, personId?, newName?, note? } -> the request json
export async function requestDjRole({ igHandle, personId = null, newName = null, note = null }) {
  if (PROFILES_MOCK) {
    mockProfile = { ...mockProfile, intent: 'dj', dj_request: { id: 'r-new', role: 'dj', status: 'pending', ig_handle: String(igHandle).replace(/^@/, ''), person_id: personId, new_name: newName, note, created_at: new Date().toISOString() } }
    profileStore.set({ ...mockProfile }); return wait(mockProfile.dj_request)
  }
  const out = await rpc('request_dj_role', { p_ig_handle: igHandle, p_person_id: personId, p_new_name: newName, p_note: note })
  profileStore.reload().catch(() => {})
  return out
}

// GET /api/rsvp/profile-city -> { city, region, country } from the IP location, or {} (never stored by the server)
export async function suggestCity() {
  if (PROFILES_MOCK) return { city: 'Detroit', region: 'MI', country: 'US', source: 'ip' }
  try { const r = await fetch('/api/rsvp/profile-city'); return r.ok ? await r.json() : {} } catch { return {} }
}

async function token() {
  const { data } = await supabase.auth.getSession()
  const t = data.session?.access_token
  if (!t) throw new ProfileError('sign_in')
  return t
}
async function postJson(url, body, bearer) {
  let r
  try { r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bearer }, body: JSON.stringify(body) }) }
  catch (e) { throw new ProfileError('network', e?.message) }
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new ProfileError(j.code || j.error || (r.status === 503 ? 'avatar_off' : 'error'), j.message || j.error)
  return j
}

// File -> a 256 px square JPEG Blob (centre crop). HEIC works where the browser can decode it (Safari).
export async function resizeAvatar(file) {
  if (typeof createImageBitmap !== 'function') throw new ProfileError('avatar_type')
  let bmp
  try { bmp = await createImageBitmap(file) } catch { throw new ProfileError('avatar_type') }
  const c = avatarCrop(bmp.width, bmp.height, AVATAR_SIZE)
  const canvas = document.createElement('canvas')
  canvas.width = c.out; canvas.height = c.out
  const g = canvas.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(bmp, c.sx, c.sy, c.s, c.s, 0, 0, c.out, c.out)
  bmp.close?.()
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.86))
  if (!blob) throw new ProfileError('avatar_type')
  if (blob.size > AVATAR_MAX_BYTES) throw new ProfileError('avatar_big')
  return blob
}

const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('')
// Upload a picture: resize, presign (media-upload, kind avatar), PUT to R2, then the server checks it and saves it.
// -> { verdict: 'ok' | 'pending' | 'refused', profile }
export async function uploadAvatar(file, userId) {
  const blob = await resizeAvatar(file)
  if (PROFILES_MOCK) {
    const url = URL.createObjectURL(blob)
    mockProfile = { ...mockProfile, exists: true, avatar_url: url, avatar_status: 'ok' }
    profileStore.set({ ...mockProfile }); return { verdict: 'ok', profile: { ...mockProfile } }
  }
  const t = await token()
  const path = 'avatars/' + String(userId).toLowerCase() + '/' + Date.now() + '-' + rand() + '.jpg'
  const pre = await postJson('/api/media-upload', { kind: 'avatar', files: [{ path, contentType: 'image/jpeg', size: blob.size }] }, t)
  const f = pre.files?.[0]
  if (!f?.uploadUrl) throw new ProfileError('avatar_off')
  const put = await fetch(f.uploadUrl, { method: 'PUT', headers: f.headers, body: blob }).catch(() => null)
  if (!put?.ok) throw new ProfileError('network', 'The upload did not finish')
  return finishAvatar(await postJson('/api/rsvp/profile-avatar', { path }, t))
}
// Copy the Google / Facebook photo already on the account (the server fetches it from the provider's photo host).
export async function copyProviderPhoto(url) {
  if (PROFILES_MOCK) { mockProfile = { ...mockProfile, exists: true, avatar_url: url, avatar_status: 'ok' }; profileStore.set({ ...mockProfile }); return { verdict: 'ok', profile: { ...mockProfile } } }
  return finishAvatar(await postJson('/api/rsvp/profile-avatar', { provider_url: url }, await token()))
}
function finishAvatar(out) {
  if (out?.profile && typeof out.profile === 'object') profileStore.set(out.profile)
  else profileStore.reload().catch(() => {})
  return out
}

// ---- the booking check hook-up ------------------------------------------------------------------------------------
// phoneAuth.requireContact asks this too: with the profile tables live, a booking also needs the 18+ tick.
setBookingGate((user) => {
  const s = profileStore.get()
  return !!(user && s.available === true && s.uid === user.id && s.profile && !s.profile.age_confirmed)
})

// ── verified promoter (migration 20270127000000) ──
export async function promoterPageSearch(q) {
  const t = String(q || '').trim()
  if (t.length < 2) return []
  if (PROFILES_MOCK) { const k = t.toLowerCase().replace(/^@/, ''); return wait(MOCK_PEOPLE.filter(p => p.name.toLowerCase().includes(k)).map(p => ({ ...p, primary_type: 'promoter' }))) }
  return (await rpcOptional('promoter_page_search', { p_query: t })) || []
}

// { personId?, newName?, igHandle?, facebook?, tiktok?, homeCity?, note? } -> the request json
export async function requestPromoterRole({ personId = null, newName = null, igHandle = null, facebook = null, tiktok = null, homeCity = null, note = null }) {
  if (PROFILES_MOCK) return wait({ id: 'r-promoter', role: 'promoter', status: 'pending', person_id: personId, new_name: newName, ig_handle: igHandle })
  return rpcOptional('request_promoter_role', { p_person_id: personId, p_new_name: newName, p_ig_handle: igHandle || null, p_facebook: facebook || null,
    p_tiktok: tiktok || null, p_home_city: homeCity || null, p_note: note || null })
}

// { request, is_promoter, page } or null when the migration isn't applied yet
export async function myPromoterRequest() {
  if (PROFILES_MOCK) return wait({ request: null, is_promoter: false, page: null })
  try { return await rpcOptional('my_promoter_request', {}) } catch (e) { if (e.code === 'not_deployed' || isMissing(e)) return null; throw e }
}

// Create Event defaults: { roles, promoter_page, venues, recent_venues } or null when not applied
export async function myCreatorPages() {
  if (PROFILES_MOCK) return null
  try { return await rpcOptional('my_creator_pages', {}) } catch { return null }
}
