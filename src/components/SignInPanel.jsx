import { useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import {
  AUTH_OAUTH_ENABLED, AUTH_PROVIDERS,
  emailFieldProps, passwordFieldProps, isEmail,
  captchaEnabled, CAPTCHA_WAIT, CAPTCHA_LOAD_FAILED,
} from '../lib/authCore'
import Captcha, { TURNSTILE_SITE_KEY } from './Captcha'
import PasswordChecklist from './PasswordChecklist'
import { PASSWORD_HINT, passwordMeetsRules, passwordProblem } from '../lib/passwordPolicy'

const fieldClass = 'w-full min-h-[48px] rounded-control bg-raised px-3 text-base'
const btnClass = 'w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60'
const linkClass = 'text-sm text-brand underline-offset-2 hover:underline'

// Email + password sign-in (password managers can save it). Create-account and forgot-password sit on the same card.
// Google / Apple stay hidden until AUTH_OAUTH_ENABLED is switched on. `next` is where to land after signing in.
export default function SignInPanel({ next = '/', title = 'Sign in to post', blurb = 'Events are owned by whoever posts them, so you can edit, update or remove yours later.' }) {
  const auth = useAuth()
  const [mode, setMode] = useState('signin') // signin | signup | forgot | check-email
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [checkBlurb, setCheckBlurb] = useState('')
  // Bot check (Cloudflare Turnstile): sign in, create account and forgot password all send its token. Off when no site key is set.
  const captchaOn = captchaEnabled(TURNSTILE_SITE_KEY)
  const [captchaToken, setCaptchaToken] = useState('')
  const captchaRef = useRef(null)
  const freshCaptcha = () => { setCaptchaToken(''); captchaRef.current?.reset() }   // tokens are single use: every failed try needs a new one

  function switchMode(m) {
    setMode(m)
    setError('')
    setPassword('')
    setCaptchaToken('')
  }

  async function onSubmit(e) {
    e.preventDefault()
    if (!isEmail(email)) return setError('Enter your email address.')
    if (mode === 'signup' && !passwordMeetsRules(password)) return setError(passwordProblem(password) || PASSWORD_HINT)
    if (captchaOn && !captchaToken) return setError(CAPTCHA_WAIT)
    setBusy(true); setError('')
    try {
      if (mode === 'signin') {
        await auth.signInWithPassword(email, password, captchaToken || undefined)
      } else if (mode === 'signup') {
        const result = await auth.signUp(email, password, next !== '/' ? next : undefined, captchaToken || undefined)
        if (result?.needsEmailConfirm) {
          setCheckBlurb(`Check ${email.trim()} to confirm your account, then come back and sign in.`)
          setMode('check-email')
        }
      } else if (mode === 'forgot') {
        await auth.resetPassword(email, captchaToken || undefined)
        setCheckBlurb(`Check ${email.trim()} for a link to choose a new password.`)
        setMode('check-email')
      }
    } catch (err) {
      setError(err.message)
      freshCaptcha()
    } finally {
      setBusy(false)
    }
  }

  async function provider(id) {
    setBusy(true); setError('')
    try { await auth.signInWithProvider(id, next) } catch (err) { setError(err.message); setBusy(false) }
  }

  const heading = mode === 'signup' ? 'Create an account' : mode === 'forgot' ? 'Reset your password' : title
  const passwordKind = mode === 'signup' ? 'new' : 'current'

  return (
    <section className="card p-5 space-y-4" aria-label="Sign in" data-testid="sign-in-panel">
      <div>
        <h2 className="font-display text-xl font-bold">{heading}</h2>
        {mode === 'signin' && blurb && <p className="mt-1 text-sm text-gray-400">{blurb}</p>}
        {mode === 'signup' && <p className="mt-1 text-sm text-gray-400">{PASSWORD_HINT} Your browser can save it.</p>}
        {mode === 'forgot' && <p className="mt-1 text-sm text-gray-400">We’ll email you a link to choose a new password.</p>}
      </div>

      {mode === 'check-email' ? (
        <p className="rounded-control bg-brand/10 p-3 text-sm text-brand" role="status">{checkBlurb}</p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-3">
          <div className="space-y-1">
            <label className="block text-sm text-gray-300" htmlFor="email">Email</label>
            <input {...emailFieldProps} required value={email} onChange={e => setEmail(e.target.value)}
              className={fieldClass} placeholder="you@example.com" />
          </div>
          {mode !== 'forgot' && (
            <div className="space-y-1">
              <label className="block text-sm text-gray-300" htmlFor="password">Password</label>
              <input {...passwordFieldProps(passwordKind)} required value={password} onChange={e => setPassword(e.target.value)}
                className={fieldClass} aria-describedby={mode === 'signup' ? 'signup-password-rules' : undefined} />
              {mode === 'signup' && <PasswordChecklist password={password} id="signup-password-rules" />}
            </div>
          )}
          {captchaOn && <Captcha key={mode} ref={captchaRef} siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} onError={() => setError(CAPTCHA_LOAD_FAILED)} />}
          <button type="submit" disabled={busy || (mode === 'signup' && !passwordMeetsRules(password))} className={btnClass}>
            {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Sign in'}
          </button>
        </form>
      )}

      {mode === 'signin' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className={linkClass} onClick={() => switchMode('forgot')}>Forgot password?</button>
          <button type="button" className={linkClass} onClick={() => switchMode('signup')}>Create an account</button>
        </div>
      )}
      {(mode === 'signup' || mode === 'forgot' || mode === 'check-email') && (
        <button type="button" className={linkClass} onClick={() => switchMode('signin')}>Back to sign in</button>
      )}

      {AUTH_OAUTH_ENABLED && mode === 'signin' && (
        <>
          <div className="flex items-center gap-3 text-xs text-gray-500"><span className="h-px flex-1 bg-white/10" />or<span className="h-px flex-1 bg-white/10" /></div>
          <div className="space-y-2">
            {AUTH_PROVIDERS.map(p => (
              <button key={p.id} type="button" onClick={() => provider(p.id)} disabled={busy}
                className={`w-full min-h-[48px] rounded-control font-semibold disabled:opacity-60 ${p.id === 'apple' ? 'bg-white text-black' : 'bg-raised text-white ring-1 ring-white/15'}`}>
                {busy ? 'Opening…' : p.label}
              </button>
            ))}
          </div>
        </>
      )}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </section>
  )
}
