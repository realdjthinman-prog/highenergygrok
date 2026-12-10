import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { passwordFieldProps, recoveryReady, safeNext } from '../lib/authCore'
import PasswordChecklist from '../components/PasswordChecklist'
import { PASSWORD_HINT, passwordMeetsRules, passwordProblem } from '../lib/passwordPolicy'

const fieldClass = 'w-full min-h-[48px] rounded-control bg-raised px-3 text-base'
const btnClass = 'w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60'

// /reset-password : the email from "Forgot password?" lands here with a recovery session in the URL hash.
export default function ResetPassword() {
  const auth = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [state, setState] = useState('waiting')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  useEffect(() => {
    const hash = typeof window !== 'undefined' ? new URLSearchParams(window.location.hash.slice(1)) : new URLSearchParams()
    const hashError = hash.get('error_description') || hash.get('error') || ''
    let event = null
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => {
      event = e
      setState(recoveryReady({ event: e, session: s, hashError }))
    })
    supabase.auth.getSession().then(({ data }) => {
      setState((cur) => cur === 'ready' ? cur : recoveryReady({ event, session: data.session, hashError }))
    })
    const t = setTimeout(() => setState((cur) => cur === 'waiting' ? 'error' : cur), 5000)
    return () => { sub?.subscription?.unsubscribe(); clearTimeout(t) }
  }, [])

  async function onSubmit(e) {
    e.preventDefault()
    if (!passwordMeetsRules(password)) return setError(passwordProblem(password) || PASSWORD_HINT)
    setBusy(true); setError('')
    try {
      await auth.updatePassword(password)
      setDone(true)
      nav(next, { replace: true })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-xl">
      <section className="card p-5 space-y-4" aria-label="Set a new password" data-testid="reset-password">
        <div>
          <h2 className="font-display text-xl font-bold">Set a new password</h2>
          <p className="mt-1 text-sm text-gray-400">{PASSWORD_HINT} Your browser can save it.</p>
        </div>
        {state === 'waiting' && <p className="text-sm text-gray-400" role="status">Opening your reset link…</p>}
        {state === 'error' && !done && (
          <p className="text-sm text-red-400" role="alert">
            This reset link is invalid or has expired. <Link className="text-brand underline-offset-2 hover:underline" to="/signin">Request a new one</Link> from the sign-in page.
          </p>
        )}
        {state === 'ready' && !done && (
          <form onSubmit={onSubmit} className="space-y-3">
            <div className="space-y-1">
              <label className="block text-sm text-gray-300" htmlFor="password">New password</label>
              <input {...passwordFieldProps('new')} required value={password} onChange={e => setPassword(e.target.value)}
                className={fieldClass} aria-describedby="reset-password-rules" />
              <PasswordChecklist password={password} id="reset-password-rules" />
            </div>
            <button type="submit" disabled={busy || !passwordMeetsRules(password)} className={btnClass}>{busy ? 'Saving…' : 'Save password and sign in'}</button>
          </form>
        )}
        {done && <p className="text-sm text-brand" role="status">Password saved. Taking you back…</p>}
        {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      </section>
    </div>
  )
}
