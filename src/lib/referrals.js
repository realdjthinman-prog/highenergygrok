// Referral incentive mechanism built on the existing events.signup_discount_cents member-discount concept.
// Feature-flagged behind REFERRAL_DISCOUNT_ENABLED / VITE_REFERRAL_DISCOUNT_ENABLED (off by default).
export const REFERRAL_STORAGE_KEY = 'he_ref_code_v1'
export const REFERRAL_CODE_RE = /^[A-Za-z0-9_-]{4,32}$/

export function referralsEnabled(env = {}) {
  const raw = env?.REFERRAL_DISCOUNT_ENABLED ?? env?.VITE_REFERRAL_DISCOUNT_ENABLED ?? ''
  const v = String(raw).trim().toLowerCase()
  return v === '1' || v === 'true' || v === 'yes'
}

export function normalizeReferralCode(raw) {
  const s = String(raw || '').trim()
  return REFERRAL_CODE_RE.test(s) ? s : ''
}

export function buildReferralUrl(eventId, referralCode, siteOrigin = 'https://highenergy.app') {
  const o = String(siteOrigin || 'https://highenergy.app').replace(/\/+$/, '')
  const code = normalizeReferralCode(referralCode)
  const base = `${o}/e/${encodeURIComponent(String(eventId || ''))}`
  return code ? `${base}?ref=${encodeURIComponent(code)}` : base
}

export function captureReferralCode(
  search = typeof location !== 'undefined' ? location.search : '',
  storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
) {
  try {
    const sp = new URLSearchParams(String(search || ''))
    const code = normalizeReferralCode(sp.get('ref'))
    if (code) {
      try { storage?.setItem(REFERRAL_STORAGE_KEY, code) } catch { /* private mode */ }
      return code
    }
    return readReferralCode(storage)
  } catch {
    return ''
  }
}

export function readReferralCode(storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null) {
  try {
    return normalizeReferralCode(storage?.getItem(REFERRAL_STORAGE_KEY))
  } catch {
    return ''
  }
}

// Computes the per-ticket referral discount in cents using the event's existing signup_discount_cents setting.
// Returns 0 when disabled, when no valid referral code is present, or on self-referral.
export function effectiveReferralDiscountCents({
  eventSignupDiscountCents = 0,
  referralCode = '',
  buyerUserId = null,
  referrerUserId = null,
  enabled = false,
} = {}) {
  if (!enabled) return 0
  if (!normalizeReferralCode(referralCode)) return 0
  if (buyerUserId && referrerUserId && String(buyerUserId) === String(referrerUserId)) return 0
  const cents = Math.max(0, Math.floor(Number(eventSignupDiscountCents) || 0))
  return cents
}
