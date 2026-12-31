import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { getView, cancelHold, ticketErrorText } from '../../lib/ticketApi'
import { getKv, setKv, accessKeyName } from '../../lib/ticketKeys'
import { usd, VIEW_ID_RE, GROUP_TOKEN_RE } from '../../lib/ticketEngine'
import GroupTicketView from './GroupTicketView'
import SeatTicket from '../../components/tix/SeatTicket'
import GuestAfterPay from '../../components/tix/GuestAfterPay'
import { Chip, GhostButton, GoldButton, evWhen, whenPaid, Empty } from '../../components/tix/TixUi'
import FlyerImage from '../../components/FlyerImage'
import { CheckIcon, KeyIcon, LockIcon, ZapIcon, CardIcon, RefundIcon, CloseIcon, ClockIcon, RefreshIcon } from '../../components/Icons'
import { flyerSrc } from '../../lib/flyer'
import { supabase } from '../../lib/supabase'
import { useSaved } from '../../lib/savedStore'
import { shouldSavePaid, viewEventId, ensureSaved, paidState } from '../../lib/paidCalendar'
import { metaPixel } from '../../lib/metaPixel'
import { tiktokPixel } from '../../lib/tiktokPixel'
import { CalendarCheckIcon } from '../../components/Icons'
import SiteMark from '../../components/SiteMark'
import PostEventRecapPrompt from '../../components/PostEventRecapPrompt'
import { REFUND_POLICY_PATH, SUPPORT_EMAIL, SUPPORT_MAILTO } from '../../lib/siteConfig'

const POLL_MS = 2000, POLL_FOR_MS = 30000
const PAID_SAVE_WINDOW_MS = 25000   // the save only follows this page's own payment check, never a later reload of ?paid=1
const noindex = () => { const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m); return () => m.remove() }

// /t/<view_id>: the standalone, shareable ticket (API_CONTRACT §5). Anyone with the link sees the receipt (tix-15); the signed-in holder
// (or a guest pay-link payer holding the access key from #a=) gets the live ticket with the rotating QR. #c= is for the door scanner and
// is ignored here. ?paid=1 waits for Stripe (polls `view` with sync=1); ?checkout=cancel releases the hold and comes back.
export default function TicketView() {
  const { id } = useParams()
  if (GROUP_TOKEN_RE.test(String(id || ''))) return <GroupTicketView token={id} />
  return <SingleTicketView id={id} />
}

