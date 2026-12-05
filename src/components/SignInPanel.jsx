import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { AUTH_PROVIDERS, isEmail } from '../lib/authCore'

// Email magic link + Google + Apple. `next` is where to land after signing in.
export default function SignInPanel({ next = '/', title = 'Sign in to post', blurb = 'Events are owned by whoever posts them, so you can edit, update or remove yours later.' }) {
  const auth = useAuth()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  async function sendLink(e) {
    e.preventDefault()
    if (!isEmail(email)) return setError('Enter your email address.')
    setBusy('email'); setError('')
    try { await auth.signInWithEmail(email, next); setSent(true) } catch (err) { setError(err.message) } finally { setBusy('') }
  }
  async function provider(id) {
    setBusy(id); setError('')
    try { await auth.signInWithProvider(id, next) } catch (err) { setError(err.message); setBusy('') }
  }

  return (
    <section className="card p-5 space-y-4" aria-label="Sign in" data-testid="sign-in-panel">
      <div>
        <h2 className="font-display text-xl font-bold">{title}</h2>
        {blurb && <p className="mt-1 text-sm text-gray-400">{blurb}</p>}
      </div>
      {sent ? (
        <p className="rounded-control bg-brand/10 p-3 text-sm text-brand" role="status">Check {email.trim()} for a sign-in link. You can close this tab after you tap it.</p>
      ) : (
        <form onSubmit={sendLink} className="space-y-2">
          <label className="block text-sm text-gray-300" htmlFor="signin-email">Email</label>
          <input id="signin-email" type="email" autoComplete="email" inputMode="email" value={email} onChange={e => setEmail(e.target.value)}
            className="w-full min-h-[48px] rounded-control bg-raised px-3 text-base" placeholder="you@example.com" />
          <button type="submit" disabled={!!busy} className="w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60">
            {busy === 'email' ? 'Sending…' : 'Email me a sign-in link'}
          </button>
        </form>
      )}
      <div className="flex items-center gap-3 text-xs text-gray-500"><span className="h-px flex-1 bg-white/10" />or<span className="h-px flex-1 bg-white/10" /></div>
      <div className="space-y-2">
        {AUTH_PROVIDERS.map(p => (
          <button key={p.id} type="button" onClick={() => provider(p.id)} disabled={!!busy}
            className={`w-full min-h-[48px] rounded-control font-semibold disabled:opacity-60 ${p.id === 'apple' ? 'bg-white text-black' : 'bg-raised text-white ring-1 ring-white/15'}`}>
            {busy === p.id ? 'Opening…' : p.label}
          </button>
        ))}
      </div>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </section>
  )
}
