// Guest claim / checkout: the first step is an e-mail, a 6-digit code signs them in, then the ticket is issued. After that the
// "You're in" screen offers to finish the account (a password, or Google / Facebook). Small helpers kept here so they can be tested.
const FINISH_KEY = 'he_finish_account'
const PENDING_KEY = 'he_guest_claim'
const store = () => { try { return window.sessionStorage } catch { return null } }

// set after the code is checked; the "Finish your account" card shows until the guest closes it or adds a way to sign in
export const markFinishAccount = (s = store()) => { try { s?.setItem(FINISH_KEY, '1') } catch { /* private mode */ } }
export const wantsFinishAccount = (s = store()) => { try { return s?.getItem(FINISH_KEY) === '1' } catch { return false } }
export const clearFinishAccount = (s = store()) => { try { s?.removeItem(FINISH_KEY) } catch { /* private mode */ } }

// what the guest chose before the code: the page key and the promo box. Read once after sign-in, then cleared.
export function rememberGuestClaim(key, optIn, email, name = '', s = store()) {
  try { s?.setItem(PENDING_KEY, JSON.stringify({ key: String(key || ''), optIn: optIn === true, email: String(email || '').trim(), name: String(name || '').trim().slice(0, 80), at: Date.now() })) } catch { /* private mode */ }
}
export function takeGuestClaim(key, s = store(), now = Date.now()) {
  try {
    const raw = s?.getItem(PENDING_KEY)
    if (!raw) return null
    const v = JSON.parse(raw)
    if (!v || v.key !== String(key || '') || now - Number(v.at || 0) > 30 * 60e3) return null   // another link, or older than 30 minutes
    s.removeItem(PENDING_KEY)
    return { optIn: v.optIn === true, email: String(v.email || ''), name: String(v.name || '') }
  } catch { return null }
}
