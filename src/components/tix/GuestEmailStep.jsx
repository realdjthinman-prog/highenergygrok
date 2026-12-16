import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../lib/auth'
import { emailFieldProps, isEmail, maskEmail, captchaEnabled, CAPTCHA_WAIT, CAPTCHA_LOAD_FAILED } from '../../lib/authCore'
import { otpDigits, isOtp, resendLeft, OTP_LENGTH } from '../../lib/phoneAuth'
import { OPT_IN_LABEL, OPT_IN_HINT } from '../../lib/emailMarketing'
import { markFinishAccount, rememberGuestClaim } from '../../lib/guestClaim'
import Captcha, { TURNSTILE_SITE_KEY } from '../Captcha'
import { GoldButton } from './TixUi'
import { MailIcon, TicketIcon, LockIcon, CheckIcon, RefreshIcon, PencilIcon, KeyIcon } from '../Icons'

// A signed-out guest on a claim link: 1) e-mail + the promo box (unchecked) + Claim / Continue to pay, 2) the 6-digit code from the e-mail.
// The code signs them in (Supabase creates the account the first time); the page then claims as that account. No ticket before the code.
// onMore opens the other ways to sign in (Google, password, phone).
export default function GuestEmailStep({ passKey, next, paid = false, cta, onMore }) {
  const auth = useAuth()
  const [step, setStep] = useState('email')   // email | code
  const [email, setEmail] = useState('')
  const [optIn, setOptIn] = useState(false)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sentAt, setSentAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const tried = useRef('')
  const codeRef = useRef(null)
  const captchaOn = captchaEnabled(TURNSTILE_SITE_KEY)
  const [captchaToken, setCaptchaToken] = useState('')
  const captchaRef = useRef(null)
  useEffect(() => { if (step === 'code') codeRef.current?.focus() }, [step])
  useEffect(() => {
    if (step !== 'code') return undefined
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [step])
  const left = resendLeft(sentAt, now)

  async function send(e) {
    e?.preventDefault?.()
    if (!isEmail(email)) return setError('Enter your email address.')
    if (captchaOn && !captchaToken) return setError(CAPTCHA_WAIT)
    setBusy(true); setError('')
    try {
      await auth.sendEmailCode(email, next, captchaToken || undefined)
      rememberGuestClaim(passKey, optIn, email)
      setSentAt(Date.now()); setNow(Date.now()); setCode(''); tried.current = ''; setStep('code')
    } catch (err) { setError(err.message) }
    if (captchaOn) { setCaptchaToken(''); captchaRef.current?.reset() }
    setBusy(false)
  }
  async function verify(value) {
    if (busy || !isOtp(value)) return
    if (!name.trim()) return setError('Add the name for the ticket.')
    tried.current = otpDigits(value)
    setBusy(true); setError('')
    try { markFinishAccount(); rememberGuestClaim(passKey, optIn, email, name); await auth.verifyEmailCode(email, value) } catch (err) {
      setError(err.message); setCode(''); tried.current = ''; setBusy(false); codeRef.current?.focus()
    }
    // success: the session arrives through the auth listener and the page claims; the button stays busy
  }
  const onCode = (raw) => { const v = otpDigits(raw); setCode(v); if (v.length === OTP_LENGTH && tried.current !== v && name.trim()) verify(v) }   // the 6th digit checks it once a name is in
  const field = 'h-14 w-full rounded-2xl bg-white/[0.07] pl-12 pr-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-brand/60'
  const ghost = 'inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] text-white/60 ring-1 ring-white/10 disabled:opacity-45'

  if (step === 'code') return (
    <div className="mt-5 space-y-3 rounded-[22px] border border-brand/35 bg-brand/[0.05] p-3.5" data-testid="guest-email" data-step="code">
      <div className="flex items-center gap-3"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg"><MailIcon width="22" height="22" /></span>
        <div className="min-w-0"><p className="font-display text-[20px] font-semibold leading-tight">Check your email</p><p className="truncate text-[13.5px] text-white/50" role="status">Code sent to {maskEmail(email)}</p></div></div>
      <input ref={codeRef} name="one-time-code" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={OTP_LENGTH + 2}
        value={code} onChange={(e) => onCode(e.target.value)} placeholder="000000" aria-label="6-digit code"
        className="h-16 w-full rounded-2xl bg-white/[0.07] text-center font-mono text-[28px] tracking-[0.45em] outline-none ring-1 ring-white/10 placeholder:text-white/20 focus:ring-brand/60" data-testid="guest-code" />
      <input value={name} onChange={(e) => setName(e.target.value.slice(0, 80))} placeholder="Name on the ticket" aria-label="Name on the ticket" autoComplete="name"
        className="h-12 w-full rounded-2xl bg-white/[0.05] px-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-brand/60" data-testid="guest-name" />
      <GoldButton icon={CheckIcon} busy={busy} disabled={!isOtp(code) || !name.trim()} onClick={() => verify(code)} data-testid="guest-verify">{paid ? 'Verify and pay' : 'Verify and claim'}</GoldButton>
      <div className="flex items-center justify-between gap-2">
        <button type="button" className={ghost} onClick={() => { if (left === 0) send() }} disabled={left > 0 || busy} aria-label="Send a new code" data-testid="guest-resend">
          <RefreshIcon width="15" height="15" />{left > 0 ? Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') : 'New code'}</button>
        <button type="button" className={ghost} onClick={() => { setStep('email'); setError(''); setCode('') }} disabled={busy} aria-label="Change email" data-testid="guest-change"><PencilIcon width="15" height="15" />Email</button>
      </div>
      {captchaOn && <Captcha ref={captchaRef} siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} onError={() => setError(CAPTCHA_LOAD_FAILED)} />}
      {error && <p className="text-center text-sm text-red-300" role="alert" data-testid="guest-error">{error}</p>}
    </div>
  )
  return (
    <form onSubmit={send} className="mt-5 space-y-3 rounded-[22px] border border-brand/35 bg-brand/[0.05] p-3.5" data-testid="guest-email" data-step="email" noValidate>
      <label className="relative block"><MailIcon width="19" height="19" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/55" />
        <input {...emailFieldProps} required value={email} onChange={(e) => { setEmail(e.target.value); setError('') }} placeholder="Email" aria-label="Email" className={field} data-testid="guest-email-input" /></label>
      <label className="flex items-start gap-3 px-1 text-[13.5px] leading-snug text-white/70" data-testid="marketing-optin">
        <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--brand))]" data-testid="marketing-optin-box" />
        <span>{OPT_IN_LABEL}<span className="mt-0.5 block text-[12px] text-white/45">{OPT_IN_HINT}</span></span>
      </label>
      {captchaOn && <Captcha ref={captchaRef} siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} onError={() => setError(CAPTCHA_LOAD_FAILED)} />}
      <GoldButton type="submit" icon={paid ? LockIcon : TicketIcon} busy={busy} data-testid="guest-continue">{cta || (paid ? 'Continue to pay' : 'Claim')}</GoldButton>
      {error && <p className="text-center text-sm text-red-300" role="alert" data-testid="guest-error">{error}</p>}
      <div className="flex items-center justify-between gap-2 px-1">
        <p className="text-[12px] text-white/45">We email you a 6-digit code.</p>
        {onMore && <button type="button" onClick={onMore} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] text-white/60 ring-1 ring-white/10" aria-label="Other ways to sign in" data-testid="guest-more"><KeyIcon width="15" height="15" />Sign in</button>}
      </div>
    </form>
  )
}
