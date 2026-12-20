import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { useProfile } from '../../lib/profileApi'
import { claimNameChoice } from '../../lib/ticketShareText'
import { accountPrefill } from '../../lib/rsvp'
import { requireContact, accountContactLine } from '../../lib/phoneAuth'
import { passRef, parseAttribution, rememberTouch } from '../../lib/shareAttribution'
import { getPassLink, passClaim, passPay, passConfirm, ticketErrorText } from '../../lib/ticketApi'
import { Chip, GoldButton, RoundBtn, evWhen, Empty } from '../../components/tix/TixUi'
import PassPay from '../../components/tix/PassPay'
import { ClaimSignIn } from '../tix/Claim'
import FlyerImage from '../../components/FlyerImage'
import { flyerSrc } from '../../lib/flyer'
import { CloseIcon, MapPinIcon, QrIcon, LockIcon, CheckIcon, TicketIcon, GiftIcon, SendIcon, ClockIcon, CalendarPlusIcon } from '../../components/Icons'
import { downloadIcs } from '../../lib/calendar'
import { useMarketingOptIn } from '../../lib/useMarketingOptIn'
import MarketingOptIn from '../../components/MarketingOptIn'
import { dollars, headline, LINK_STATE_TEXT, fullLinkTarget } from '../../lib/passes'
import SiteMark from '../../components/SiteMark'
import GuestEmailStep from '../../components/tix/GuestEmailStep'
import FinishAccount from '../../components/tix/FinishAccount'
import { takeGuestClaim } from '../../lib/guestClaim'
import { recordMarketingConsent } from '../../lib/emailApi'
import { CalendarXIcon, UsersIcon } from '../../components/Icons'

// /p/<name or token>: the page a pass link opens. Public to look at; claiming needs sign-in. The price shown comes from the database and was locked when the
// link was made, so it is the same on every forward. Priced passes are paid right here (Apple Pay / Google Pay / saved card / card), never at the door.
//   multi link  "Benga's link": one tap claims one pass for this account (one per person)
//   seat link   one pass for one guest (sent by a person holding a batch, or one link per person)
//   bundle link a batch for a person who hands them out: "Take your 4 passes", then My passes
// a link that can't be claimed says why, with its own icon, and never shows a claim button
const STATE_TITLE = { full: 'Full', sold_out: 'Full', expired: 'Link expired', closed: 'Link closed', paused: 'Paused', claimed: 'Already claimed', revoked: 'Taken back', cancelled: 'Pass canceled' }
const STATE_ICON = { full: UsersIcon, sold_out: UsersIcon, expired: CalendarXIcon, closed: CalendarXIcon, paused: ClockIcon, claimed: CheckIcon, revoked: CloseIcon }
const firstName = (u) => String(u?.user_metadata?.full_name || u?.user_metadata?.name || '').trim()

function Hero({ ev, from }) {
  return (
    <div className="relative -mx-4 -mt-4 h-[280px] overflow-hidden sm:mx-0 sm:mt-0 sm:rounded-3xl">
      {ev.flyer_url && <img src={flyerSrc(ev.flyer_url, { w: 640 })} alt="" className="absolute inset-0 h-full w-full object-cover object-top" />}
      <div className="absolute inset-x-0 bottom-0 h-28" style={{ background: 'linear-gradient(180deg, transparent, hsl(var(--ink)))' }} />
      <div className="absolute left-3 top-3"><RoundBtn icon={CloseIcon} label="Close" to="/" /></div>
      {from && <span className="absolute bottom-3 left-4 inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-[13px] font-bold text-brand-fg"><GiftIcon width="14" height="14" />{from}</span>}
    </div>
  )
}

