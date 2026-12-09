import { useState } from 'react'
import FloatSheet from '../FloatSheet'
import { GoldButton, Chip } from './TixUi'
import { ShareIcon, QrIcon, ClockIcon, LockIcon, UndoIcon, CardIcon, ChatIcon, MailIcon, ClipboardIcon } from '../Icons'
import { usd, sharePayload } from '../../lib/ticketEngine'
import { shareLink, canNativeShare } from '../../lib/share'
import { copyText } from '../../lib/clipboard'
import FlyerImage from '../FlyerImage'
import { flyerSrc } from '../../lib/flyer'
import { transferSeat, paySeats, ticketErrorText } from '../../lib/ticketApi'
import { showToast } from '../../lib/toast'

// "Send 1 ticket to a friend" (tix-06): confirm, then the phone's own share sheet (navigator.share) with the /claim link; copy-link where
// Web Share isn't available. Never a screenshot. The link works 48 h or until the event starts; one hop; revocable until claimed.
export function SendSheet({ seat, onClose, onSent, onShareFallback }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async (close) => {
    setBusy(true); setError('')
    try {
      const out = await transferSeat(seat.seat_id)
      const p = sharePayload(out, seat)   // title "Ticket for …" is the link-preview title in the phone's share sheet
      if (!canNativeShare(p.url) && onShareFallback) onShareFallback(p)   // no Web Share here: our own sheet (Messages / Mail / Copy link)
      else if ((await shareLink(p)) === 'copied') showToast({ text: 'Claim link copied', ms: 3000 })
      onSent?.(out.seat)
      close()
    } catch (e) { setError(ticketErrorText(e)) }
    setBusy(false)
  }
  const rows = [
    [ClockIcon, <>Link works <b className="text-white">48 h</b>, or until the event starts</>],
    [LockIcon, <>They own it · <b className="text-white">can’t be sent again</b></>],
    [UndoIcon, <>Revoke any time before they claim</>],
  ]
  return (
    <FloatSheet label="Send ticket to a friend" onClose={onClose} testid="send-sheet">
      {(close) => (
        <div className="pb-1">
          <div className="mb-3 flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand text-brand-fg"><ShareIcon width="21" height="21" /></span>
            <p className="font-display text-[19px] font-semibold">Send 1 ticket to a friend</p>
          </div>
          <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3 ring-1 ring-white/10">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-white text-black"><QrIcon width="22" height="22" /></span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 font-semibold">Ticket {seat.seat_label}{seat.tier?.name && <Chip>{seat.tier.name}</Chip>}</span>
              <span className="block truncate text-[12px] text-white/50">{seat.event?.title || seat.link?.title}</span>
            </span>
          </div>
          <ul className="my-3 space-y-2.5 text-[14px] text-white/70">
            {rows.map(([I, t], i) => <li key={i} className="flex items-start gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-brand"><I width="17" height="17" /></span><span className="pt-1">{t}</span></li>)}
          </ul>
          {error && <p className="mb-2 text-center text-sm text-red-300" role="alert">{error}</p>}
          <GoldButton icon={ShareIcon} busy={busy} onClick={() => go(close)} data-testid="send-confirm">Send</GoldButton>
        </div>
      )}
    </FloatSheet>
  )
}

