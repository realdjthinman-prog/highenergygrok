// Phone numbers for "Continue with phone". Pure helpers (no Supabase, no React) so node tests can load them.
// Supabase wants E.164 ("+15551234567"). We default to the US / Canada (+1) and accept other countries when the person types "+" first.

const digitsOf = (s) => String(s ?? '').replace(/\D/g, '')

export const PHONE_HINT = 'US and Canada numbers work as they are. For another country, start with + and the country code.'
export const PHONE_ERROR = 'Enter a 10-digit US number, or start with + and the country code.'

// -> { ok: true, e164 } or { ok: false, error }. Never throws.
export function normalizePhone(input) {
  const raw = String(input ?? '').trim()
  if (!raw) return { ok: false, error: 'Enter your phone number.' }
  const intl = raw.startsWith('+') || raw.startsWith('00')
  let d = digitsOf(raw)
  if (raw.startsWith('00')) d = d.replace(/^00/, '')
  if (intl) {
    if (d.length < 8 || d.length > 15 || d.startsWith('0')) return { ok: false, error: PHONE_ERROR }
    // +1 is the North American plan: exactly 11 digits, and neither the area code nor the exchange starts with 0 or 1
    if (d.startsWith('1') && !(d.length === 11 && /^1[2-9]\d\d[2-9]\d{6}$/.test(d))) return { ok: false, error: PHONE_ERROR }
    return { ok: true, e164: '+' + d }
  }
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1)
  if (!/^[2-9]\d\d[2-9]\d{6}$/.test(d)) return { ok: false, error: PHONE_ERROR }
  return { ok: true, e164: '+1' + d }
}

// As-you-type text for the box: US style "(555) 123-4567" until the person types a "+", then their digits as they are.
export function formatTyping(raw) {
  const s = String(raw ?? '')
  if (s.trim().startsWith('+')) return '+' + digitsOf(s).slice(0, 15)
  let d = digitsOf(s)
  if (d.startsWith('1') && d.length > 1) d = d.slice(1)   // no area code starts with 1: a leading 1 is the country code, drop it
  d = d.slice(0, 10)
  if (d.length <= 3) return d
  if (d.length <= 6) return '(' + d.slice(0, 3) + ') ' + d.slice(3)
  return '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6)
}

// "+15551234567" -> "+1 (555) 123-4567"; other countries stay as "+4479…" digits.
export function displayPhone(e164) {
  const d = digitsOf(e164)
  if (!d) return ''
  if (d.length === 11 && d.startsWith('1')) return '+1 (' + d.slice(1, 4) + ') ' + d.slice(4, 7) + '-' + d.slice(7)
  return '+' + d
}

// For "We texted a code to ..." on a shared screen: only the last four digits are shown.
export function maskPhone(e164) {
  const d = digitsOf(e164)
  if (d.length < 8) return ''
  return '+' + d.slice(0, Math.max(1, d.length - 10)) + ' ••• ••• ' + d.slice(-4)
}

// Supabase keeps user.phone without the "+" ("15551234567").
export function userPhone(user) {
  const d = digitsOf(user?.phone)
  return d ? '+' + d : ''
}