function Price({ pass }) {
  if (pass.due_cents === 0) return <div className="flex items-baseline gap-2"><span className="font-display text-[40px] font-bold leading-none text-brand">Free</span>{pass.face_cents > 0 && <span className="text-[15px] text-white/45 line-through">{dollars(pass.face_cents)}</span>}</div>
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1" data-testid="pass-price">
      <span className="font-display text-[40px] font-bold leading-none text-brand">{dollars(pass.due_cents)}</span>
      {pass.pct_off > 0 && <><span className="text-[16px] text-white/45 line-through">{dollars(pass.face_cents)}</span><Chip tone="green">{pass.pct_off}% off</Chip></>}
    </div>
  )
}

function Done({ seat, seats, ev, pass, paid, nav }) {
  const s = seat || (Array.isArray(seats) ? seats[0] : null) || {}
  const count = Array.isArray(seats) && seats.length > 1 ? seats.length : 1
  const totalDue = (pass?.due_cents || 0) * count
  return (
    <div className="mx-auto flex min-h-[70dvh] max-w-sm flex-col pb-6" data-testid="pass-done">
      <div className="flex flex-col items-center pt-10 text-center">
        <span className="flex h-24 w-24 items-center justify-center rounded-full bg-brand text-brand-fg shadow-[0_2px_4px_rgb(0_0_0/0.5)]"><CheckIcon width="40" height="40" /></span>
        <h1 className="mt-5 font-display text-[30px] font-bold">{count > 1 ? 'You’re in · ' + count + ' tickets' : 'You’re in'}</h1>
        <p className="text-[13px] text-white/50">{paid ? 'Paid · added to My Tickets' : count > 1 ? 'All ' + count + ' tickets added to My Tickets' : 'Added to My Tickets'}</p>
      </div>
      <div className="mt-7 rounded-[20px] border border-brand/25 bg-brand/[0.04] p-3">
        <div className="flex gap-3">
          {ev.flyer_url && <span className="block h-[70px] w-[56px] shrink-0 overflow-hidden rounded-lg"><FlyerImage src={flyerSrc(ev.flyer_url, { w: 160 })} alt="" className="h-full w-full object-cover" /></span>}
          <div className="min-w-0">
            <p className="font-display text-[16px] font-semibold uppercase leading-tight">{ev.title}</p>
            <p className="text-[13px] text-brand">{evWhen(ev)}</p>
            <p className="text-[12px] text-white/50">{ev.venue}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">{count > 1 && <Chip tone="gold">{count} tickets</Chip>}{(s.tier?.name || pass?.tier_name) && <Chip>{s.tier?.name || pass.tier_name}</Chip>}{pass && <Chip tone="green">{totalDue === 0 ? 'Free' : (paid ? 'Paid ' : '') + dollars(totalDue)}</Chip>}</div>
          </div>
        </div>
      </div>
      <FinishAccount />
      <div className="mt-auto space-y-2 pt-8">
        <GoldButton icon={count > 1 ? TicketIcon : QrIcon} onClick={() => nav(count > 1 ? '/tickets' : (s.view_path || '/tickets'))} data-testid="pass-open">{count > 1 ? 'Open My Tickets' : 'Open ticket'}</GoldButton>
        <div className="flex gap-2">
          <button type="button" aria-label="Add to calendar" onClick={() => downloadIcs({ id: ev.id, title: ev.title, event_date: ev.event_date, start_time: ev.start_time, venue_name: ev.venue })} className="flex h-12 flex-1 items-center justify-center rounded-2xl bg-white/[0.06] ring-1 ring-white/10"><CalendarPlusIcon width="20" height="20" /></button>
          <button type="button" aria-label="My Tickets" onClick={() => nav('/tickets')} className="flex h-12 flex-1 items-center justify-center rounded-2xl bg-white/[0.06] ring-1 ring-white/10"><TicketIcon width="20" height="20" /></button>
        </div>
      </div>
    </div>
  )
}

