import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { recordMarketingConsent } from './emailApi'
import { supabase } from './supabase'
import {
  authRedirectUrl, friendlyAuthError, captchaOptions,
  signInWithPassword as signInWithPasswordCall,
  signUpWithPassword as signUpWithPasswordCall,
  requestPasswordReset as requestPasswordResetCall,
  updatePassword as updatePasswordCall,
  sendEmailCode as sendEmailCodeCall,
  verifyEmailCode as verifyEmailCodeCall,
} from './authCore'
import { rememberOAuthNext, forgetOAuthNext } from './socialAuth'
import { sendPhoneCode as sendPhoneCodeCall, verifyPhoneCode as verifyPhoneCodeCall, saveContact as saveContactCall } from './phoneAuth'
import { myAccess, FORCE_MOCK, mockState, MOCK_USER } from './rolesApi'
import { myAccountStatus } from './moderationApi'
import { refreshOwnedIds } from './ownedEvents'

const AuthContext = createContext(null)
const ACCESS_LOOK_GAP_MS = 30000   // my_access() is re-read when the window regains focus, at most this often

// Supabase Auth session for the whole app. Email + password (and optional OAuth / email link).
// supabase-js reads tokens from the redirect URL (detectSessionInUrl) and keeps the session in localStorage.
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [ready, setReady] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)

  useEffect(() => {
    let live = true
    supabase.auth.getSession().then(({ data }) => { if (live) { setSession(data.session || null); setReady(true) } })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => { setSession(s || null); setReady(true) })
    return () => { live = false; sub?.subscription?.unsubscribe() }
  }, [])

  // ?rolesMock=1: a fake session for the role screens (signed-out / no-access / pending / denied / promoter / admin).
  const mock = FORCE_MOCK ? mockState() : null
  const user = mock ? (mock === 'signed-out' ? null : MOCK_USER) : (session?.user || null)
  const uid = user?.id || null
  useEffect(() => {
    if (mock) return
    if (!uid) { setIsAdmin(false); return }
    let live = true
    supabase.rpc('he_is_admin').then(({ data }) => { if (live) setIsAdmin(data === true) }, () => {})
    return () => { live = false }
  }, [uid, mock])

  // A sign-up that ticked "Email me about upcoming High Energy events" carries the choice in user_metadata until there is a session; save it once, then mark it done.
  const metaOptIn = user?.user_metadata?.marketing_opt_in === true && user?.user_metadata?.marketing_synced !== true
  const syncedFor = useRef('')
  useEffect(() => {
    if (mock || !uid || !metaOptIn || syncedFor.current === uid) return
    syncedFor.current = uid
    recordMarketingConsent({ optIn: true, source: 'signup' }).then((r) => {
      if (r?.ok) supabase.auth.updateUser({ data: { marketing_synced: true } }).catch(() => {})
      else syncedFor.current = ''   // the e-mail tools are not live yet: try again on the next visit
    })
  }, [uid, mock, metaOptIn])

  // events.owner_id is private: learn which events are mine once per sign-in (and clear on sign-out). Cards re-render when it lands.
  useEffect(() => { if (!mock) refreshOwnedIds() }, [uid, mock])

  // my_access(): who may create, roles, pending / latest request. Loaded once per sign-in; refreshAccess() after a
  // request, a cancel or a review. null before the migration is live -> the old rule (admins only) stays in force.
  const [access, setAccess] = useState(null)
  const [accessReady, setAccessReady] = useState(false)
  const [accessError, setAccessError] = useState('')
  const refreshAccess = useCallback(async () => {
    if (!uid) { setAccess(null); setAccessReady(true); setAccessError(''); return null }
    try {
      const a = await myAccess()
      setAccess(a); setAccessError('')
      return a
    } catch (e) {
      setAccessError(e?.code || 'gate_unavailable')
      return null
    } finally { setAccessReady(true) }
  }, [uid])
  useEffect(() => { setAccessReady(false); refreshAccess() }, [refreshAccess])

  // Approved while the app is open: look again when the tab / window comes back to the front (at most once every 30 seconds), and on demand
  // (checkAccess, used by the "Check status" button and its poll). Quiet: a failed look never replaces access we already have, and an answer
  // that did not change does not re-render the app.
  const lastLook = useRef(0)
  const checkAccess = useCallback(async () => {
    if (!uid || mock) return null
    lastLook.current = Date.now()
    try {
      const a = await myAccess()
      setAccess((old) => (JSON.stringify(old) === JSON.stringify(a) ? old : a))
      setAccessError('')
      return a
    } catch { return null }
  }, [uid, mock])
  useEffect(() => {
    if (!uid || mock) return undefined
    lastLook.current = Date.now()
    const onBack = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (Date.now() - lastLook.current < ACCESS_LOOK_GAP_MS) return
      checkAccess()
    }
    window.addEventListener('focus', onBack)
    document.addEventListener('visibilitychange', onBack)
    return () => { window.removeEventListener('focus', onBack); document.removeEventListener('visibilitychange', onBack) }
  }, [uid, mock, checkAccess])

  // my_account_status(): active / restricted / banned and whether new events still need approval. null before the migration is live
  // (everyone counts as active, as before) and while signed out. A blocked account sees a message instead of the post flows.
  const [account, setAccount] = useState(null)
  const refreshAccount = useCallback(async () => {
    if (!uid || mock) { setAccount(null); return null }
    try { const a = await myAccountStatus(); setAccount(a); return a } catch { return null }
  }, [uid, mock])
  useEffect(() => { refreshAccount() }, [refreshAccount])

  const admin = mock ? mock === 'admin' : (isAdmin || access?.is_admin === true)
  const canCreate = access ? access.can_create === true : admin

  const value = useMemo(() => ({
    ready: mock ? true : ready,
    session,
    user,
    isAdmin: admin,
    access,
    accessReady,
    accessError,
    canCreate,
    roles: access?.roles || [],
    refreshAccess,
    checkAccess,
    account,
    refreshAccount,
    accessToken: session?.access_token || null,
    // captchaToken: the Turnstile token from the form (undefined when the site has no site key set)
    async signInWithPassword(email, password, captchaToken) {
      await signInWithPasswordCall(supabase, email, password, captchaToken)
    },
    async signUp(email, password, next, captchaToken, marketing) {
      return signUpWithPasswordCall(supabase, email, password, window.location.origin, next, captchaToken, marketing)
    },
    async resetPassword(email, captchaToken) {
      await requestPasswordResetCall(supabase, email, window.location.origin, captchaToken)
    },
    async updatePassword(password) {
      await updatePasswordCall(supabase, password)
    },
    async signInWithEmail(email, next, captchaToken) {
      const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: authRedirectUrl(window.location.origin, next), ...captchaOptions(captchaToken) } })
      if (error) throw new Error(friendlyAuthError(error))
    },
    // Guests on a claim or checkout: a 6-digit code to the e-mail (creates the account the first time), then check it. The session arrives through onAuthStateChange.
    async sendEmailCode(email, next, captchaToken) { return sendEmailCodeCall(supabase, email, window.location.origin, next, captchaToken) },
    async verifyEmailCode(email, code) { return verifyEmailCodeCall(supabase, email, code) },
    // provider: the Supabase id (google | facebook | apple | x | twitter). next: where to come back to (same-origin path, validated).
    // opts.scopes: extra OAuth scopes (Facebook: 'email public_profile').
    async signInWithProvider(provider, next, opts) {
      let store = null
      try { store = window.sessionStorage } catch { /* blocked */ }
      rememberOAuthNext(store, next)
      const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: authRedirectUrl(window.location.origin, next), ...(opts?.scopes ? { scopes: opts.scopes } : {}) } })
      if (error) { forgetOAuthNext(store); throw new Error(friendlyAuthError(error)) }
    },
    // Sign in with phone: text a 6-digit code (creates the account the first time), then check it. The session arrives through onAuthStateChange.
    async sendPhoneCode(phone, captchaToken) { return sendPhoneCodeCall(supabase, phone, captchaToken) },
    async verifyPhoneCode(e164, token) { return verifyPhoneCodeCall(supabase, e164, token) },
    // Phone-only accounts: the name and the email for tickets and receipts, kept in user_metadata (full_name, contact_email).
    async saveContact(details) { await saveContactCall(supabase, details) },
    async signOut() { await supabase.auth.signOut() },
  }), [ready, session, user, admin, access, accessReady, accessError, canCreate, refreshAccess, checkAccess, account, refreshAccount, mock])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const v = useContext(AuthContext)
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>')
  return v
}

// Bearer for our own endpoints (analyse-flyer, /api/fingerprint): the user's JWT when signed in, else the anon key.
export async function currentAccessToken() {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token || null
}
