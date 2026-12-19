import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { useProfile } from '../../lib/profileApi'
import { claimNameChoice } from '../../lib/ticketShareText'
import { claimPreview, claimSeat, ticketErrorText } from '../../lib/ticketApi'
import { initials, claimErrorView } from '../../lib/ticketEngine'
import { Chip, GoldButton, RoundBtn, evWhen, Empty } from '../../components/tix/TixUi'
import { flyerSrc } from '../../lib/flyer'
import FlyerImage from '../../components/FlyerImage'
import { CloseIcon, ShareIcon, MapPinIcon, QrIcon, LockIcon, CheckIcon, TicketIcon, RefreshIcon, CalendarPlusIcon, ClockIcon, UndoIcon, UserIcon, ArrowInIcon, CalendarIcon, CalendarXIcon, ChatIcon, KeyIcon, MailIcon, EyeIcon, EyeOffIcon } from '../../components/Icons'
import { shareLink } from '../../lib/share'
import { showToast } from '../../lib/toast'
import { emailFieldProps, passwordFieldProps, isEmail, captchaEnabled, CAPTCHA_WAIT, CAPTCHA_LOAD_FAILED } from '../../lib/authCore'
import Captcha, { TURNSTILE_SITE_KEY } from '../../components/Captcha'
import SocialSignIn from '../../components/SocialSignIn'
import { downloadIcs } from '../../lib/calendar'
import { useMarketingOptIn } from '../../lib/useMarketingOptIn'
import MarketingOptIn from '../../components/MarketingOptIn'
import { possessive, packageOccasion } from '../../lib/partyPackage'
import { seatNumberLabel } from '../../lib/passes'

