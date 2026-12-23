import { useState } from 'react'
import FloatSheet from '../FloatSheet'
import { GoldButton, Chip } from './TixUi'
import { ShareIcon, QrIcon, ClockIcon, LockIcon, UndoIcon, CardIcon, ChatIcon, MailIcon, ClipboardIcon } from '../Icons'
import { usd, sharePayload } from '../../lib/ticketEngine'
import { linkOnlyUrl } from '../../lib/passes'
import { ticketSharePayload, ticketShareMessage, seatDeal, cleanRecipientName } from '../../lib/ticketShareText'
import { canOpenSms, smsHref } from '../../lib/shareIntents'
import { noteOutbound } from '../../lib/updateGuard'
import { shareLink, canNativeShare } from '../../lib/share'
import { copyText } from '../../lib/clipboard'
import FlyerImage from '../FlyerImage'
import { flyerSrc } from '../../lib/flyer'
import { transferSeat, paySeats, ticketErrorText } from '../../lib/ticketApi'
import { showToast } from '../../lib/toast'
import { beginCheckout as adBeginCheckout } from '../../lib/adAttr'

// "Send 1 ticket to a friend" (tix-06): confirm, then the phone's own share sheet (navigator.share) with the /claim link; copy-link where
// Web Share isn't available. Never a screenshot. The link works 48 h or until the event starts; one hop; revocable until claimed.
export function SendSheet({ seat, onClose, onSent, onShareFallback }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [recipient, setRecipient] = useState('')   // optional name on the ticket
  const go = async (close) => {
    setBusy(true); setError('')
    try {
      const want = cleanRecipientName(recipient)
      const out = await transferSeat(seat.seat_id, want || undefined)
      const p = { ...sharePayload(out, seat), recipient_name: want || out.recipient_name || '', deal: seatDeal(seat) }
      if (!canNativeShare(p.url) && onShareFallback) onShareFallback(p)   // no Web Share here: our own sheet (Messages / Mail / Copy link)
      else if ((await shareLink(ticketSharePayload({ name: p.recipient_name, deal: p.deal, url: p.url, title: p.title }))) === 'copied') showToast({ text: 'Message copied', ms: 3000 })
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
          <label className="mb-3 block"><span className="mb-1 block px-1 text-[12.5px] text-white/55">Recipient name (optional)</span>
            <input value={recipient} onChange={(e) => setRecipient(e.target.value.slice(0, 60))} placeholder="Who is this ticket for? e.g. Jordan" aria-label="Recipient name (optional)" data-testid="send-recipient" className="h-12 w-full rounded-xl bg-white/[0.07] px-3.5 text-[16px] outline-none ring-1 ring-white/10 focus:ring-brand/60" /></label>
          {error && <p className="mb-2 text-center text-sm text-red-300" role="alert">{error}</p>}
          <GoldButton icon={ShareIcon} busy={busy} onClick={() => go(close)} data-testid="send-confirm">Send</GoldButton>
        </div>
      )}
    </FloatSheet>
  )
}

export function PayButton({ seats, cents, label, className = '' }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try {
      const attr = adBeginCheckout({ value: (Number(cents) || 0) / 100, kind: 'ticket' })   // no-op unless the Pixel is configured
      const out = await paySeats(seats.map(s => s.seat_id), attr)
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
  const link = linkOnlyUrl(payload.url)
  // "Jordan, claim your free ticket <link>" (user, 2026-12-19); the name is the recipient name on the ticket
  const message = ticketShareMessage({ name: payload.recipient_name, deal: payload.deal || seatDeal(seat), url: link })
  const body = encodeURIComponent(message)
  // Messages used to be a plain <a href="sms:...">. The sheet only shows where the browser has no share sheet, which is mostly
  // computers, and a computer has no texting app: the sms: navigation failed there ("scheme does not have a registered handler")
  // or left the page. Same rule as the event / pass Text buttons: phones open Messages, computers copy the link to paste into a text.
  const messages = async () => {
    if (canOpenSms()) { noteOutbound(); window.location.href = smsHref(message); return }
    showToast({ text: (await copyText(message)) ? 'Message copied. Paste it into a text' : 'Couldn’t copy the link', ms: 3000 })
  }
  const copy = async () => { showToast({ text: (await copyText(message)) ? 'Message copied' : 'Couldn’t copy the message', ms: 3000 }) }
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
              <span className="block truncate text-[13px] text-white/50">{message}</span></span>
          </div>
          <div className="flex justify-around pt-4">
            <Opt icon={ChatIcon} label="Messages" onClick={messages} testid="share-messages" />
            <Opt icon={MailIcon} label="Mail" href={`mailto:?subject=${encodeURIComponent(payload.title)}&body=${body}`} testid="share-mail" />
            <Opt icon={ClipboardIcon} label="Copy link" onClick={copy} testid="share-copy" />
          </div>
        </div>
      )}
    </FloatSheet>
  )
}
