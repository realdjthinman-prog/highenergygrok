import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import {
  authRedirectUrl, friendlyAuthError,
  signInWithPassword as signInWithPasswordCall,
  signUpWithPassword as signUpWithPasswordCall,
  requestPasswordReset as requestPasswordResetCall,
  updatePassword as updatePasswordCall,
} from './authCore'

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

  const uid = session?.user?.id || null
  useEffect(() => {
    if (!uid) { setIsAdmin(false); return }
    let live = true
    supabase.rpc('he_is_admin').then(({ data }) => { if (live) setIsAdmin(data === true) }, () => {})
    return () => { live = false }
  }, [uid])

  const value = useMemo(() => ({
    ready,
    session,
    user: session?.user || null,
    isAdmin,
    accessToken: session?.access_token || null,
    async signInWithPassword(email, password) {
      await signInWithPasswordCall(supabase, email, password)
    },
    async signUp(email, password) {
      return signUpWithPasswordCall(supabase, email, password, window.location.origin)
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
  }), [ready, session, isAdmin])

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
