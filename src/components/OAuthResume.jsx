import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { looksLikeOAuthReturn, takeOAuthNext } from '../lib/socialAuth'

// Safety net for the social sign-in round trip. Normally the provider returns to /signin?next=..., and /signin sends the person on.
// If Supabase's redirect allow-list doesn't include that URL, it returns to the Site URL (any page) with the session in the #fragment;
// then, once the session is there, this sends them to the page they started from. Does nothing on ordinary page loads.
export default function OAuthResume() {
  const { ready, user } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const returning = useRef(typeof window !== 'undefined' && looksLikeOAuthReturn(window.location))
  const done = useRef(false)
  useEffect(() => {
    if (!returning.current || done.current || !ready || !user) return
    done.current = true
    let store = null
    try { store = window.sessionStorage } catch { /* blocked */ }
    const next = takeOAuthNext(store)
    if (next && next !== loc.pathname + loc.search) nav(next, { replace: true })
  }, [ready, user, nav, loc.pathname, loc.search])
  return null
}
