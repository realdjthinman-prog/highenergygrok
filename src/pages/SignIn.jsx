import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { safeNext } from '../lib/authCore'
import { oauthReturnProblem, forgetOAuthNext } from '../lib/socialAuth'
import SignInPanel from '../components/SignInPanel'

// /signin?next=/create : the magic link and OAuth providers come back here; once the session exists, go on to `next`.
export default function SignIn() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const { ready, user } = useAuth()
  const nav = useNavigate()
  // Back from a provider (Google, Facebook, Apple, X) with an error: cancelled, no email shared, expired, or a plain failure.
  const problem = typeof window !== 'undefined' ? oauthReturnProblem({ search: window.location.search, hash: window.location.hash }) : null
  useEffect(() => {
    if (problem) { try { forgetOAuthNext(window.sessionStorage) } catch { /* blocked */ } }
  }, [problem])
  useEffect(() => {
    if (ready && user) { try { forgetOAuthNext(window.sessionStorage) } catch { /* blocked */ } nav(next, { replace: true }) }
  }, [ready, user, next, nav])
  return (
    <div className="mx-auto max-w-xl space-y-3">
      {problem && <p className="card p-3 text-sm text-red-400" role="alert" data-testid="signin-problem" data-kind={problem.kind}>{problem.message}</p>}
      {ready && user ? <p className="p-6 text-sm text-gray-400" role="status">Signed in. Taking you back…</p> : <SignInPanel next={next} title="Sign in" blurb="" />}
    </div>
  )
}
