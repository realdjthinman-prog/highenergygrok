import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { safeNext } from '../lib/authCore'
import SignInPanel from '../components/SignInPanel'

// /signin?next=/create : the magic link and OAuth providers come back here; once the session exists, go on to `next`.
export default function SignIn() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const { ready, user } = useAuth()
  const nav = useNavigate()
  const failed = params.get('error_description') || (typeof window !== 'undefined' && new URLSearchParams(window.location.hash.slice(1)).get('error_description'))
  useEffect(() => { if (ready && user) nav(next, { replace: true }) }, [ready, user, next, nav])
  return (
    <div className="mx-auto max-w-xl space-y-3">
      {failed && <p className="card p-3 text-sm text-red-400" role="alert">Sign-in didn’t finish: {failed}</p>}
      {ready && user ? <p className="p-6 text-sm text-gray-400" role="status">Signed in. Taking you back…</p> : <SignInPanel next={next} title="Sign in" blurb="" />}
    </div>
  )
}
