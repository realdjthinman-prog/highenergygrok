// User profiles (Phase 1): pure helpers shared by the welcome sheet, the booking check, the profile editor and the DJ
// application. No React, no Supabase, so node tests can import it. The database side is
// supabase/migrations/20270109000000_user_profiles.sql; every rule here mirrors a check there (the server is the authority).
import { parseErrorCode } from './errorCodes.js'
import { RESERVED_WORDS } from './roles.js'

export const NAME_MAX = 40
export const CITY_MAX = 80
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024   // what the upload accepts (after the in-browser resize it is ~30 KB)
export const AVATAR_SIZE = 256                    // px, square
export const DJ_NOTE_MAX = 500

// Used only when genre_options can't be read (migration not applied yet). The live list comes from the table.
export const FALLBACK_GENRES = [
  { slug: 'afrobeats', label: 'Afrobeats' }, { slug: 'amapiano', label: 'Amapiano' }, { slug: 'dancehall', label: 'Dancehall' },
  { slug: 'soca', label: 'Soca' }, { slug: 'reggae', label: 'Reggae' },
]

export const INTENTS = [
  { key: 'going_out', label: 'Going out', hint: 'Find parties, keep tickets' },
  { key: 'dj', label: 'I’m a DJ', hint: 'Claim your DJ page' },
  { key: 'promoter', label: 'I promote events', hint: 'Ask to post events' },
  { key: 'venue', label: 'I run a venue', hint: 'Ask to post for your venue' },
]
export const INTENT_KEYS = INTENTS.map(i => i.key)