function SingleTicketView({ id }) {
  const loc = useLocation()
  const nav = useNavigate()
  const { ready, user } = useAuth()
  const params = new URLSearchParams(loc.search)
  const [access, setAccess] = useState(null)
  const [state, setState] = useState({ status: 'loading' })
  // Paid Stripe ticket -> My Calendar (user OK 2026-12-11). Set once the view itself reports the ticket paid on a ?paid=1 return.
  const [paidEvent, setPaidEvent] = useState('')
  const returnedAt = useState(() => Date.now())[0]
  useEffect(noindex, [])
  // #a=<access_key>: keep it on the device, then drop it from the address bar (it must never end up in a shared link)
  useEffect(() => {
    let live = true
    const a = new URLSearchParams(loc.hash.slice(1)).get('a')
    ;(async () => {
      if (a) { await setKv(accessKeyName(id), a); window.history.replaceState(null, '', `${loc.pathname}${loc.search}`) }
      const k = a || (await getKv(accessKeyName(id))) || ''
      if (live) setAccess(k)
    })()
    return () => { live = false }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (params.get('checkout') !== 'cancel' || access === null) return
    cancelHold({ view_id: id }).finally(() => nav(`/t/${id}`, { replace: true }))
  }, [access]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready || access === null || params.get('checkout') === 'cancel') return
    if (!VIEW_ID_RE.test(id)) { setState({ status: 'missing' }); return }
    let live = true, timer = 0
    const started = Date.now()
    const load = (sync) => getView(id, { sync, access }).then(r => {
      if (!live) return
      const waiting = r.status === 'pending' && params.get('paid') === '1'
      setState({ status: 'ok', r, waiting })
      if (Date.now() - returnedAt <= PAID_SAVE_WINDOW_MS && shouldSavePaid(loc.search, r)) setPaidEvent(viewEventId(r))
      if (waiting && Date.now() - started < POLL_FOR_MS) timer = setTimeout(() => load(true), POLL_MS)
    }, e => { if (live) setState({ status: e.status === 404 ? 'missing' : 'error', error: ticketErrorText(e) }) })
    load(params.get('paid') === '1')
    return () => { live = false; clearTimeout(timer) }
  }, [id, ready, user?.id, access]) // eslint-disable-line react-hooks/exhaustive-deps

  // Once per ticket per tab: a reload of the same ?paid=1 link later does not re-save an event the user removed.
  useEffect(() => {
    if (!paidEvent) return
    const k = `he-paid-cal:${id}`
    try { if (sessionStorage.getItem(k)) { setPaidEvent(''); return } ; sessionStorage.setItem(k, '1') } catch { /* no storage: save anyway */ }
    ensureSaved(supabase, paidEvent)
  }, [paidEvent, id])
  // Meta Pixel Purchase, once the view itself says the ticket is paid on the return from Stripe. The event id is the Checkout Session id from the
  // return link (&sid=), the same id the server's Conversions API Purchase uses, so Meta counts it once. No-op unless the Pixel is configured.
  useEffect(() => {
    if (state.status !== 'ok' || state.waiting || params.get('paid') !== '1' || paidState(state.r) !== 'paid') return
    { metaPixel.purchase({ sid: params.get('sid'), cents: params.get('pv'), currency: params.get('pc'), eventId: viewEventId(state.r), title: state.r?.event?.title || state.r?.seat?.event?.title }); tiktokPixel.purchase({ sid: params.get('sid'), cents: params.get('pv'), currency: params.get('pc'), eventId: viewEventId(state.r), title: state.r?.event?.title || state.r?.seat?.event?.title }) }
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  const calSaved = useSaved().ids.has(paidEvent) && !!paidEvent

  if (state.status === 'loading') return <div className="mx-auto max-w-sm py-6" aria-busy="true" aria-label="Loading ticket"><div className="skeleton h-96" /></div>
  if (state.status === 'missing') return <Empty title="Ticket not found">Check the link, or open it from My Tickets.</Empty>
  if (state.status === 'error') return <Empty title="Could not load the ticket">{state.error}</Empty>
  const { r, waiting } = state
  if (waiting) {
    return (
      <section className="mx-auto flex max-w-sm flex-col items-center py-16 text-center" role="status" aria-label="Confirming payment" data-testid="pay-pending">
        <span className="relative flex h-20 w-20 items-center justify-center"><span className="absolute inset-0 animate-spin rounded-full border-4 border-brand/20 border-t-brand" /><CardIcon width="30" height="30" className="text-brand" /></span>
        <p className="mt-5 text-sm text-white/60">Confirming your payment…</p>
      </section>
    )
  }
  // The seat the holder gets is the contract Seat; the receipt's own bits (card, refund, seller) ride along for the ticket's receipt rows.
  // Opened straight from a link (first entry in this tab's history) it is the standalone /t page (tix-34); from inside the app, the ticket (tix-04).
  const fromLink = loc.key === 'default'
  if (r.viewer === 'holder' && r.seat) {
    const seat = { ...r.seat, group_shows: r.group_shows, card: r.card, sold_by: r.sold_by, refunded_cents: r.refunded_cents, refunded_at: r.refunded_at, receipt_no: r.seat.receipt_no || r.receipt_no }
    return <><PaidCalendarChip show={calSaved} /><GuestAfterPay viewId={id} access={access || ''} user={user} paid={paidState(seat) === 'paid' || seat.status === 'paid'} /><SeatTicket seat={seat} access={access || ''} standalone={fromLink} onBack={() => nav(user ? '/tickets' : '/')} /></>
  }
  return <><PaidCalendarChip show={calSaved} /><Receipt r={r} signedIn={!!user} next={loc.pathname} /></>
}

const STATUS = {
  paid: { label: 'PAID', tone: 'green', Icon: CheckIcon }, free: { label: 'FREE', tone: 'green', Icon: CheckIcon }, comp: { label: 'COMP', tone: 'gold', Icon: CheckIcon },
  reserved: { label: 'RESERVED', tone: 'gold', Icon: ClockIcon }, pending: { label: 'CONFIRMING', tone: 'amber', Icon: ClockIcon },
  refunded: { label: 'REFUNDED', tone: 'red', Icon: RefundIcon }, void: { label: 'VOID', tone: 'red', Icon: CloseIcon }, expired: { label: 'EXPIRED', tone: 'grey', Icon: CloseIcon },
}
const BOX = { green: 'bg-emerald-500/10 text-emerald-300 ring-emerald-400/30', gold: 'bg-brand/10 text-brand ring-brand/30', amber: 'bg-amber-400/10 text-amber-300 ring-amber-400/30', red: 'bg-red-500/10 text-red-300 ring-red-400/30', grey: 'bg-white/5 text-white/60 ring-white/15' }

// The public receipt (tix-15). No email, phone or user row: the holder's short name only. The live QR shows only to the holder.
const money2 = (c) => `$${(Number(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export function Receipt({ r, signedIn, next }) {
  const nav = useNavigate()
  const { user, signOut } = useAuth()
  // "signed in as Kim M.": the short name only, never the email
  const nm = String(user?.user_metadata?.full_name || user?.user_metadata?.name || '').trim().split(/\s+/).filter(Boolean)
  const who = nm.length ? `${nm[0]}${nm[1] ? ` ${nm[1][0]}.` : ''}` : ''
  const switchAccount = async () => { try { await signOut() } finally { nav(`/signin?next=${encodeURIComponent(next)}`) } }
  const ev = r.event || {}
  const issuedStatus = {
    VALID: { label: 'VALID', tone: 'green', Icon: CheckIcon },
    EXPIRED: STATUS.expired,
    USED: { label: 'USED', tone: 'grey', Icon: CheckIcon },
    PAUSED: { label: 'PAUSED', tone: 'amber', Icon: ClockIcon },
    VOID: STATUS.void,
  }
  const st = r.status === 'issued' && Object.hasOwn(issuedStatus, r.status_label || '') ? issuedStatus[r.status_label] : STATUS[r.status] || STATUS.void
  const tz = ev.event_tz || 'America/Detroit'
  const rows = [
    !(Number(r.paid_cents) > 0) && ['Price', usd(r.price_cents)],
    Number(r.paid_cents) > 0 && ['Paid', money2(r.paid_cents)],
    Number(r.discount_cents) > 0 && ['Discount', `−${money2(r.discount_cents)}`],
    Number(r.owes_cents) > 0 && ['Owes', usd(r.owes_cents), true],
    Number(r.refunded_cents) > 0 && ['Refunded', `${usd(r.refunded_cents)}${r.refunded_at ? ` · ${whenPaid(r.refunded_at, tz)}` : ''}`],
    r.paid_at && ['When', whenPaid(r.paid_at, tz)],
    r.paid_via === 'in_person' && ['Paid', 'In person'],
    ['Receipt', r.receipt_no],
    ['Holder', r.holder_short],
  ].filter(Boolean)
  return (
    <div className="mx-auto max-w-sm pb-10" data-testid="ticket-receipt">
      <div className="mb-3 flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-display text-[15px] font-bold tracking-wide text-brand"><ZapIcon width="18" height="18" />HIGH ENERGY</span>
        <span className="rounded-full bg-white/[0.07] px-2.5 py-1 font-mono text-[11.5px] text-white/55 ring-1 ring-white/10">/t/{String(r.receipt_no || r.view_id).replace(/^HE-/, '')}</span>
      </div>
      <div className="mb-2 flex justify-center"><SiteMark /></div>
      <div className="rounded-[22px] border border-white/10 bg-white/[0.03] p-3.5">
        <div className="flex gap-3">
          {(ev.flyer_url) && <span className="block h-[64px] w-[52px] shrink-0 overflow-hidden rounded-lg bg-zinc-800"><FlyerImage src={flyerSrc(ev.flyer_url, { w: 160 })} alt="" className="h-full w-full object-cover" /></span>}
          <div className="min-w-0">
            <p className="font-display text-[17px] font-semibold uppercase leading-tight">{ev.title || r.link?.title}</p>
            {ev.event_date && <p className="text-[13px] text-brand">{evWhen(ev)}</p>}
            {ev.venue && <p className="text-[12px] leading-snug text-white/60">{ev.venue}</p>}
            {ev.venue_address && <p className="text-[11.5px] leading-snug text-white/45" data-testid="receipt-venue-address">{ev.venue_address}</p>}
          </div>
        </div>
        <div className={`mt-3 flex items-center gap-2 rounded-2xl px-4 py-3 ring-1 ${BOX[st.tone]}`} data-testid="receipt-status">
          <st.Icon width="22" height="22" /><span className="font-display text-[24px] font-bold tracking-wide">{r.status_label || st.label}</span>
          <span className="ml-auto flex items-center gap-1.5 text-[12px] text-white/60">{r.tier_name && <Chip>{r.tier_name}</Chip>}{r.item_label}</span>
        </div>
        {(ev.status === 'cancelled' || ev.status === 'postponed') && <p className="mt-2 text-center text-[13px] font-semibold text-red-300">This event has been {ev.status}</p>}
        {ev.ended && <p className="mt-2 text-center text-[13px] text-white/50">Event ended</p>}
        {ev.ended && <PostEventRecapPrompt ev={ev} className="mt-3" />}
        <dl className="mt-3 divide-y divide-white/[0.06] text-[14.5px]">
          {rows.map(([k, val, bold]) => <div key={k + val} className="flex justify-between gap-3 py-2"><dt className="text-white/50">{k}</dt><dd className={`text-right ${bold ? 'font-bold' : ''}`}>{val}</dd></div>)}
        </dl>
        <p className="mt-1 text-[11px] text-white/35">Sold by {r.sold_by || 'High Energy'}{r.on_behalf_of ? ` on behalf of ${r.on_behalf_of}` : ''}</p>
        <p className="mt-2 border-t border-white/[0.06] pt-2 text-[11.5px] text-white/50" data-testid="receipt-support">
          Need help? <a href={SUPPORT_MAILTO} className="text-brand underline underline-offset-2">{SUPPORT_EMAIL}</a>
          {' · '}
          <a href={REFUND_POLICY_PATH} className="underline underline-offset-2 hover:text-white/80">Refund policy</a>
        </p>
      </div>
      {r.viewer === 'other_account'
        ? (
          <>
            <div className="mt-4 flex items-center gap-3.5 rounded-[20px] border border-brand/30 bg-white/[0.04] p-3.5" data-testid="receipt-other">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand ring-1 ring-brand/40"><LockIcon width="22" height="22" /></span>
              <span className="min-w-0"><span className="block font-display text-[17px] font-semibold leading-tight">This ticket belongs to {r.holder_short}</span>
                <span className="block text-[14px] leading-snug text-white/55">Ask them to send it to you{who ? ` · signed in as ${who}` : ''}</span></span>
            </div>
            <GhostButton icon={RefreshIcon} className="mt-10" onClick={switchAccount} data-testid="receipt-switch">Switch account</GhostButton>
          </>
        )
        : (
          <>
            <div className="mt-4 flex items-center gap-3 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10">
              <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-white/10 text-white/70"><LockIcon width="20" height="20" /></span>
              <span className="text-[13px] text-white/60">Live QR shows only to the holder</span>
            </div>
            {!signedIn && <GoldButton icon={KeyIcon} className="mt-3" onClick={() => nav(`/signin?next=${encodeURIComponent(next)}`)} data-testid="receipt-signin">Sign in for live ticket</GoldButton>}
          </>
        )}
    </div>
  )
}

// The same small calendar ✓ chip the reserve confirmation shows: the paid event is in My Calendar.
function PaidCalendarChip({ show }) {
  if (!show) return null
  return (
    <div className="mx-auto flex max-w-sm justify-center pb-2 pt-1">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#7be0b4]/40 bg-[#7be0b4]/10 px-3 py-1 text-sm font-semibold text-[#7be0b4]" role="status" aria-label="Saved to My Calendar" data-testid="paid-calendar">
        <CalendarCheckIcon width="16" height="16" /><CheckIcon width="14" height="14" />
      </span>
    </div>
  )
}
