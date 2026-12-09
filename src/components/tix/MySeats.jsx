import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { cancelSeats, getMine, ticketErrorText } from '../../lib/ticketApi'
import FloatSheet from '../FloatSheet'
import { showToast } from '../../lib/toast'
import { seatView, usd } from '../../lib/ticketEngine'
import { Chip, evWhen } from './TixUi'
import { SendSheet, PayFirstSheet, PayButton } from './SendSheets'
import { usePayAtDoor, withDoor } from '../../lib/usePayAtDoor'
import FlyerImage from '../FlyerImage'
import { flyerSrc } from '../../lib/flyer'
import { TicketIcon, QrIcon, ShareIcon, CheckIcon, HandIcon, ClockIcon, InfoIcon, ChevronRightIcon, CloseIcon } from '../Icons'

// My Tickets on the ticket engine (tix-03): one row per SEAT (one person, one QR), grouped under its event. A paid seat has its share
// button (send to a friend); a reserved one shows "Pay $15 · $5 off" and can't be sent until paid. Tap a seat -> /t/<view_id>.
export default function MySeats() {
  const nav = useNavigate()
  const [when, setWhen] = useState('upcoming')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [sheet, setSheet] = useState(null)   // { kind: 'send'|'payfirst', seat }
  const load = () => { setData(null); setError(''); getMine(when).then(setData, e => { setData({ seats: [] }); setError(ticketErrorText(e)) }) }
  useEffect(load, [when]) // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => {
    const m = new Map()
    for (const s of data?.seats || []) {
      const k = s.event?.id || s.link?.id || s.order_id
      if (!m.has(k)) m.set(k, { key: k, event: s.event, link: s.link, seats: [] })
      m.get(k).seats.push(s)
    }
    return [...m.values()]
  }, [data])
  const anyReserved = (data?.seats || []).some(s => s.status === 'reserved')
  const onShare = (s, v) => { if (v.canSend) setSheet({ kind: 'send', seat: s }); else if (v.sendBlock === 'unpaid') setSheet({ kind: 'payfirst', seat: s, door: !!v.payAtDoor }) }
  return (
    <div className="mx-auto max-w-md pb-8" data-testid="my-seats">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand text-brand-fg"><TicketIcon width="22" height="22" /></span>
        <h1 className="font-display text-[26px] font-semibold">My Tickets</h1>
      </div>
      <div className="mb-4 flex gap-2" role="tablist">
        {[['upcoming', 'Upcoming'], ['past', 'Past']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={when === k} onClick={() => setWhen(k)}
            className={`rounded-full px-3.5 py-1.5 text-[14px] font-semibold ${when === k ? 'bg-brand text-brand-fg' : 'bg-white/10 text-white/75'}`}>{l}</button>
        ))}
      </div>
      {data === null && <div className="space-y-3" aria-busy="true">{[0, 1].map(i => <div key={i} className="skeleton h-24" />)}</div>}
      {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
      {data && !error && !groups.length && <p className="py-8 text-center text-white/55">{when === 'past' ? 'No past tickets' : 'No tickets yet'}</p>}
      <div className="space-y-5">
        {groups.map(g => (
          <section key={g.key} aria-label={g.event?.title || g.link?.title}>
            <Link to={g.event?.id ? `/e/${g.event.id}` : '#'} className="mb-2.5 flex items-center gap-3">
              <span className="block h-[60px] w-[48px] shrink-0 overflow-hidden rounded-lg bg-zinc-800">{g.event?.flyer_url && <FlyerImage src={flyerSrc(g.event.flyer_url, { w: 160 })} alt="" className="h-full w-full object-cover" />}</span>
              <span className="min-w-0">
                <span className="block truncate font-display text-[16px] font-semibold uppercase">{g.event?.title || g.link?.title}</span>
                {g.event && <span className="block text-[13px] text-brand">{evWhen(g.event)}</span>}
                {g.event?.venue && <span className="block truncate text-[12px] text-white/50">{g.event.venue}</span>}
              </span>
            </Link>
            <ul className="space-y-2">
              {g.seats.map(s => <SeatRow key={s.seat_id} seat={s} onOpen={() => nav(s.view_path || `/t/${s.view_id}`)} onShare={onShare} onCancel={(seat) => setSheet({ kind: 'cancel', seat })} />)}
            </ul>
          </section>
        ))}
      </div>
      {anyReserved && <p className="mt-8 flex items-start gap-2.5 rounded-2xl bg-white/[0.04] p-3 text-[12.5px] text-white/55 ring-1 ring-white/10"><InfoIcon width="16" height="16" className="mt-0.5 shrink-0 text-brand" />Reserved seats can be sent once they’re paid.</p>}
      {sheet?.kind === 'send' && <SendSheet seat={sheet.seat} onClose={() => setSheet(null)} onSent={() => load()} />}
      {sheet?.kind === 'cancel' && <CancelSeatSheet seat={sheet.seat} onClose={() => setSheet(null)} onDone={() => { setSheet(null); load() }} />}
      {sheet?.kind === 'payfirst' && <PayFirstSheet seat={sheet.seat} door={sheet.door} onClose={() => setSheet(null)} />}
    </div>
  )
}

