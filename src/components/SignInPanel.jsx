import { useRef, useState } from 'react'
import { OPT_IN_HINT, OPT_IN_LABEL } from '../lib/emailMarketing'
import { useAuth } from '../lib/auth'
import {
  emailFieldProps, passwordFieldProps, isEmail,
  captchaEnabled, CAPTCHA_WAIT, CAPTCHA_LOAD_FAILED,
} from '../lib/authCore'
import Captcha, { TURNSTILE_SITE_KEY } from './Captcha'
import PasswordChecklist from './PasswordChecklist'
import SocialSignIn from './SocialSignIn'
import { PASSWORD_HINT, passwordMeetsRules, passwordProblem } from '../lib/passwordPolicy'

const fieldClass = 'w-full min-h-[48px] rounded-control bg-raised px-3 text-base'
const btnClass = 'w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60'
const linkClass = 'text-sm text-brand underline-offset-2 hover:underline'

// Email + password sign-in (password managers can save it). Create-account and forgot-password sit on the same card.
// Continue with Google / Facebook / Apple / X / phone shows for the providers switched on in Supabase (see SocialSignIn). next = where to land after
// signing in (the page the panel is on when it isn't given, e.g. the sign-in sheet on an event card).
export default function SignInPanel({ next = '/', title = 'Sign in to post', blurb = 'Events are owned by whoever posts them, so you can edit, update or remove yours later.' }) {
  const auth = useAuth()
  const [mode, setMode] = useState('signin') // signin | signup | forgot | check-email
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [marketing, setMarketing] = useState(false) // "Email me about upcoming High Energy events": optional, never pre-ticked
  const [error, setError] = useState('')
  const [checkBlurb, setCheckBlurb] = useState('')
  const [phoneMode, setPhoneMode] = useState(false)   // the phone steps replace the email form while they are open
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
        const result = await auth.signUp(email, password, next !== '/' ? next : undefined, captchaToken || undefined, marketing)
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

      {(mode === 'signin' || mode === 'signup') && <SocialSignIn next={next === '/' ? undefined : next} onError={setError} onPhoneMode={setPhoneMode} dividerText={mode === 'signup' ? 'or create one with your email' : 'or use your email'} />}

      {phoneMode ? null : mode === 'check-email' ? (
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
          {mode === 'signup' && (
            <label className="flex items-start gap-3 text-[13.5px] leading-snug text-gray-300" data-testid="marketing-optin">
              <input type="checkbox" checked={marketing} onChange={e => setMarketing(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--brand))]" data-testid="marketing-optin-box" />
              <span>{OPT_IN_LABEL}<span className="mt-0.5 block text-[12px] text-gray-500">{OPT_IN_HINT}</span></span>
            </label>
          )}
          {captchaOn && <Captcha key={mode} ref={captchaRef} siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} onError={() => setError(CAPTCHA_LOAD_FAILED)} />}
          <button type="submit" disabled={busy || (mode === 'signup' && !passwordMeetsRules(password))} className={btnClass}>
            {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Sign in'}
          </button>
        </form>
      )}

      {!phoneMode && mode === 'signin' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className={linkClass} onClick={() => switchMode('forgot')}>Forgot password?</button>
          <button type="button" className={linkClass} onClick={() => switchMode('signup')}>Create an account</button>
        </div>
      )}
      {!phoneMode && (mode === 'signup' || mode === 'forgot' || mode === 'check-email') && (
        <button type="button" className={linkClass} onClick={() => switchMode('signin')}>Back to sign in</button>
      )}

      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </section>
  )
}