// /claim/<token> (tix-09 claim, tix-10 "It's yours", tix-21 sign in, tix-22/23 the error states): the friend a ticket was sent to. Public
// preview (event, "from J. D.", tier); the claim itself needs sign-in and the terms box. Claiming moves the seat to them (one hop: it can't
// be sent again) with a fresh QR secret. The error screens come from `claimErrorView` (expired / already claimed / revoked / own ticket /
// already used / event over); the "Ask J. D." buttons open the phone's share sheet with a short message (there is no way to message them here).
const ERR_ICON = { clock: ClockIcon, check: CheckIcon, undo: UndoIcon, user: UserIcon, in: ArrowInIcon, 'calendar-x': CalendarXIcon, close: CloseIcon }
const ERR_LOOK = {
  amber: ['border-amber-400/35 bg-amber-400/[0.05]', 'bg-amber-400/15 text-amber-300 ring-amber-400/40'],
  red: ['border-red-400/30 bg-red-500/[0.05]', 'bg-red-500/15 text-red-300 ring-red-400/40'],
  grey: ['border-white/10 bg-white/[0.04]', 'bg-white/10 text-white/75 ring-white/15'],
}
function ClaimError({ view, p, nav }) {
  const ev = p?.event || {}
  const [look, dot] = ERR_LOOK[view.tone] || ERR_LOOK.grey
  const Icon = ERR_ICON[view.icon] || CloseIcon
  const act = async () => {
    const a = view.action
    if (a.id === 'tickets') nav('/tickets')
    else if (a.id === 'events') nav('/')
    else if (a.id === 'ask') { const how = await shareLink({ title: ev.title, text: a.text, url: `${window.location.origin}/e/${ev.id || ''}` }); if (how === 'copied') showToast({ text: 'Message copied', ms: 2500 }) }
  }
  const AIcon = view.action?.id === 'tickets' ? TicketIcon : view.action?.id === 'events' ? CalendarIcon : ChatIcon
  return (
    <div className="mx-auto max-w-sm pb-6" data-testid="claim-error" data-state={view.key}>
      <div className="mb-3 flex items-center gap-3"><span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand text-brand-fg"><ShareIcon width="21" height="21" /></span><h1 className="font-display text-[24px] font-semibold">Claim link</h1></div>
      {ev.title && (
        <div className="mb-3 flex items-center gap-3 rounded-2xl bg-white/[0.04] p-2.5 ring-1 ring-white/10">
          {ev.flyer_url && <span className="block h-11 w-9 shrink-0 overflow-hidden rounded-md"><FlyerImage src={flyerSrc(ev.flyer_url, { w: 120 })} alt="" className="h-full w-full object-cover" /></span>}
          <span className="min-w-0 flex-1"><span className="block truncate font-display text-[14px] font-semibold uppercase">{ev.title}</span><span className="block truncate text-[11.5px] text-white/55">{[evWhen(ev), p?.from_short && `from ${p.from_short}`].filter(Boolean).join(' · ')}</span></span>
          {seatNumberLabel(p) && <Chip tone="grey">{seatNumberLabel(p)}</Chip>}
        </div>
      )}
      <div className={`rounded-[22px] border p-4 ${look}`}>
        <div className="flex items-start gap-3.5">
          <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full ring-1 ${dot}`}><Icon width="26" height="26" /></span>
          <div className="min-w-0 pt-0.5"><h2 className="font-display text-[22px] font-semibold leading-tight">{view.title}</h2><p className="mt-0.5 text-[14px] leading-snug text-white/55">{view.sub}</p></div>
        </div>
        {view.action && <button type="button" onClick={act} className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/[0.08] text-[16px] font-semibold ring-1 ring-white/10" data-testid="claim-error-action"><AIcon width="18" height="18" />{view.action.label}</button>}
      </div>
    </div>
  )
}

// tix-21: sign in right on the claim page (email + password), then the terms box and Claim take its place. Create account and Forgot
// password go to the full sign-in page and come back here.
export function ClaimSignIn({ token, next: nextPath, title = 'Sign in to claim', sub = 'Then this ticket is yours' }) {
  const auth = useAuth()
  const nav = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [phoneMode, setPhoneMode] = useState(false)   // the phone steps replace the email + password fields while they are open
  const captchaOn = captchaEnabled(TURNSTILE_SITE_KEY)
  const [captchaToken, setCaptchaToken] = useState('')
  const captchaRef = useRef(null)
  const next = encodeURIComponent(nextPath || `/claim/${token}`)
  const submit = async (e) => {
    e.preventDefault()
    if (!isEmail(email)) return setError('Enter your email address.')
    if (captchaOn && !captchaToken) return setError(CAPTCHA_WAIT)
    setBusy(true); setError('')
    try { await auth.signInWithPassword(email, password, captchaToken || undefined) } catch (err) { setError(err.message); setCaptchaToken(''); captchaRef.current?.reset() }
    setBusy(false)
  }
  const field = 'h-14 w-full rounded-2xl bg-white/[0.07] pl-12 pr-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-brand/60'
  return (
    <form onSubmit={submit} className="mt-5 rounded-[22px] border border-brand/35 bg-brand/[0.05] p-3.5" data-testid="claim-signin-card">
      <div className="mb-3 flex items-center gap-3"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg"><KeyIcon width="22" height="22" /></span>
        <div><p className="font-display text-[20px] font-semibold leading-tight">{title}</p><p className="text-[13.5px] text-white/50">{sub}</p></div></div>
      <div className="mb-3"><SocialSignIn variant="claim" next={nextPath || '/claim/' + token} onError={setError} onPhoneMode={setPhoneMode} /></div>
      {!phoneMode && <>
      <div className="space-y-2.5">
        <label className="relative block"><MailIcon width="19" height="19" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/55" />
          <input {...emailFieldProps} required value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" aria-label="Email" className={field} data-testid="claim-email" /></label>
        <label className="relative block"><LockIcon width="19" height="19" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/55" />
          <input {...passwordFieldProps('current')} type={show ? 'text' : 'password'} required value={password} onChange={e => setPassword(e.target.value)} placeholder="Password" aria-label="Password" className={`${field} pr-12`} data-testid="claim-password" />
          <button type="button" onClick={() => setShow(x => !x)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-1.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-white/55">{show ? <EyeOffIcon width="20" height="20" /> : <EyeIcon width="20" height="20" />}</button></label>
        {captchaOn && <Captcha ref={captchaRef} siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} onError={() => setError(CAPTCHA_LOAD_FAILED)} />}
        {error && <p className="px-1 text-sm text-red-300" role="alert">{error}</p>}
        <GoldButton type="submit" busy={busy} onClick={undefined} data-testid="claim-signin-go" className="!rounded-2xl">Sign in</GoldButton>
      </div>
      <div className="mt-3 flex items-center justify-between px-1 text-[14px]">
        <button type="button" onClick={() => nav(`/signin?next=${next}`)} className="text-brand" data-testid="claim-create">Create account</button>
        <button type="button" onClick={() => nav(`/signin?next=${next}`)} className="text-white/55">Forgot password?</button>
      </div>
      </>}
    </form>
  )
}
export default function Claim() {
  const { token } = useParams()
  const nav = useNavigate()
  const { ready, user } = useAuth()
  const opt = useMarketingOptIn(user, 'claim')   // unchecked by default
  const [p, setP] = useState(null)
  const [err, setErr] = useState('')
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [error, setError] = useState('')
  const [guestName, setGuestName] = useState('')
  const [claimName, setClaimName] = useState('')   // a sent ticket with a recipient name: prefilled unless the signed-in person has a display name
  const claimNameTouched = useRef(false)
  const prof = useProfile()
  useEffect(() => { const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m); return () => m.remove() }, [])
  useEffect(() => { let live = true; claimPreview(token).then(r => { if (live) setP(r) }, e => { if (live) setErr(e.code === 'not_found' || e.status === 404 ? 'not_found' : 'error') }); return () => { live = false } }, [token])
  const pk = p?.package || null   // a Birthday Package invite: the honoree's first name, the flyer once approved, and the guest's name for the list
  const isPkg = !!pk
  // name rule (user, 2026-12-19): signed in with a display name -> their own name; otherwise the recipient name on the ticket, which they can change
  const displayName = String(prof?.profile?.display_name || '').trim() || String(user?.user_metadata?.full_name || user?.user_metadata?.name || '').trim()
  const claimChoice = claimNameChoice({ signedIn: !!user, displayName, ticketName: p?.recipient_name || '' })
  const askClaimName = !isPkg && !!p?.recipient_name && !claimChoice.fromAccount
  useEffect(() => { if (!isPkg && !claimNameTouched.current && !(user && prof?.loading)) setClaimName(claimChoice.name) }, [isPkg, user, prof?.loading, claimChoice.name]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (isPkg && !guestName) setGuestName(user?.user_metadata?.full_name || user?.user_metadata?.name || '') }, [isPkg, user]) // eslint-disable-line react-hooks/exhaustive-deps
  // the sign-in card is replaced by the terms box once the sign-in lands (the page stays on this link)
  const claim = async () => {
    setBusy(true); setError('')
    try { const out = await claimSeat(token, (isPkg ? guestName.trim() : claimChoice.fromAccount ? claimChoice.name : claimName.trim()) || user?.user_metadata?.full_name || user?.user_metadata?.name || ''); setDone(out); opt.record(undefined, 'claim') } catch (e) { if (claimErrorView(e.code, p || {})) setErr(e.code); else setError(ticketErrorText(e)) }
    setBusy(false)
  }
  if (err || (p && p.state !== 'open' && !done)) {
    const view = claimErrorView(err || p.state, p || {})
    if (!view) return <Empty title="Could not open the link">Check your connection and try again.</Empty>
    return <ClaimError view={view} p={p} nav={nav} />
  }
  if (!p) return <div className="mx-auto max-w-sm py-6" aria-busy="true"><div className="skeleton h-96" /></div>
  const ev = p.event || {}
  const invFlyer = isPkg && pk.flyer_url ? pk.flyer_url : ev.flyer_url
  if (done) {
    const s = done.seat || {}
    return (
      <div className="mx-auto flex min-h-[70dvh] max-w-sm flex-col pb-6" data-testid="claim-done">
        <div className="flex flex-col items-center pt-10 text-center">
          <span className="flex h-24 w-24 items-center justify-center rounded-full gold relative text-brand-fg"><CheckIcon width="40" height="40" /></span>
          <h1 className="mt-5 font-display text-[30px] font-bold">{isPkg ? `You’re on the list${guestName.trim() ? ', ' + guestName.trim().split(/\s+/)[0] : ''}` : 'It’s yours'}</h1>
          <p className="text-[13px] text-white/50">Added to My Tickets</p>
        </div>
        <div className="mt-7 rounded-[20px] border border-brand/25 bg-brand/[0.04] p-3">
          <div className="flex gap-3">
            {invFlyer && <span className="block h-[70px] w-[56px] shrink-0 overflow-hidden rounded-lg"><FlyerImage src={flyerSrc(invFlyer, { w: 160 })} alt="" className="h-full w-full object-cover" /></span>}
            <div className="min-w-0">
              <p className="font-display text-[16px] font-semibold uppercase leading-tight">{ev.title}</p>
              <p className="text-[13px] text-brand">{evWhen(ev)}</p>
              <p className="text-[12px] text-white/50">{ev.venue}</p>
              <div className="mt-1.5 flex gap-1.5">{s.tier?.name && <Chip>{s.tier.name}</Chip>}{seatNumberLabel(s) && <Chip tone="grey">Ticket {seatNumberLabel(s)}</Chip>}</div>
            </div>
          </div>
          <p className="mt-3 flex items-center gap-1.5 border-t border-white/10 pt-2.5 text-[12px] text-white/50"><ShareIcon width="13" height="13" />From {p.from_short} · <LockIcon width="13" height="13" />can’t be sent again</p>
        </div>
        <div className="mt-auto space-y-2 pt-8">
          <GoldButton icon={QrIcon} onClick={() => nav(done.view_path || s.view_path)} data-testid="claim-open">Open ticket</GoldButton>
          <div className="flex gap-2">
            <button type="button" aria-label="Add to calendar" onClick={() => downloadIcs({ id: ev.id, title: ev.title, event_date: ev.event_date, start_time: ev.start_time, venue_name: ev.venue })} className="flex h-12 flex-1 items-center justify-center rounded-2xl bg-white/[0.06] ring-1 ring-white/10"><CalendarPlusIcon width="20" height="20" /></button>
            <button type="button" aria-label="My Tickets" onClick={() => nav('/tickets')} className="flex h-12 flex-1 items-center justify-center rounded-2xl bg-white/[0.06] ring-1 ring-white/10"><TicketIcon width="20" height="20" /></button>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-sm pb-6" data-testid="claim-page">
      <div className="relative -mx-4 -mt-4 h-[300px] overflow-hidden sm:mx-0 sm:mt-0 sm:rounded-3xl">
        {invFlyer && <img src={flyerSrc(invFlyer, { w: 640 })} alt="" className="absolute inset-0 h-full w-full object-cover object-top" />}
        <div className="absolute inset-x-0 bottom-0 h-28" style={{ background: 'linear-gradient(180deg, transparent, hsl(var(--ink)))' }} />
        <div className="absolute left-3 top-3"><RoundBtn icon={CloseIcon} label="Close" to="/" /></div>
        <span className="absolute bottom-3 left-4 inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-[13px] font-bold text-brand-fg"><ShareIcon width="14" height="14" />from {p.from_short}</span>
      </div>
      {isPkg && <p className="mt-3 inline-flex items-center rounded-full bg-brand/15 px-3 py-1 text-[12px] font-bold uppercase tracking-wide text-brand ring-1 ring-brand/35" data-testid="claim-invited">You’re invited</p>}
      <h1 className="mt-2 font-display text-[24px] font-semibold uppercase leading-tight">{isPkg && pk.honoree_first ? `Celebrate ${possessive(pk.honoree_first)} ${packageOccasion(pk.package_type)}` : ev.title}</h1>
      {isPkg && pk.honoree_first && <p className="text-[13px] text-white/60">{ev.title}</p>}
      <p className="mt-1 text-[15px] text-white/85">{ev.venue}</p>
      {ev.venue_address && <p className="flex items-center gap-1 text-[12.5px] text-white/50"><MapPinIcon width="13" height="13" />{ev.venue_address}</p>}
      <p className="mt-1 font-display text-[14px] font-semibold uppercase text-brand">{evWhen(ev)}</p>
      <div className="mt-4 flex items-center gap-3 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10">
        <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-white text-black"><QrIcon width="24" height="24" /></span>
        <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 font-semibold">{seatNumberLabel(p) || 'Ticket'}{p.tier?.name && <Chip>{p.tier.name}</Chip>}</span><span className="flex items-center gap-1 text-[12px] text-white/45"><LockIcon width="12" height="12" />Can’t be sent again</span></span>
        {(p.status === 'paid' || p.status === 'free') && <Chip tone="green" icon={CheckIcon}>{p.status === 'free' ? 'Free' : 'Paid'}</Chip>}
      </div>
      <div className="mt-6 space-y-3">
        {ready && user ? (
          <div className="flex items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 ring-1 ring-white/10">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-[12px] font-bold">{initials(user.user_metadata?.full_name || user.user_metadata?.name || user.email)}</span>
            <span className="flex-1 text-[13.5px] text-white/70">Signed in{user.user_metadata?.name ? ` · ${user.user_metadata.name}` : ''}</span>
            <RefreshIcon width="16" height="16" className="text-white/40" />
          </div>
        ) : null}
        {ready && user ? (
          <>
            {askClaimName && <label className="block"><span className="mb-1 block px-1 text-[12.5px] text-white/55">Your name (it goes on the ticket)</span><input value={claimName} onChange={e => { claimNameTouched.current = true; setClaimName(e.target.value.slice(0, 80)) }} placeholder="Your name" aria-label="Your name" autoComplete="name" data-testid="claim-name" className="h-12 w-full rounded-xl bg-white/[0.07] px-3.5 text-[16px] text-white outline-none ring-1 ring-white/10 focus:ring-brand/60" /></label>}
            {isPkg && <label className="block"><span className="mb-1 block px-1 text-[12.5px] text-white/55">Your name (so the host knows it’s you)</span><input value={guestName} onChange={e => setGuestName(e.target.value.slice(0, 80))} placeholder="Your name" aria-label="Your name" autoComplete="name" className="h-12 w-full rounded-xl bg-white/[0.07] px-3.5 text-[16px] text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" data-testid="claim-name" /></label>}
            <label className="flex items-center gap-3 px-1 text-[13.5px] text-white/70">
              <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--brand))]" data-testid="claim-terms" />
              I agree to the <a href="/terms" className="underline">ticket terms</a>
            </label>
            {error && <p className="text-center text-sm text-red-300" role="alert">{error}</p>}
            <MarketingOptIn opt={opt} tone="sheet" />
            <GoldButton icon={TicketIcon} disabled={!agree || (isPkg && !guestName.trim()) || (askClaimName && !claimName.trim())} busy={busy} onClick={claim} data-testid="claim-go">Claim</GoldButton>
          </>
        ) : ready ? <ClaimSignIn token={token} /> : null}
      </div>
    </div>
  )
}