function SeatRow({ seat, onOpen, onShare, onCancel }) {
  const v = seatView(withDoor(seat, usePayAtDoor(seat)))
  const out = v.key === 'transferred_out'
  const reserved = v.key === 'reserved' || v.key === 'pending'
  const chipIcon = v.chip?.tone === 'green' ? CheckIcon : reserved ? HandIcon : v.key === 'transfer_pending' ? ShareIcon : undefined
  return (
    <li className={`rounded-2xl ring-1 ${reserved ? 'bg-brand/[0.04] ring-brand/30' : 'bg-white/[0.04] ring-white/10'} ${out ? 'opacity-55' : ''}`} data-testid="seat-row" data-state={v.key}>
      <div className="flex items-center gap-3 p-3">
        <button type="button" onClick={onOpen} disabled={out} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Open ticket ${seat.seat_label}`}>
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${v.qr === 'live' && !reserved ? 'bg-white text-black' : 'bg-white/10 text-white/60'}`}><QrIcon width="24" height="24" /></span>
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-[15px] font-semibold">Ticket {seat.seat_label}{seat.tier?.name && <Chip>{seat.tier.name}</Chip>}</span>
            {v.chip && <span className="mt-1 block"><Chip tone={v.chip.tone} icon={chipIcon}>{v.chip.text}</Chip></span>}
          </span>
        </button>
        {!out && (v.canSend || v.sendBlock === 'unpaid')
          ? <button type="button" onClick={() => onShare(seat, v)} aria-label={v.canSend ? 'Send to a friend' : 'Pay first to send'} data-testid="seat-share"
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${v.canSend ? 'bg-brand/15 text-brand ring-1 ring-brand/35' : 'bg-white/[0.07] text-white/55'}`}><ShareIcon width="18" height="18" /></button>
          : !out && <ChevronRightIcon width="18" height="18" className="text-white/35" />}
      </div>
      {v.payAtDoor && seat.actions?.cancel && (
        <div className="flex justify-end px-3 pb-2 text-[12px]">
          <button type="button" onClick={() => onCancel(seat)} className="flex h-8 items-center gap-1 rounded-full px-2 text-white/55" data-testid="seat-cancel"><CloseIcon width="14" height="14" />Cancel</button>
        </div>
      )}
      {v.canPay && (
        <div className="px-3 pb-3">
          <PayButton seats={[seat]} cents={v.payCents} label={`Pay ${usd(v.payCents)}${v.offCents ? ` · ${usd(v.offCents)} off` : ''}`} className="!h-12 !text-[16px]" />
          <div className="mt-2 flex items-center justify-between text-[12px] text-white/45">
            <p className="flex items-center gap-1.5"><ClockIcon width="13" height="13" />Pay now or at the door</p>
            {seat.actions?.cancel && <button type="button" onClick={() => onCancel(seat)} className="flex h-8 items-center gap-1 rounded-full px-2 text-white/55" data-testid="seat-cancel"><CloseIcon width="14" height="14" />Cancel</button>}
          </div>
        </div>
      )}
    </li>
  )
}

// Cancel a reservation that wasn't paid (`cancel-seat`, §6.4a): the seat becomes void and the spot goes back on sale. Paid seats are
// refunded by an admin instead, so the button only exists when the server says seat.actions.cancel.
function CancelSeatSheet({ seat, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try { await cancelSeats([seat.seat_id]); showToast({ text: 'Reservation cancelled', ms: 2500 }); onDone() } catch (e) { setError(ticketErrorText(e)); setBusy(false) }
  }
  return (
    <FloatSheet label="Cancel reservation" onClose={onClose} testid="cancel-seat-sheet">
      {(close) => (
        <div className="pb-1">
          <p className="font-display text-[19px] font-semibold">Cancel ticket {seat.seat_label}?</p>
          <p className="mt-1 text-[14px] text-white/60">Your spot goes back on sale. You can reserve again if there’s room.</p>
          {error && <p className="mt-3 text-center text-sm text-red-300" role="alert">{error}</p>}
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={close} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-white/[0.08] text-[16px] font-semibold ring-1 ring-white/10">Keep it</button>
            <button type="button" onClick={go} disabled={busy} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-red-500/15 text-[16px] font-bold text-red-200 ring-1 ring-red-400/50 disabled:opacity-60" data-testid="cancel-seat-confirm"><CloseIcon width="19" height="19" />{busy ? '…' : 'Cancel it'}</button>
          </div>
        </div>
      )}
    </FloatSheet>
  )
}
