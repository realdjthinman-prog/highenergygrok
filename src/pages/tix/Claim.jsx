import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { claimPreview, claimSeat, ticketErrorText } from '../../lib/ticketApi'
import { initials } from '../../lib/ticketEngine'
import { Chip, GoldButton, RoundBtn, evWhen, Empty } from '../../components/tix/TixUi'
import { flyerSrc } from '../../lib/flyer'
import FlyerImage from '../../components/FlyerImage'
import { CloseIcon, ShareIcon, MapPinIcon, QrIcon, LockIcon, CheckIcon, TicketIcon, RefreshIcon, CalendarPlusIcon } from '../../components/Icons'
import { downloadIcs } from '../../lib/calendar'

// /claim/<token> (tix-09 claim, tix-10 "It's yours"): the friend a ticket was sent to. Public preview (event, "from J. D.", tier); the
// claim itself needs sign-in and the terms box. Claiming moves the seat to them (one hop: it can't be sent again) with a fresh QR secret.
// TODO(tix-20+): the error screens (expired / already claimed / revoked / own ticket) are being drawn; until then they share one layout.
const CLAIM_ERRORS = {
  claimed: ['Already claimed', 'Someone already claimed this ticket.'], already_claimed: ['Already claimed', 'Someone already claimed this ticket.'],
  revoked: ['Taken back', 'The sender took this ticket back.'], expired: ['Link expired', 'Ask the sender to send it again.'],
  own_ticket: ['This is your ticket', 'It’s already in My Tickets.'], not_found: ['Link not found', 'Check the link you were sent.'],
}
export default function Claim() {
  const { token } = useParams()
  const nav = useNavigate()
  const { ready, user } = useAuth()
  const [p, setP] = useState(null)
  const [err, setErr] = useState('')
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m); return () => m.remove() }, [])
  useEffect(() => { let live = true; claimPreview(token).then(r => { if (live) setP(r) }, e => { if (live) setErr(e.code === 'not_found' || e.status === 404 ? 'not_found' : 'error') }); return () => { live = false } }, [token])
  const claim = async () => {
    setBusy(true); setError('')
    try { setDone(await claimSeat(token)) } catch (e) { if (CLAIM_ERRORS[e.code]) setErr(e.code); else setError(ticketErrorText(e)) }
    setBusy(false)
  }
  if (err || (p && p.state !== 'open' && !done)) {
    const [t, b] = CLAIM_ERRORS[err || p.state] || ['Could not open the link', 'Check your connection and try again.']
    return <div data-testid="claim-error" data-state={err || p.state}><Empty title={t}>{b}</Empty></div>
  }
  if (!p) return <div className="mx-auto max-w-sm py-6" aria-busy="true"><div className="skeleton h-96" /></div>
  const ev = p.event || {}
  if (done) {
    const s = done.seat || {}
    return (
      <div className="mx-auto flex min-h-[70dvh] max-w-sm flex-col pb-6" data-testid="claim-done">
        <div className="flex flex-col items-center pt-10 text-center">
          <span className="flex h-24 w-24 items-center justify-center rounded-full bg-brand text-brand-fg shadow-[0_0_50px_rgb(232_186_48/0.35)]"><CheckIcon width="40" height="40" /></span>
          <h1 className="mt-5 font-display text-[30px] font-bold">It’s yours</h1>
          <p className="text-[13px] text-white/50">Added to My Tickets</p>
        </div>
        <div className="mt-7 rounded-[20px] border border-brand/25 bg-brand/[0.04] p-3">
          <div className="flex gap-3">
            {ev.flyer_url && <span className="block h-[70px] w-[56px] shrink-0 overflow-hidden rounded-lg"><FlyerImage src={flyerSrc(ev.flyer_url, { w: 160 })} alt="" className="h-full w-full object-cover" /></span>}
            <div className="min-w-0">
              <p className="font-display text-[16px] font-semibold uppercase leading-tight">{ev.title}</p>
              <p className="text-[13px] text-brand">{evWhen(ev)}</p>
              <p className="text-[12px] text-white/50">{ev.venue}</p>
              <div className="mt-1.5 flex gap-1.5">{s.tier?.name && <Chip>{s.tier.name}</Chip>}<Chip tone="grey">Ticket {s.seat_label}</Chip></div>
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
        {ev.flyer_url && <img src={flyerSrc(ev.flyer_url, { w: 640 })} alt="" className="absolute inset-0 h-full w-full object-cover object-top" />}
        <div className="absolute inset-x-0 bottom-0 h-28" style={{ background: 'linear-gradient(180deg, transparent, hsl(var(--ink)))' }} />
        <div className="absolute left-3 top-3"><RoundBtn icon={CloseIcon} label="Close" to="/" /></div>
        <span className="absolute bottom-3 left-4 inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-[13px] font-bold text-brand-fg"><ShareIcon width="14" height="14" />from {p.from_short}</span>
      </div>
      <h1 className="mt-3 font-display text-[24px] font-semibold uppercase leading-tight">{ev.title}</h1>
      <p className="mt-1 text-[15px] text-white/85">{ev.venue}</p>
      {ev.venue_address && <p className="flex items-center gap-1 text-[12.5px] text-white/50"><MapPinIcon width="13" height="13" />{ev.venue_address}</p>}
      <p className="mt-1 font-display text-[14px] font-semibold uppercase text-brand">{evWhen(ev)}</p>
      <div className="mt-4 flex items-center gap-3 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10">
        <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-white text-black"><QrIcon width="24" height="24" /></span>
        <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 font-semibold">{p.seat_label}{p.tier?.name && <Chip>{p.tier.name}</Chip>}</span><span className="flex items-center gap-1 text-[12px] text-white/45"><LockIcon width="12" height="12" />Can’t be sent again</span></span>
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
        <label className="flex items-center gap-3 px-1 text-[13.5px] text-white/70">
          <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--brand))]" data-testid="claim-terms" />
          I agree to the <a href="/terms" className="underline">ticket terms</a>
        </label>
        {error && <p className="text-center text-sm text-red-300" role="alert">{error}</p>}
        {ready && user
          ? <GoldButton icon={TicketIcon} disabled={!agree} busy={busy} onClick={claim} data-testid="claim-go">Claim</GoldButton>
          : <GoldButton icon={TicketIcon} disabled={!agree} onClick={() => nav(`/signin?next=${encodeURIComponent(`/claim/${token}`)}`)} data-testid="claim-signin">Sign in to claim</GoldButton>}
      </div>
    </div>
  )
}
