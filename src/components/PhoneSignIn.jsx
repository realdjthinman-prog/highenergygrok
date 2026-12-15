import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import { captchaEnabled, CAPTCHA_WAIT, CAPTCHA_LOAD_FAILED } from '../lib/authCore'
import { normalizePhone, formatTyping, maskPhone, PHONE_HINT } from '../lib/phoneNumber'
import { otpDigits, isOtp, resendLeft, OTP_LENGTH, RESEND_SECONDS } from '../lib/phoneAuth'
import Captcha, { TURNSTILE_SITE_KEY } from './Captcha'

// "Continue with phone": 1) the phone number, 2) the 6-digit code from the text. Built from a div and buttons (no form element): the claim page sign-in card is already a form.
// On success Supabase stores the session and the app's auth state changes, exactly like the other methods, so whoever is hosting this
// (the /signin page with its ?next=, the sign-in sheet, the claim page) carries on the same way. variant matches SocialSignIn's two looks.
export default function PhoneSignIn({ variant = 'panel', onBack }) {
  const auth = useAuth()
  const [step, setStep] = useState('enter')        // enter | code
  const [typed, setTyped] = useState('')
  const [e164, setE164] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sentAt, setSentAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const phoneRef = useRef(null)
  const codeRef = useRef(null)
  const tried = useRef('')                          // the code we last checked, so one 6-digit entry is checked once
  const captchaOn = captchaEnabled(TURNSTILE_SITE_KEY)
  const [captchaToken, setCaptchaToken] = useState('')
  const captchaRef = useRef(null)
  const freshCaptcha = () => { setCaptchaToken(''); captchaRef.current?.reset() }   // a Turnstile token works once

  useEffect(() => { (step === 'enter' ? phoneRef : codeRef).current?.focus() }, [step])
  useEffect(() => {
    if (step !== 'code') return undefined
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [step])
  const left = resendLeft(sentAt, now)

  async function send(number) {
    if (captchaOn && !captchaToken) return setError(CAPTCHA_WAIT)
    setBusy(true); setError('')
    try {
      const sent = await auth.sendPhoneCode(number, captchaToken || undefined)
      setE164(sent); setSentAt(Date.now()); setNow(Date.now()); setCode(''); tried.current = ''; setStep('code')
    } catch (err) { setError(err.message) }
    if (captchaOn) freshCaptcha()
    setBusy(false)
  }
  function onSend() {
    const n = normalizePhone(typed)
    if (!n.ok) return setError(n.error)
    return send(n.e164)
  }
  async function verify(value) {
    if (busy || !isOtp(value)) return
    tried.current = otpDigits(value)
    setBusy(true); setError('')
    try { await auth.verifyPhoneCode(e164, value) } catch (err) {
      setError(err.message); setCode(''); tried.current = ''; setBusy(false); codeRef.current?.focus()
    }
    // success: the session arrives through the auth listener and the host moves on; leave the button on "Signing in…"
  }
  function onCode(raw) {
    const v = otpDigits(raw)
    setCode(v)
    if (v.length === OTP_LENGTH && tried.current !== v) verify(v)   // the 6th digit checks it: no extra tap
  }
  const resend = () => { if (left === 0 && !busy) send(e164) }
  const changeNumber = () => { setStep('enter'); setError(''); setCode(''); tried.current = '' }
  const enterKey = (fn) => (e) => { if (e.key === 'Enter') { e.preventDefault(); fn() } }

  const claim = variant === 'claim'
  const field = claim
    ? 'h-14 w-full rounded-2xl bg-white/[0.07] px-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-brand/60'
    : 'w-full min-h-[48px] rounded-control bg-raised px-3 text-base'
  const primary = claim
    ? 'flex h-14 w-full items-center justify-center rounded-2xl bg-brand text-[16px] font-bold text-brand-fg disabled:opacity-60'
    : 'w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60'
  const link = 'text-sm text-brand underline-offset-2 hover:underline disabled:opacity-50 disabled:no-underline'
  const intl = typed.trim().startsWith('+')

  return (
    <div className="space-y-3" data-testid="phone-signin" data-step={step} data-variant={variant}>
      {step === 'enter' ? (
        <>
          <div className="space-y-1">
            <label className="block text-sm text-gray-300" htmlFor="phone">Phone number</label>
            <div className="flex gap-2">
              {!intl && <span className={`flex shrink-0 items-center px-3 text-base text-gray-300 ${claim ? 'rounded-2xl bg-white/[0.07] ring-1 ring-white/10' : 'rounded-control bg-raised'}`} aria-hidden="true">+1</span>}
              <input ref={phoneRef} id="phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" value={typed}
                onChange={e => { setTyped(formatTyping(e.target.value)); setError('') }} onKeyDown={enterKey(onSend)}
                placeholder={intl ? '+44 20 7946 0958' : '(555) 123-4567'} aria-describedby="phone-hint" className={field} data-testid="phone-input" />
            </div>
            <p id="phone-hint" className="text-xs text-gray-500">{PHONE_HINT}</p>
          </div>
          {captchaOn && <Captcha ref={captchaRef} siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} onError={() => setError(CAPTCHA_LOAD_FAILED)} />}
          <button type="button" onClick={onSend} disabled={busy} className={primary} data-testid="phone-send">{busy ? 'Sending…' : 'Text me a code'}</button>
          <p className="text-xs leading-snug text-gray-500">We text you a one-time code to sign in. Message and data rates may apply. We use your number only to sign you in.</p>
        </>
      ) : (
        <>
          <div className="space-y-1">
            <label className="block text-sm text-gray-300" htmlFor="phone-code">Enter the 6-digit code</label>
            <p className="text-xs text-gray-500" role="status">We texted a code to {maskPhone(e164)}. It can take a minute to arrive.</p>
            <input ref={codeRef} id="phone-code" name="one-time-code" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={OTP_LENGTH + 2}
              value={code} onChange={e => onCode(e.target.value)} onKeyDown={enterKey(() => verify(code))} placeholder="123456" aria-label="6-digit code"
              className={`${field} text-center font-mono text-2xl tracking-[0.5em]`} data-testid="phone-code" />
          </div>
          {captchaOn && <Captcha ref={captchaRef} siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} onError={() => setError(CAPTCHA_LOAD_FAILED)} />}
          <button type="button" onClick={() => verify(code)} disabled={busy || !isOtp(code)} className={primary} data-testid="phone-verify">{busy ? 'Signing in…' : 'Verify and sign in'}</button>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className={link} onClick={resend} disabled={left > 0 || busy} data-testid="phone-resend">
              {left > 0 ? `Resend code in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Resend code'}
            </button>
            <button type="button" className={link} onClick={changeNumber} disabled={busy}>Use a different number</button>
          </div>
        </>
      )}
      {error && <p className="text-sm text-red-400" role="alert" data-testid="phone-error">{error}</p>}
      <button type="button" className={link} onClick={onBack} disabled={busy && step === 'code'} data-testid="phone-back">Back to other sign-in options</button>
    </div>
  )
}