export default function PassLink({ fallback = null }) {
  const params = useParams()
  const key = params.key || params.slug
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const loc = useLocation()
  const { ready, user } = useAuth()
  const opt = useMarketingOptIn(user, 'claim')   // unchecked by default
  const [info, setInfo] = useState(null)
  const [err, setErr] = useState('')
  const [done, setDone] = useState(null)       // { seat, paid }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hosted, setHosted] = useState(false)  // Stripe.js could not load: go to the hosted page instead
  const [name, setName] = useState('')
  const [wait, setWait] = useState(false)
  const [moreWays, setMoreWays] = useState(false)   // a guest picked Google / password / phone instead of the e-mail code
  const guestRan = useRef(false)
  useEffect(() => { const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m); return () => m.remove() }, [])
  // Remember that this device came in on this pass link (and through which button, if the link says), so the claim is credited to the link and its sharer.
  const evId = info?.event?.id
  useEffect(() => {
    if (!evId) return
    const att = parseAttribution(sp.toString())
    const slug = info?.pass?.slug || (/^[0-9a-f]{32}$/i.test(key) ? '' : key)
    const ref = att?.ref || passRef(slug)
    if (att || ref) rememberTouch(evId, { source: att?.source || 'link', medium: att?.medium || 'link', ref })
  }, [evId]) // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(() => getPassLink(key).then(setInfo, (e) => setErr(e.code === 'not_found' || e.status === 404 ? 'not_found' : 'error')), [key])
  useEffect(() => { if (ready) load() }, [ready, user?.id, key]) // eslint-disable-line react-hooks/exhaustive-deps
  // name on the ticket: a signed-in person with a display name keeps their own; otherwise the recipient name on the link fills it in (editable)
  const prof = useProfile()
  const displayName = String(prof?.profile?.display_name || '').trim() || firstName(user)
  const profilePending = !!user && prof?.loading
  const ticketName = info?.recipient_name || ''
  const choice = claimNameChoice({ signedIn: !!user, displayName, ticketName })
  const nameTouched = useRef(false)
  useEffect(() => { if (user && !profilePending && !nameTouched.current) setName(choice.name) }, [user, profilePending, choice.name]) // eslint-disable-line react-hooks/exhaustive-deps
  // a full / closed / expired / paused link: the guest goes to the event's own page (RSVP or buy there, or see it is sold out)
  const fullTo = fullLinkTarget(info)
  useEffect(() => { if (fullTo) nav(fullTo, { replace: true }) }, [fullTo]) // eslint-disable-line react-hooks/exhaustive-deps

  // coming back from a wallet / bank redirect (?payment_intent=...&seat=...) or from the hosted page (?paid=1): finish the claim
  const seatQ = sp.get('seat'); const piQ = sp.get('payment_intent'); const paidQ = sp.get('paid')
  const finishing = useRef(false)
  useEffect(() => {
    if (!user || !info || finishing.current || done) return
    if (seatQ && piQ) { finishing.current = true; setWait(true); passConfirm({ seatId: seatQ, paymentIntent: piQ }).then((r) => { if (r.state === 'claimed') setDone({ seat: r.seat, paid: true }) ; else setError('Your payment is still processing. Check My Tickets in a minute.') }, (e) => setError(ticketErrorText(e))).finally(() => setWait(false)); return }
    if (paidQ && info.mine?.state === 'pay') {   // hosted checkout paid; the confirmation lands a moment later
      finishing.current = true; setWait(true)
      let n = 0; const t = setInterval(async () => { n += 1; try { const i = await getPassLink(key); if (i.mine && i.mine.state !== 'pay') { clearInterval(t); setWait(false); setDone({ seat: i.mine.seat, paid: true }) } } catch { /* retry */ } if (n >= 8) { clearInterval(t); setWait(false) } }, 2000)
    }
  }, [user, info, seatQ, piQ, paidQ, done, key])

  // a guest just typed the e-mail code: record the promo box (only when ticked), then claim as the new account in the same motion.
  // A priced pass with wallets shows its pay sheet (one tap); hosted checkout goes straight to Stripe. The phase 2 booking check, when it
  // applies, opens first and the guest taps Claim after it.
  useEffect(() => {
    if (!user || !info || done || guestRan.current) return
    const g = takeGuestClaim(key)
    if (!g) return
    guestRan.current = true
    if (g.name && !name) setName(g.name)
    if (g.optIn) recordMarketingConsent({ optIn: true, source: 'claim', email: g.email || user.email })
    if (info.state !== 'open' || info.kind === 'bundle' || info.mine) return
    if (info.pass?.due_cents > 0 && (!info.pay?.available || (info.pay?.express && !hosted))) return
    if (!requireContact(user)) return
    setBusy(true); setError('')
    passClaim({ key, name: g.name || firstName(user) || ticketName, email: user.email || g.email })
      .then((r) => {
        if (r.pay?.mode === 'hosted' && r.pay.checkout_url) { window.location.assign(r.pay.checkout_url); return }
        if (r.state === 'claimed' || r.state === 'already') setDone({ seat: r.seat, seats: r.seats, paid: false }); else load()
      }, (e) => setError(ticketErrorText(e)))
      .finally(() => setBusy(false))
  }, [user, info]) // eslint-disable-line react-hooks/exhaustive-deps

  // /p/<promoter-slug>: not a pass, so the promoter's page (now at /promoter/<slug>). A failed load stays here with "try again", so the pass link isn't lost.
  if (err === 'not_found' && fallback) return fallback
  if (err === 'not_found') return <Empty title="This link isn’t valid">Check the link you were sent, or ask the person who sent it for a new one.</Empty>
  if (err) return <Empty title="Could not open the link">Check your connection and try again.</Empty>
  if (!info || !ready || fullTo) return <div className="mx-auto max-w-sm py-6" aria-busy="true"><div className="skeleton h-96" /></div>
  const { pass, event: ev, mine } = info
  const paid = pass.due_cents > 0
  if (done) return <Done seat={done.seat} seats={done.seats} ev={ev} pass={pass} paid={done.paid && paid} nav={nav} />
  if (mine && (mine.state === 'claimed' || mine.state === 'already')) return <Done seat={mine.seat} seats={mine.seats} ev={ev} pass={pass} paid={paid} nav={nav} />
  const bundle = info.kind === 'bundle'
  const bundleCount = info.left || pass.qty || 0
  const seatCount = info.kind === 'seat' ? Math.max(1, Number(info.seat_count) || 1) : 1
  const totalDue = pass.due_cents * seatCount   // a bundle holder sees how many they were handed; a link recipient never gets a count
  const open = info.state === 'open' || mine?.state === 'pay'
  const from = info.own ? 'your link' : info.from_short ? 'from ' + info.from_short : null
  // back here after sign-in: the address they opened (highenergy.app/<name> or /p/<name or token>)
  const next = loc.pathname && loc.pathname !== '/' ? loc.pathname : '/p/' + encodeURIComponent(key)
  const fname = name.trim()

  const start = async () => {
    if (!requireContact(user)) throw new Error('Add your email to continue.')
    const r = mine?.state === 'pay' ? await passPay({ seatId: mine.seat_id, key }) : await passClaim({ key, name: fname, email: accountPrefill(user).email })
    opt.record(undefined, 'claim')
    if (r.pay?.mode === 'hosted') { window.location.assign(r.pay.checkout_url); return { redirect: true } }
    if (r.state === 'claimed' || r.state === 'already') return { done: true, seat: r.seat, seats: r.seats }
    return { client_secret: r.pay?.client_secret, seat_id: r.seat_id || r.pay?.seat_id }
  }
  const claim = async () => {      // free pass, a batch, or the hosted fallback
    if (!requireContact(user)) return   // a phone-only account with no email yet: the details sheet opens
    setBusy(true); setError('')
    try {
      const r = await start()
      if (r.redirect) return
      if (r.done) { setDone({ seat: r.seat, seats: r.seats, paid: false }); return }
      setError('Could not start the payment. Try again.')
    } catch (e) { setError(ticketErrorText(e)) } finally { setBusy(false) }
  }
  const claimBundle = async () => {
    if (!requireContact(user)) return
    setBusy(true); setError('')
    try { await passClaim({ key, name: fname, email: accountPrefill(user).email }); opt.record(undefined, 'claim'); nav('/tickets') } catch (e) { setError(ticketErrorText(e)) }
    setBusy(false)
  }
  const afterPay = async (r) => {
    setBusy(true); setError('')
    try {
      if (r.done) { setDone({ seat: r.seat, seats: r.seats, paid: true }); return }
      const c = await passConfirm({ seatId: r.seatId, paymentIntent: r.paymentIntent })
      if (c.state === 'claimed') setDone({ seat: c.seat, seats: c.seats, paid: true })
      else setError('Your payment is processing. Your ticket will show in My Tickets in a minute.')
    } catch (e) { setError(ticketErrorText(e)) }
    setBusy(false)
  }
  const express = paid && info.pay?.available && info.pay?.express && !hosted

  return (
    <div className="mx-auto max-w-sm pb-6" data-testid="pass-page" data-state={info.state} data-kind={info.kind}>
      <Hero ev={ev} from={from} />
      <div className="mt-3"><SiteMark /></div>
      <h1 className="mt-2 font-display text-[24px] font-semibold uppercase leading-tight">{bundle ? (info.from_short ? info.from_short + ' sent you ' + (bundleCount) + ' passes' : 'Your passes') : ev.title}</h1>
      {bundle && <p className="text-[13px] text-white/60">{ev.title}</p>}
      <p className="mt-1 text-[15px] text-white/85">{ev.venue}</p>
      {ev.venue_address && <p className="flex items-center gap-1 text-[12.5px] text-white/50"><MapPinIcon width="13" height="13" />{ev.venue_address}</p>}
      <p className="mt-1 font-display text-[14px] font-semibold uppercase text-brand">{evWhen(ev)}</p>

      <div className={'mt-4 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10' + (open ? '' : ' opacity-45')} data-testid="pass-card-info">
        {bundle ? (
          <div className="flex items-center gap-3"><span className="flex h-11 w-11 items-center justify-center rounded-lg bg-white text-black"><GiftIcon width="24" height="24" /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">{bundleCount} × {pass.tier_name || 'Ticket'}</span><span className="block text-[12px] text-white/50">{headline(pass)} each. You send each one to one guest.</span></span></div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3"><Price pass={pass} /><span className="flex flex-col items-end gap-1">{seatCount > 1 && <Chip tone="gold">{seatCount} tickets</Chip>}{pass.tier_name && <Chip>{pass.tier_name}</Chip>}{pass.label && <span className="max-w-[150px] truncate text-[11.5px] text-white/45">{pass.label}</span>}</span></div>
            <p className="mt-2 flex items-center gap-1.5 text-[12px] text-white/45"><LockIcon width="12" height="12" />{paid ? (seatCount > 1 ? seatCount + ' tickets · ' + dollars(totalDue) + ' total. Nothing to pay at the door.' : 'This price is locked. Nothing to pay at the door.') : (seatCount > 1 ? 'Free · ' + seatCount + ' tickets go straight to My Tickets' : 'Free · one per account')}</p>
          </>
        )}
        {info.state === 'open' && info.kind === 'multi' && (info.left != null
          ? info.left <= 10 && <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-amber-300"><ClockIcon width="13" height="13" />Only {info.left} left on this link</p>
          : <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-amber-300" data-testid="pass-limited"><ClockIcon width="13" height="13" />Limited spots</p>)}
      </div>

      <div className="mt-5 space-y-3">
        {wait && <p className="text-center text-[14px] text-white/60" role="status" data-testid="pass-wait">Confirming your payment…</p>}
        {!open && !wait && (
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-center" data-testid="pass-closed">{(() => { const I = STATE_ICON[info.state] || CloseIcon; return <span className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white/80"><I width="22" height="22" /></span> })()}<p className="font-display text-[18px] font-semibold">{info.own ? 'You own this link' : STATE_TITLE[info.state] || 'Not available'}</p><p className="mt-1 text-[13.5px] text-white/55">{LINK_STATE_TEXT[info.state] || 'This pass is not available.'}</p>
            {info.own && <Link to="/tickets" className="mt-3 inline-block text-brand">Go to My Tickets</Link>}</div>
        )}
        {open && !wait && !user && !moreWays && !bundle && <GuestEmailStep passKey={key} next={next} paid={paid} cta={paid ? 'Continue to pay ' + dollars(totalDue) : (seatCount > 1 ? 'Claim ' + seatCount + ' tickets' : 'Claim')} onMore={() => setMoreWays(true)} />}
        {open && !wait && !user && (moreWays || bundle) && <ClaimSignIn next={next} title={bundle ? 'Sign in to take your passes' : 'Sign in to claim'} sub={paid ? 'Then pay in one tap' : bundle ? 'You send each pass to one guest' : 'Then this pass is yours'} />}
        {open && !wait && user && (
          <>
            <div className="flex items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 ring-1 ring-white/10">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-[12px] font-bold">{(fname || user.email || '#').slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0 flex-1 truncate text-[13.5px] text-white/70">Signed in · {accountContactLine(user)}</span>
            </div>
            {!choice.fromAccount && <label className="block"><span className="mb-1 block px-1 text-[12.5px] text-white/55">Your name (it goes on the ticket)</span><input value={name} onChange={(e) => { nameTouched.current = true; setName(e.target.value.slice(0, 80)) }} placeholder="Your name" aria-label="Your name" autoComplete="name" className="h-12 w-full rounded-xl bg-white/[0.07] px-3.5 text-[16px] text-white outline-none ring-1 ring-white/10 focus:ring-brand/60" /></label>}
            <MarketingOptIn opt={opt} tone="sheet" />
            {bundle
              ? <GoldButton icon={SendIcon} busy={busy} disabled={!fname} onClick={claimBundle} data-testid="pass-take">Take my {bundleCount} passes</GoldButton>
              : express
                ? <div data-testid="pass-express"><PassPay publishableKey={info.pay.publishable_key} amount={totalDue} start={start} onPaid={afterPay} onError={(e) => setError(ticketErrorText(e))} onUnavailable={() => setHosted(true)} returnUrl={(seatId) => window.location.origin + next + '?seat=' + seatId} /></div>
                : <GoldButton icon={paid ? LockIcon : TicketIcon} busy={busy} disabled={!fname || (paid && !info.pay?.available)} onClick={claim} data-testid="pass-claim">{paid ? (seatCount > 1 ? 'Claim ' + seatCount + ' tickets · ' + dollars(totalDue) : 'Claim and pay ' + dollars(pass.due_cents)) : (seatCount > 1 ? 'Claim my ' + seatCount + ' free tickets' : 'Claim my free pass')}</GoldButton>}
            {paid && !info.pay?.available && <p className="text-center text-[13px] text-amber-300" role="alert" data-testid="pass-payments-off">{info.pay?.message || 'Payments are not open yet.'}</p>}
            {error && <p className="text-center text-sm text-red-300" role="alert" data-testid="pass-error">{error}</p>}
            <p className="px-2 text-center text-[11.5px] leading-snug text-white/40">By {paid ? 'paying' : 'claiming'} you agree to the <a href="/terms" className="underline">ticket terms</a>. {paid ? 'Your card is charged ' + dollars(totalDue) + ' now.' : ''}</p>
          </>
        )}
      </div>
    </div>
  )
}
