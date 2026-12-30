import { useEffect, useState } from 'react'
import SiteMark from '../SiteMark'
import { useNavigate } from 'react-router-dom'
import LiveQr, { useOnline } from './LiveQr'
import QrCode from '../QrCode'
import FlyerImage from '../FlyerImage'
import { SendSheet, PayButton, ShareFallbackSheet } from './SendSheets'
import { feeConfig } from '../../lib/buyerFee'
import { ActionDot, Chip, FlyerBand, Perforation, RoundBtn, evWhen, timeIn, whenPaid } from './TixUi'
import { BackIcon, CalendarPlusIcon, CalendarIcon, CalendarXIcon, ClapperboardIcon, ExternalIcon, ShareIcon, LinkIcon, HourglassIcon, UndoIcon, ClockIcon, QrIcon, ArrowInIcon, RefreshIcon, RefundIcon, CloseIcon, BanIcon, CheckIcon, WifiOffIcon, TicketIcon, ZapIcon, InfoIcon, LockIcon, HandIcon } from '../Icons'
import { flyerSrc } from '../../lib/flyer'
import { seatView, usd, SEND_BLOCK_TEXT, sharePayload } from '../../lib/ticketEngine'
import { revokeSeat, transferSeat, ticketErrorText } from '../../lib/ticketApi'
import { shareLink, canNativeShare } from '../../lib/share'
import { trackAction } from '../../lib/trackAction'
import { ticketSharePayload, seatDeal } from '../../lib/ticketShareText'
import { cachedShareSlugForEvent, eventNameUrl, loadEventSlugIndex } from '../../lib/eventSlug'
import { supabase } from '../../lib/supabase'
import { SITE_ORIGIN } from '../../lib/eventSeo'
import { downloadIcs } from '../../lib/calendar'
import { showToast } from '../../lib/toast'
import { usePayAtDoor, withDoor } from '../../lib/usePayAtDoor'
import { seatNumberLabel } from '../../lib/passes'

