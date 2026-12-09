import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import LiveQr from './LiveQr'
import { SendSheet, PayFirstSheet, PayButton } from './SendSheets'
import { ActionDot, Chip, FlyerBand, Perforation, RoundBtn, timeIn } from './TixUi'
import { BackIcon, CalendarPlusIcon, ExternalIcon, ShareIcon, LinkIcon, HourglassIcon, UndoIcon, ArrowInIcon, RefreshIcon, RefundIcon, CloseIcon } from '../Icons'
import { seatView, usd, SEND_BLOCK_TEXT } from '../../lib/ticketEngine'
import { revokeSeat, transferSeat, ticketErrorText } from '../../lib/ticketApi'
import { shareLink } from '../../lib/share'
import { downloadIcs } from '../../lib/calendar'
import { showToast } from '../../lib/toast'

// The holder's live ticket (tix-04 paid, tix-05 checked in, tix-07 waiting for a claim, tix-08 reserved -> pay first to send).
// One seat = one QR. The QR stays live after check-in: the same QR re-enters (plain re-scan, unlimited).
export default function SeatTicket({ seat: initial, access = '', onBack }) {
  const nav = useNavigate()
  const [seat, setSeat] = useState(initial)
  const [sheet, setSheet] = useState('')   // '' | 'send' | 'payfirst'
  const [busy, setBusy] = useState(false)
  const v = seatView(seat)
  const ev = seat.event || {}
  const calEv = { id: ev.id, title: ev.title, event_date: ev.event_date, start_time: ev.start_time, end_time: ev.end_time, venue_name: ev.venue, address: ev.venue_address }
  const tryRevoke = async () => {
    setBusy(true)
    try { const out = await revokeSeat(seat.seat_id); setSeat(s => ({ ...s, ...out.seat, transfer: { state: 'none' } })); showToast({ text: 'Ticket back with a fresh code', ms: 3000 }) } catch (e) { showToast({ text: ticketErrorText(e) }) }
    setBusy(false)
  }
  const reshare = async () => {   // the same open offer returns the same link (§6.13)
    try { const out = await transferSeat(seat.seat_id); const how = await shareLink({ title: out.share?.title, text: out.share?.text, url: out.share?.url || out.claim_url }); if (how === 'copied') showToast({ text: 'Claim link copied', ms: 3000 }) } catch (e) { showToast({ text: ticketErrorText(e) }) }
  }
  const onSend = () => { if (v.canSend) setSheet('send'); else if (v.sendBlock === 'unpaid') setSheet('payfirst'); else showToast({ text: SEND_BLOCK_TEXT[v.sendBlock] || 'Can’t be sent', ms: 2500 }) }
  const shareEvent = () => shareLink({ title: ev.title, url: `${window.location.origin}/e/${ev.id}` })
  const dim = !!sheet
  return (
    <div className={`relative mx-auto max-w-sm pb-16 pt-1 ${dim ? '' : ''}`} data-testid="seat-ticket" data-state={v.key}>
      <div className="mb-2 flex items-center justify-between">
        <RoundBtn icon={BackIcon} label="Back" onClick={onBack || (() => nav('/tickets'))} testid="ticket-back" />
        <div className="flex gap-2">
          {ev.id && <RoundBtn icon={CalendarPlusIcon} label="Add to calendar" onClick={() => downloadIcs(calEv)} />}
          {ev.id && <RoundBtn icon={ExternalIcon} label="Open event" to={`/e/${ev.id}`} />}
        </div>
      </div>
      {v.banner && <p className="mb-2 rounded-2xl bg-red-500/15 px-4 py-2.5 text-center text-sm font-semibold text-red-200 ring-1 ring-red-400/30" role="status">This event has been {v.banner}</p>}
      <div className="overflow-hidden rounded-[22px] border border-white/10" style={{ background: 'linear-gradient(180deg, rgb(28 24 14), rgb(14 13 10) 60%)' }}>
        <FlyerBand ev={seat.link ? { title: seat.link.title } : ev} dim={v.key === 'pending'} />
        <div className="flex flex-col items-center px-4 pb-4 pt-5">
          {v.inside && <p className="mb-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500/15 px-3 py-2 text-[13px] font-semibold text-emerald-300 ring-1 ring-emerald-400/30" data-testid="inside-since">
            <ArrowInIcon width="16" height="16" />{seat.entry?.first_at ? `Inside since ${timeIn(seat.entry.first_at, ev.event_tz)}` : 'Inside'}</p>}
          {v.qr === 'live' && <LiveQr seat={seat} inside={v.inside} access={access} />}
          {v.qr === 'hidden' && (
            <div className="flex h-[196px] w-[196px] flex-col items-center justify-center rounded-[26px] border-2 border-dashed border-white/20 bg-white/[0.04]" data-testid="qr-hidden">
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand/15 text-brand ring-1 ring-brand/40"><HourglassIcon width="30" height="30" /></span>
              <span className="mt-3 font-display text-[20px] font-semibold">Waiting</span><span className="text-[13px] text-white/55">QR hidden while sent</span>
            </div>
          )}
          {(v.qr === 'crossed' || v.qr === 'none') && (
            <div className="flex h-[196px] w-[196px] flex-col items-center justify-center gap-1 rounded-[26px] bg-white/[0.04] text-white/55 ring-1 ring-white/10" data-testid="qr-off">
              {v.key === 'refunded' ? <RefundIcon width="40" height="40" className="text-red-300" /> : <CloseIcon width="40" height="40" />}
              <span className="text-[13px] font-semibold uppercase tracking-wide">{v.chip?.text || 'No code'}</span>
            </div>
          )}
          <p className="mt-6 font-display text-[22px] font-semibold">{seat.holder_short}</p>
          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 text-[14px] text-white/70">
            <span>Ticket {seat.seat_label}</span>
            {seat.tier?.name && <Chip>{seat.tier.name}</Chip>}
            {v.chip && <Chip tone={v.chip.tone} icon={v.key === 'transfer_pending' ? ShareIcon : undefined} testid="seat-chip">{v.chip.text}</Chip>}
          </div>
          {v.note && !v.inside && v.key !== 'transfer_pending' && <p className="mt-1.5 text-[12.5px] text-white/50">{v.note}</p>}
        </div>
        <Perforation />
        {v.key === 'transfer_pending' ? (
          <div className="px-4 pb-4 pt-3">
            <p className="mb-3 flex items-center justify-center gap-2 text-[13.5px] text-white/65">{v.note} · friend taps Claim</p>
            <div className="flex gap-2.5">
              <button type="button" onClick={tryRevoke} disabled={busy} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-red-500/10 text-[16px] font-bold text-red-300 ring-1 ring-red-400/50" data-testid="revoke"><UndoIcon width="22" height="22" />Revoke</button>
              <button type="button" onClick={reshare} aria-label="Share the claim link again" className="flex h-14 w-[78px] items-center justify-center rounded-2xl bg-brand text-brand-fg"><ShareIcon width="24" height="24" /></button>
            </div>
          </div>
        ) : v.canPay ? (
          <div className="space-y-2 px-4 pb-4 pt-3">
            <PayButton seats={[seat]} cents={v.payCents} label={`Pay ${usd(v.payCents)}${v.offCents ? ` · ${usd(v.offCents)} off` : ''}`} />
            <div className="flex justify-center gap-5 pt-1">
              <ActionDot icon={ShareIcon} label="Send" onClick={onSend} testid="send" />
              <ActionDot icon={LinkIcon} label="Event" onClick={shareEvent} />
            </div>
          </div>
        ) : (
          <div className="flex justify-center gap-5 px-4 pb-4 pt-3">
            <ActionDot icon={ShareIcon} label="Send" active={v.canSend} disabled={!v.canSend && v.sendBlock !== 'unpaid'} onClick={onSend} testid="send" />
            <ActionDot icon={LinkIcon} label="Event" onClick={shareEvent} />
            {ev.id && <ActionDot icon={CalendarPlusIcon} label="Calendar" onClick={() => downloadIcs(calEv)} />}
          </div>
        )}
      </div>
      <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-[12.5px] text-white/50">
        {v.key === 'transfer_pending' ? 'Revoke gives the ticket back with a fresh code'
          : v.qr === 'live' ? <><RefreshIcon width="14" height="14" className="text-brand" />{v.inside ? 'Same QR re-enters · stays live all night' : 'New code every 30 s · same QR re-enters'}</> : ''}
      </p>
      {sheet === 'send' && <SendSheet seat={seat} onClose={() => setSheet('')} onSent={(s) => s && setSeat(s)} />}
      {sheet === 'payfirst' && <PayFirstSheet seat={seat} onClose={() => setSheet('')} />}
    </div>
  )
}
