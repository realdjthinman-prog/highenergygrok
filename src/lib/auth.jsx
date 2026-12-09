import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import {
  authRedirectUrl, friendlyAuthError,
  signInWithPassword as signInWithPasswordCall,
  signUpWithPassword as signUpWithPasswordCall,
  requestPasswordReset as requestPasswordResetCall,
  updatePassword as updatePasswordCall,
} from './authCore'
import { myAccess, FORCE_MOCK, mockState, MOCK_USER } from './rolesApi'

const AuthContext = createContext(null)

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
    accessToken: session?.access_token || null,
    async signInWithPassword(email, password) {
      await signInWithPasswordCall(supabase, email, password)
    },
    async signUp(email, password, next) {
      return signUpWithPasswordCall(supabase, email, password, window.location.origin, next)
    },
    async resetPassword(email) {
      await requestPasswordResetCall(supabase, email, window.location.origin)
    },
    async updatePassword(password) {
      await updatePasswordCall(supabase, password)
    },
    async signInWithEmail(email, next) {
      const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: authRedirectUrl(window.location.origin, next) } })
      if (error) throw new Error(friendlyAuthError(error))
    },
    async signInWithProvider(provider, next) {
      const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: authRedirectUrl(window.location.origin, next) } })
      if (error) throw new Error(friendlyAuthError(error))
    },
    async signOut() { await supabase.auth.signOut() },
  }), [ready, session, user, admin, access, accessReady, accessError, canCreate, refreshAccess, mock])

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