// "Pay first to send" (tix-08): an unpaid (reserved) seat can't be sent; paying unlocks Send. Or keep it and pay at the door.
export function PayFirstSheet({ seat, onClose, door = false }) {
  return (
    <FloatSheet label="Pay first to send" onClose={onClose} testid="pay-first-sheet">
      <div className="pb-1">
        <div className="mb-3 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand/90 text-brand-fg"><LockIcon width="21" height="21" /></span>
          <p className="font-display text-[19px] font-semibold">Pay first to send</p>
        </div>
        <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3 ring-1 ring-white/10">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/10 text-white/70"><QrIcon width="22" height="22" /></span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 font-semibold">Ticket {seat.seat_label}{seat.tier?.name && <Chip>{seat.tier.name}</Chip>}</span>
            {Number(seat.discount_cents) > 0 && <span className="block text-[12px] text-white/50"><s>{usd(seat.price_cents)}</s> · {usd(seat.discount_cents)} off</span>}
          </span>
          <span className="font-display text-[22px] font-bold text-brand">{usd(seat.owes_cents)}</span>
        </div>
        <p className="my-3 flex items-start gap-3 text-[14px] text-white/65"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-brand"><ShareIcon width="16" height="16" /></span><span className="pt-1">{door ? 'Unpaid tickets can’t be sent. Pay at the door first.' : 'Unpaid tickets can’t be sent. Paying unlocks Send.'}</span></p>
        {door
          ? <p className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-brand/12 text-[16px] font-bold text-brand ring-1 ring-brand/40"><ClockIcon width="17" height="17" />{Number(seat.owes_cents) > 0 ? `Pay ${usd(seat.owes_cents)} at the door` : 'Pay at the door'}</p>
          : <><PayButton seats={[seat]} cents={seat.owes_cents} />
            <p className="mt-2 flex items-center justify-center gap-1.5 text-[12px] text-white/50"><ClockIcon width="13" height="13" />Or keep it and pay at the door</p></>}
      </div>
    </FloatSheet>
  )
}

// Pay reserved seats later (§6.4): Stripe Checkout, back to /t/<view_id>?paid=1.
export function PayButton({ seats, cents, label, className = '' }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try {
      const out = await paySeats(seats.map(s => s.seat_id))
      if (out.checkout_url) { window.location.assign(out.checkout_url); return }
      showToast({ text: 'Checkout opens here once card payments are live', ms: 3000 })
    } catch (e) { setError(ticketErrorText(e)) }
    setBusy(false)
  }
  return (
    <>
      <GoldButton icon={CardIcon} busy={busy} onClick={go} className={className} data-testid="pay-seat">{label || `Pay ${usd(cents)}`}</GoldButton>
      {error && <p className="mt-2 text-center text-sm text-red-300" role="alert">{error}</p>}
    </>
  )
}

// Where the phone has no share sheet (desktop): the same link preview, then Messages / Mail / Copy link (tix-20). Never a screenshot.
export function ShareFallbackSheet({ seat, payload, onClose }) {
  const ev = seat.event || {}
  const body = encodeURIComponent(`${payload.text ? `${payload.text}\n` : ''}${payload.url}`)
  const copy = async () => { showToast({ text: (await copyText(payload.url)) ? 'Claim link copied' : 'Couldn’t copy the link', ms: 3000 }) }
  const Opt = ({ icon: I, label, href, onClick, testid }) => {
    const cls = 'flex w-[76px] flex-col items-center gap-1.5 text-[12.5px] text-white/70'
    const dot = <span className="flex h-[60px] w-[60px] items-center justify-center rounded-2xl bg-white/[0.09] text-white"><I width="26" height="26" /></span>
    return href ? <a href={href} className={cls} data-testid={testid}>{dot}{label}</a> : <button type="button" onClick={onClick} className={cls} data-testid={testid}>{dot}{label}</button>
  }
  return (
    <FloatSheet label="Share ticket" onClose={onClose} testid="share-fallback">
      {() => (
        <div className="pb-1">
          <div className="flex items-center gap-3 border-b border-white/10 pb-3">
            <span className="block h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-zinc-800">{ev.flyer_url && <FlyerImage src={flyerSrc(ev.flyer_url, { w: 160 })} alt="" className="h-full w-full object-cover" />}</span>
            <span className="min-w-0"><span className="block truncate font-display text-[17px] font-semibold" data-testid="share-title">{payload.title}</span>
              <span className="block truncate text-[13px] text-white/50">{[payload.text, payload.url.replace(/^https?:\/\//, '')].filter(Boolean).join(' · ')}</span></span>
          </div>
          <div className="flex justify-around pt-4">
            <Opt icon={ChatIcon} label="Messages" href={`sms:?&body=${body}`} testid="share-messages" />
            <Opt icon={MailIcon} label="Mail" href={`mailto:?subject=${encodeURIComponent(payload.title)}&body=${body}`} testid="share-mail" />
            <Opt icon={ClipboardIcon} label="Copy link" onClick={copy} testid="share-copy" />
          </div>
        </div>
      )}
    </FloatSheet>
  )
}