// The holder's live ticket (tix-04 paid, tix-05 checked in, tix-07 waiting for a claim, tix-08 reserved -> pay first to send, tix-25
// refunded / void, tix-26 postponed, tix-27 ended, tix-28 / tix-29 offline, tix-34 the standalone /t page).
// One seat = one QR. The QR stays live after check-in: the same QR re-enters (plain re-scan, unlimited).
// paying a reservation online is an online card payment: the service fee applies (Stripe shows it as its own line)
const money2 = (c) => `$${(Number(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const STRIP = {
  red: 'bg-red-500/15 text-red-200 ring-red-400/40', amber: 'bg-amber-400/12 text-amber-200 ring-amber-400/40',
}
const STRIP_ICON = { refund: RefundIcon, ban: BanIcon, calendar: CalendarXIcon }

export default function SeatTicket({ seat: initial, access = '', onBack, standalone = false }) {
  const nav = useNavigate()
  const [seat, setSeat] = useState(initial)
  const [sheet, setSheet] = useState('')   // '' | 'send' | 'share'
  const [shareData, setShareData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [qrState, setQrState] = useState('loading')
  const online = useOnline()
  const door = usePayAtDoor(seat)
  const v = seatView(withDoor(seat, door))
  const ev = seat.event || {}
  useEffect(() => { loadEventSlugIndex(supabase).catch(() => []) }, [])   // event list ahead of a Share tap, so the event-name link needs no wait
  const tz = ev.event_tz
  const calEv = { id: ev.id, title: ev.title, event_date: ev.event_date, start_time: ev.start_time, end_time: ev.end_time, venue_name: ev.venue, address: ev.venue_address }
  const tryRevoke = async () => {
    setBusy(true)
    try { const out = await revokeSeat(seat.seat_id); setSeat(s => ({ ...s, ...out.seat, transfer: { state: 'none' } })); showToast({ text: 'Ticket back with a fresh code', ms: 3000 }) } catch (e) { showToast({ text: ticketErrorText(e) }) }
    setBusy(false)
  }
  const reshare = async () => {   // the same open offer returns the same link (§6.13)
    try {
      const out = await transferSeat(seat.seat_id)
      const p = { ...sharePayload(out, seat), recipient_name: out.recipient_name || '', deal: seatDeal(seat) }
      if (!canNativeShare(p.url)) { setShareData(p); setSheet('share'); return }
      const how = await shareLink(ticketSharePayload({ name: p.recipient_name, deal: p.deal, url: p.url, title: p.title })); if (how === 'copied') showToast({ text: 'Message copied', ms: 3000 })
    } catch (e) { showToast({ text: ticketErrorText(e) }) }
  }
  const onSend = () => { if (!online) showToast({ text: 'Sending needs a connection', ms: 2500 }); else if (v.shareMode === 'send') setSheet('send'); else if (v.sendBlock === 'unpaid') return; else showToast({ text: SEND_BLOCK_TEXT[v.sendBlock] || 'Can’t be sent', ms: 2500 }) }
  const shareEvent = async () => {
    const r = await shareLink({ url: eventNameUrl(ev, SITE_ORIGIN, { slug: cachedShareSlugForEvent(ev) || '' }) })   // link only: the short event-name link
    if (r === 'shared' || r === 'copied') trackAction('share', { eventId: ev.id, channel: r === 'shared' ? 'native' : 'copy', ref: 'ticket' })
    return r
  }
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const sheets = (<>
    {sheet === 'send' && <SendSheet seat={seat} onClose={() => setSheet('')} onSent={(s) => s && setSeat(s)} onShareFallback={(p) => { setShareData(p); setSheet('share') }} />}
    {sheet === 'share' && shareData && <ShareFallbackSheet seat={seat} payload={shareData} onClose={() => setSheet('')} />}
  </>)

  // tix-27: the night is over, so the ticket becomes its receipt
  if (v.key === 'ended') {
    const entered = seat.entry?.first_at
    const rows = [
      Number(seat.paid_cents) > 0 ? ['Paid', money2(seat.paid_cents), true] : null,
      Number(seat.fee_cents) > 0 && Number(seat.paid_cents) > 0 ? ['Service fee', money2(seat.fee_cents)] : null,
      Number(seat.fee_cents) > 0 && Number(seat.paid_cents) > 0 ? ['Total paid', money2(Number(seat.paid_cents) + Number(seat.fee_cents)), true] : null,
      Number(seat.fee_refunded_cents) > 0 ? ['Fee refunded', money2(seat.fee_refunded_cents)] : null,
      Number(seat.discount_cents) > 0 ? ['Discount', `−${money2(seat.discount_cents)}`] : null,
      seat.paid_at ? ['When', whenPaid(seat.paid_at, tz)] : null,
      seat.card ? ['Card', `${seat.card.brand ? seat.card.brand[0].toUpperCase() + seat.card.brand.slice(1) : 'Card'} ·· ${seat.card.last4}`] : seat.paid_via === 'in_person' ? ['Paid', 'In person'] : null,
      ['Receipt', seat.receipt_no], ['Holder', seat.holder_short],
      ['Entry', entered ? `Checked in ${timeIn(entered, tz)}` : 'Not used'],
    ].filter(Boolean)
    return (
      <div className="mx-auto flex min-h-[calc(100dvh-5.5rem)] max-w-sm flex-col pb-6 pt-1" data-testid="seat-ticket" data-state="ended">
        <div className="mb-2"><RoundBtn icon={BackIcon} label="Back" onClick={onBack || (() => nav('/tickets'))} testid="ticket-back" /></div>
        <div className="overflow-hidden rounded-[22px] border border-white/10" style={{ background: 'linear-gradient(180deg, rgb(28 24 14), rgb(14 13 10) 60%)' }}>
          <FlyerBand ev={ev} dim />
          <div className="p-3.5">
            <div className="flex items-center gap-2.5 rounded-2xl bg-white/[0.05] px-3.5 py-3 ring-1 ring-white/10">
              <QrIcon width="26" height="26" className="shrink-0 text-white/50" />
              <span className="font-display text-[24px] font-bold tracking-wide text-white/75">RECEIPT</span>
              <span className="ml-auto flex items-center gap-1.5"><Chip tone="grey" icon={ClockIcon}>Ended</Chip><Chip>{[seat.tier?.name, seatNumberLabel(seat)].filter(Boolean).join(' · ') || 'Ticket'}</Chip></span>
            </div>
            <dl className="mt-2 divide-y divide-white/[0.07] text-[14.5px]">
              {rows.map(([k, val, bold]) => <div key={k + val} className="flex justify-between gap-3 py-2.5"><dt className="text-white/50">{k}</dt><dd className={`text-right ${bold ? 'font-bold' : ''}`}>{val}</dd></div>)}
            </dl>
            <p className="text-[11.5px] text-white/35">Sold by {seat.sold_by || 'High Energy'}</p>
          </div>
        </div>
        <div className="mt-auto flex gap-2.5 pt-8">
          {ev.id && <button type="button" onClick={() => nav(`/events/${ev.id}/recap`)} className="flex h-14 flex-1 items-center justify-center gap-2.5 rounded-2xl bg-white/[0.07] text-[17px] font-semibold ring-1 ring-white/10" data-testid="ticket-recap"><ClapperboardIcon width="22" height="22" />Recap</button>}
          <button type="button" onClick={shareEvent} className="flex h-14 flex-1 items-center justify-center gap-2.5 rounded-2xl bg-white/[0.07] text-[17px] font-semibold ring-1 ring-white/10"><ShareIcon width="21" height="21" />Share</button>
        </div>
      </div>
    )
  }

  const crossed = v.qr === 'crossed'
  const StripIcon = v.strip ? STRIP_ICON[v.strip.icon] || InfoIcon : null
  const sendOff = !online
  const foot = v.key === 'transfer_pending' ? 'Revoke gives the ticket back with a fresh code'
    : crossed ? v.note
    : v.qr === 'live' && !online ? (qrState === 'ready' ? 'ok' : 'reconnect')
    : v.foot || (v.qr === 'live' ? (v.inside ? 'Same QR re-enters · stays live all night' : 'New code every 30 s · same QR re-enters') : '')
  const cal = ev.id && (
    <ActionDot icon={CalendarPlusIcon} label="Calendar" onClick={() => downloadIcs(calEv)} />
  )
  return (
    <div className="relative mx-auto flex min-h-[calc(100dvh-5.5rem)] max-w-sm flex-col pb-6 pt-1" data-testid="seat-ticket" data-state={v.key} data-standalone={standalone ? '1' : undefined}>
      {standalone ? (
        <div className="mb-3 flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-display text-[15px] font-bold tracking-wide text-brand"><ZapIcon width="18" height="18" />HIGH ENERGY</span>
          <span className="rounded-full bg-white/[0.07] px-2.5 py-1 font-mono text-[11.5px] text-white/55 ring-1 ring-white/10">/t/{String(seat.receipt_no || seat.view_id).replace(/^HE-/, '')}</span>
        </div>
      ) : (
        <div className="mb-2 flex items-center justify-between">
          <RoundBtn icon={BackIcon} label="Back" onClick={onBack || (() => nav('/tickets'))} testid="ticket-back" />
          <div className="flex gap-2">
            {ev.id && <RoundBtn icon={CalendarPlusIcon} label="Add to calendar" onClick={() => downloadIcs(calEv)} />}
            {ev.id && <RoundBtn icon={ExternalIcon} label="Open event" to={`/e/${ev.id}`} />}
          </div>
        </div>
      )}
      <div className="mb-2 flex justify-center"><SiteMark /></div>
      {!online && <div className="mb-3 flex justify-center"><span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[14px] font-semibold text-white/75 ring-1 ring-white/10" role="status" data-testid="offline-pill"><WifiOffIcon width="16" height="16" />Offline</span></div>}
      <div className="overflow-hidden rounded-[22px] border border-white/10" style={{ background: 'linear-gradient(180deg, rgb(28 24 14), rgb(14 13 10) 60%)' }}>
        {standalone ? (
          <div className="flex gap-3 p-3.5 pb-1">
            {ev.flyer_url && <span className="block h-[72px] w-[56px] shrink-0 overflow-hidden rounded-lg bg-zinc-800"><FlyerImage src={flyerSrc(ev.flyer_url, { w: 160 })} alt="" className="h-full w-full object-cover" /></span>}
            <div className="min-w-0"><p className="font-display text-[18px] font-semibold uppercase leading-tight">{ev.title || seat.link?.title}</p>{ev.event_date && <p className="text-[13px] text-white/55" data-testid="seat-when">{evWhen(ev)}</p>}{ev.venue && <p className="truncate text-[13px] text-white/55">{[ev.venue, ev.venue_address].filter(Boolean).join(' · ')}</p>}</div>
          </div>
        ) : <FlyerBand ev={seat.link ? { title: seat.link.title } : ev} dim={v.key === 'pending'} />}
        <div className="flex flex-col items-center px-4 pb-4 pt-4">
          {v.strip && <p className={`mb-4 flex w-full items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-[14.5px] font-semibold ring-1 ${STRIP[v.strip.tone]}`} role="status" data-testid="ticket-strip"><StripIcon width="20" height="20" className="shrink-0" />{v.strip.text}</p>}
          {v.inside && <p className="mb-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500/15 px-3 py-2 text-[13px] font-semibold text-emerald-300 ring-1 ring-emerald-400/30" data-testid="inside-since">
            <ArrowInIcon width="16" height="16" />{seat.entry?.first_at ? `Inside since ${timeIn(seat.entry.first_at, tz)}` : 'Inside'}</p>}
          {v.qr === 'live' && <LiveQr seat={seat} inside={v.inside} access={access} onState={setQrState} />}
          {v.qr === 'hidden' && (
            <div className="flex h-[196px] w-[196px] flex-col items-center justify-center rounded-[26px] border-2 border-dashed border-white/20 bg-white/[0.04]" data-testid="qr-hidden">
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand/15 text-brand ring-1 ring-brand/40"><HourglassIcon width="30" height="30" /></span>
              <span className="mt-3 font-display text-[20px] font-semibold">Waiting</span><span className="text-[13px] text-white/55">QR hidden while sent</span>
            </div>
          )}
          {crossed && (
            <div className="relative h-[196px] w-[196px] overflow-hidden rounded-[26px] border border-red-400/40 bg-white/[0.04] p-3" data-testid="qr-off">
              <QrCode text={`${origin}/t/${seat.view_id}`} label="Void ticket" className="h-full w-full opacity-30 !bg-transparent" />
              <svg className="absolute inset-0 h-full w-full text-red-400/80" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M10 10 90 90M90 10 10 90" stroke="currentColor" strokeWidth="5" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></svg>
              <span className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-red-500 text-white shadow-[0_0_4px_rgb(239_68_68/0.6)]">{v.key === 'refunded' ? <UndoIcon width="30" height="30" /> : <BanIcon width="30" height="30" />}</span>
            </div>
          )}
          {v.qr === 'none' && (
            <div className="flex h-[196px] w-[196px] flex-col items-center justify-center gap-1 rounded-[26px] bg-white/[0.04] text-white/55 ring-1 ring-white/10" data-testid="qr-off">
              <CloseIcon width="40" height="40" />
              <span className="text-[13px] font-semibold uppercase tracking-wide">{v.chip?.text || 'No code'}</span>
            </div>
          )}
          <p className="mt-6 font-display text-[22px] font-semibold">{seat.holder_short}</p>
          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 text-[14px] text-white/70">
            <span>{seatNumberLabel(seat) ? 'Ticket ' + seatNumberLabel(seat) : seat.pass ? 'Pass' : 'Ticket'}</span>
            {seat.tier?.name && <Chip>{seat.tier.name}</Chip>}
            {seat.pass && <Chip tone="gold" testid="seat-pass-chip">{seat.pass.pct_off > 0 ? seat.pass.pct_off + '% off pass' : seat.pass.due_cents === 0 ? 'Free pass' : 'Pass'}{seat.pass.from_short ? ' · ' + seat.pass.from_short : ''}</Chip>}
            {v.chip && <Chip tone={v.chip.tone} icon={v.key === 'transfer_pending' ? ShareIcon : crossed && v.key === 'refunded' ? UndoIcon : v.chip.tone === 'green' ? CheckIcon : undefined} testid="seat-chip">{v.chip.text}</Chip>}
          </div>
          {v.note && !v.inside && !crossed && v.key !== 'transfer_pending' && <p className="mt-1.5 text-[12.5px] text-white/50">{v.note}</p>}
        </div>
        <Perforation />
        {standalone && !crossed && v.key !== 'transfer_pending' && (
          <div className="px-4 pb-1 pt-3" data-testid="ticket-receipt-rows">
            <p className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-white/45"><TicketIcon width="14" height="14" />Receipt</p>
            <dl className="divide-y divide-white/[0.07] text-[14.5px]">
              {[Number(seat.paid_cents) > 0 ? ['Paid', `${money2(seat.paid_cents)}${Number(seat.discount_cents) > 0 ? ` · ${usd(seat.discount_cents)} off` : ''}`, !(Number(seat.fee_cents) > 0)] : Number(seat.owes_cents) > 0 ? ['Owes', money2(seat.owes_cents), true] : null,
                Number(seat.fee_cents) > 0 && Number(seat.paid_cents) > 0 ? ['Service fee', money2(seat.fee_cents)] : null,
                Number(seat.fee_cents) > 0 && Number(seat.paid_cents) > 0 ? ['Total paid', money2(Number(seat.paid_cents) + Number(seat.fee_cents)), true] : null,
                Number(seat.fee_refunded_cents) > 0 ? ['Fee refunded', money2(seat.fee_refunded_cents)] : null,
                seat.paid_at ? ['When', whenPaid(seat.paid_at, tz)] : null, ['Receipt', seat.receipt_no]].filter(Boolean)
                .map(([k, val, bold]) => <div key={k} className="flex justify-between gap-3 py-2.5"><dt className="text-white/50">{k}</dt><dd className={`text-right ${bold ? 'font-bold' : ''}`}>{val}</dd></div>)}
            </dl>
          </div>
        )}
        {v.key === 'transfer_pending' ? (
          <div className="px-4 pb-4 pt-3">
            <p className="mb-3 flex items-center justify-center gap-2 text-[13.5px] text-white/65">{v.note} · friend taps Claim</p>
            <div className="flex gap-2.5">
              <button type="button" onClick={tryRevoke} disabled={busy} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-red-500/10 text-[16px] font-bold text-red-300 ring-1 ring-red-400/50" data-testid="revoke"><UndoIcon width="22" height="22" />Revoke</button>
              <button type="button" onClick={reshare} aria-label="Share the claim link again" className="flex h-14 w-[78px] items-center justify-center rounded-2xl bg-brand text-brand-fg"><ShareIcon width="24" height="24" /></button>
            </div>
          </div>
        ) : v.payAtDoor ? (
          <div className="space-y-2 px-4 pb-4 pt-3">
            <div className="flex h-14 items-center justify-center gap-2.5 rounded-2xl bg-brand/12 text-[18px] font-bold text-brand ring-1 ring-brand/40" data-testid="pay-at-door"><HandIcon width="22" height="22" />{Number(v.payCents) > 0 ? `Pay ${usd(v.payCents)} at the door` : 'Pay at the door'}</div>
            <div className="flex justify-center gap-5 pt-1">
              <ActionDot icon={ShareIcon} label="Send" disabled={v.shareMode === 'off'} onClick={onSend} testid="send" />
              <ActionDot icon={LinkIcon} label="Event" onClick={shareEvent} />
            </div>
          </div>
        ) : v.canPay ? (
          <div className="space-y-2 px-4 pb-4 pt-3">
            <PayButton seats={[seat]} cents={v.payCents} label={`Pay ${usd(v.payCents)}${v.offCents ? ` · ${usd(v.offCents)} off` : ''}`} />
            {feeConfig(seat.buyer_fee).enabled && Number(v.payCents) > 0 && <p className="text-center text-[12px] text-white/50" data-testid="pay-online-fee">Paying online adds a service fee, shown on the Stripe page · no service fee if you pay at the door</p>}
            <div className="flex justify-center gap-5 pt-1">
              <ActionDot icon={ShareIcon} label="Send" disabled={v.shareMode === 'off'} onClick={onSend} testid="send" />
              <ActionDot icon={LinkIcon} label="Event" onClick={shareEvent} />
            </div>
          </div>
        ) : (
          <div className="flex justify-center gap-4 px-4 pb-4 pt-3">
            <ActionDot icon={ShareIcon} label="Send" active={v.canSend && !sendOff} disabled={sendOff || v.shareMode === 'off'} onClick={onSend} testid="send" />
            <ActionDot icon={LinkIcon} label="Event" onClick={shareEvent} />
            {cal}
            {standalone && <ActionDot icon={TicketIcon} label="My Tickets" onClick={() => nav('/tickets')} />}
          </div>
        )}
      </div>
      {!(standalone && v.qr === 'live' && !v.foot && foot !== 'ok' && foot !== 'reconnect') && <p className="mt-auto flex items-center justify-center gap-1.5 pt-5 text-center text-[12.5px] text-white/50" data-testid="ticket-foot">
        {foot === 'ok' ? <><CheckIcon width="14" height="14" className="text-emerald-300" />Offline · code still valid</>
          : foot === 'reconnect' ? <><RefreshIcon width="14" height="14" className="text-brand" />Reconnect once to load your live code</>
          : crossed ? <><LockIcon width="14" height="14" />{foot}</>
          : v.qr === 'live' && !v.foot && foot ? <><RefreshIcon width="14" height="14" className="text-brand" />{foot}</>
          : v.foot ? <><InfoIcon width="14" height="14" className="text-brand" />{foot}</> : foot}
      </p>}
      {sheets}
    </div>
  )
}