// ---- display name (same rules as save_my_profile) ---------------------------------------------------------------
export const cleanName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
export function displayNameProblem(v) {
  const n = cleanName(v)
  if (!n) return ''
  if (n.length > NAME_MAX) return 'name_too_long'
  if (!/^[\p{L}\p{N}]/u.test(n) || /[<>{}[\]\\@#$%^*=|~]/.test(n)) return 'name_bad_chars'
  const words = n.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ')
  const squashed = n.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  if (RESERVED_WORDS.some(w => words.includes(w) || squashed === w)) return 'name_reserved'
  return ''
}

// ---- errors -------------------------------------------------------------------------------------------------------
const COPY = {
  sign_in: 'Sign in first, then try again.',
  network: 'You look offline. Check your connection and try again.',
  name_too_long: 'Display names can be up to ' + NAME_MAX + ' characters.',
  name_bad_chars: 'Start with a letter or number, and use letters, numbers, spaces and . \' - & only.',
  name_reserved: 'That name is saved for staff and verified accounts. Try another.',
  name_blocked: 'That name isn’t allowed. Try another.',
  bad_city: 'Keep the city under ' + CITY_MAX + ' characters.',
  bad_region: 'That state or region doesn’t look right.',
  bad_country: 'That country doesn’t look right.',
  bad_genres: 'Pick from the genres shown.',
  bad_intent: 'Pick one of the options.',
  bad_profile: 'That couldn’t be saved. Try again.',
  age_required: 'Tick the box to confirm you’re 18 or older.',
  email_required: 'Enter a valid email address.',
  bad_ig_handle: 'That Instagram handle doesn’t look right. Use @yourname or your instagram.com link.',
  already_has_role: 'You’re already a verified DJ.',
  page_taken: 'Another account already manages that page. Pick “I’m not listed”, or tell us in the note and we’ll sort it out.',
  bad_name: 'Enter the DJ name for your new page (2 to 60 characters).',
  request_pending: 'You already have a DJ request waiting. We’ll review it soon.',
  note_too_long: 'Keep the note under ' + DJ_NOTE_MAX + ' characters.',
  avatar_type: 'Use a JPG, PNG or WebP picture.',
  avatar_big: 'That picture is too big. Pick a smaller one.',
  avatar_refused: 'That picture can’t be used. Pick a different one.',
  avatar_off: 'Picture uploads aren’t switched on yet.',
  not_deployed: 'Profiles aren’t switched on yet. Try again later.',
}
export const profileErrorCode = (e) => (e && e.code && COPY[e.code] ? e.code : parseErrorCode(e))
export function profileErrorText(e) {
  const code = profileErrorCode(e)
  return (code && COPY[code]) || (typeof e?.message === 'string' && e.message.length < 160 ? e.message : 'Something went wrong. Try again.')
}
export const PROFILE_ERROR_COPY = COPY

// ---- where the welcome sheet may open on its own -------------------------------------------------------------------
// Never over sign-in, a claim, checkout, a ticket, a pass, the door or a package: the person is in the middle of something.
const BLOCKED = [/^\/signin\b/, /^\/reset-password\b/, /^\/claim\//, /^\/reserve\//, /^\/ticket\//, /^\/t\//, /^\/pay\//, /^\/p\//, /^\/door\b/,
  /^\/me\/packages\b/, /^\/me\/passes\b/, /^\/tickets\b/, /^\/create\b/, /^\/import\b/, /^\/admin\b/, /^\/unsubscribe\b/, /^\/email\//, /^\/me\/events\b/]
const SAFE = [/^\/$/, /^\/profile\/?$/, /^\/calendar\/?$/, /^\/me\/calendar\/?$/, /^\/this-weekend\/?$/, /^\/genre\/[^/]+\/?$/, /^\/(dj|venue|promoter|artist|mc|host)\/[^/]+\/?$/, /^\/welcome\/?$/]
// A deep link that opens a sheet or an event (?reserve=, ?package=, ?focus= from a share, ...) is "what they came for": not then either.
const BUSY_PARAMS = /[?&](reserve|package|focus|buy|tier|checkout|claim|ticket|pass|pay|next|invite)=/i
export function welcomeMayOpenOn(pathname, search = '') {
  const p = String(pathname || '/')
  if (BUSY_PARAMS.test(String(search || ''))) return false
  if (BLOCKED.some(r => r.test(p))) return false
  return SAFE.some(r => r.test(p))
}
// A booking flow (reserve, checkout, claim, packages) may open the booking check anywhere except the sign-in page.
export const bookingCheckMayOpenOn = (pathname) => !/^\/signin\b/.test(String(pathname || ''))

// ---- what the booking check still needs ---------------------------------------------------------------------------
// profile: my_profile() result, or null (not loaded / not deployed). available: the profile tables exist.
// Returns { name, email, age } booleans: true = must be asked. Without the migration only the old phone-contact rule applies.
export function bookingNeeds({ user, profile, available, metaName, contactEmail, phoneOnly }) {
  const out = { name: false, email: false, age: false }
  if (!user) return out
  if (phoneOnly && !contactEmail) out.email = true
  if (phoneOnly && !cleanName(metaName) && !cleanName(profile?.display_name)) out.name = true
  if (available && profile && !profile.age_confirmed) out.age = true
  return out
}
export const needsAny = (n) => !!(n && (n.name || n.email || n.age))

// ---- welcome steps -------------------------------------------------------------------------------------------------
// 'you' (name, picture, 18+, email for phone users) -> 'intent' -> 'sound' (genres + city) -> 'follow' (hidden below 3)
// -> 'email' (opt-in, only when not asked yet) -> 'role' (DJ / promoter / venue branch, only when picked).
export function welcomeSteps({ intent, followCount = 0, askEmail = false } = {}) {
  const s = ['you', 'intent', 'sound']
  if (followCount >= 3) s.push('follow')
  if (askEmail) s.push('email')
  if (intent && intent !== 'going_out') s.push('role')
  return s
}

// ---- the fields the welcome and the editor share (edit matches create) ----------------------------------------------
export const PROFILE_FIELDS = ['display_name', 'city', 'region', 'country', 'city_source', 'genres', 'intent']
export function profileForm(profile, fallbackName = '') {
  const p = profile || {}
  return {
    display_name: cleanName(p.display_name || fallbackName),
    city: p.city || '', region: p.region || '', country: p.country || '', city_source: p.city_source || '',
    genres: Array.isArray(p.genres) ? [...p.genres] : [], intent: p.intent || '',
  }
}
// Only the keys that changed, for save_my_profile (which updates only the keys present).
export function profilePatch(before, after) {
  const out = {}
  for (const k of PROFILE_FIELDS) {
    const a = before?.[k] ?? (k === 'genres' ? [] : ''), b = after?.[k] ?? (k === 'genres' ? [] : '')
    const same = Array.isArray(a) || Array.isArray(b) ? JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort()) : String(a) === String(b)
    if (!same) out[k] = k === 'display_name' ? cleanName(b) : b
  }
  return out
}
export const toggleGenre = (list, slug) => (list.includes(slug) ? list.filter(g => g !== slug) : [...list, slug])

// ---- city -----------------------------------------------------------------------------------------------------------
export const cityLabel = (p) => [p?.city, p?.region || (p?.country && p.country !== 'US' ? p.country : '')].filter(Boolean).join(', ')
// "Detroit, MI" typed in one box -> { city, region }. A two-letter tail is treated as the state.
export function parseCityInput(s) {
  const t = cleanName(s).slice(0, CITY_MAX * 2)
  if (!t) return { city: '', region: '' }
  const m = t.match(/^(.*?),\s*([^,]{1,40})$/)
  if (m) return { city: m[1].trim().slice(0, CITY_MAX), region: m[2].trim().slice(0, CITY_MAX) }
  return { city: t.slice(0, CITY_MAX), region: '' }
}

// ---- picture --------------------------------------------------------------------------------------------------------
export const initials = (name) => cleanName(name).split(' ').map(w => (w.match(/[\p{L}\p{N}]/u) || [''])[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?'
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif']
// Square centre crop of a w x h image, scaled to AVATAR_SIZE (never up).
export function avatarCrop(w, h, size = AVATAR_SIZE) {
  const s = Math.min(w, h)
  return { sx: Math.floor((w - s) / 2), sy: Math.floor((h - s) / 2), s, out: Math.max(1, Math.min(size, s)) }
}
// Only https pictures from our own R2 bucket or the sign-in providers' photo hosts are shown.
export const isShowableAvatar = (url) => /^https:\/\/[^\s"'<>]+$/.test(String(url || ''))

// ---- DJ application ---------------------------------------------------------------------------------------------------
export function djRequestState(profile) {
  if (profile?.is_dj) return 'approved'
  const r = profile?.dj_request
  if (!r) return 'none'
  return r.status === 'pending' ? 'pending' : r.status === 'denied' ? 'denied' : r.status === 'approved' ? 'approved' : 'none'
}
