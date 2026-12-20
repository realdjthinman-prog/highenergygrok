import { useCallback, useEffect, useMemo, useState } from 'react'
import { pt } from '../../lib/pointerCopy'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { cancelSeats, getMine, getMyPasses, ticketErrorText } from '../../lib/ticketApi'
import FloatSheet from '../FloatSheet'
import { showToast } from '../../lib/toast'
import { seatView } from '../../lib/ticketEngine'
import { splitNextUp, filterSeats, sortByDate, bucketOf, groupByEvent } from '../../lib/mySeatsList'
import { Chip, evWhen } from './TixUi'
import { SendSheet } from './SendSheets'
import LiveQr from './LiveQr'
import { usePayAtDoor, withDoor } from '../../lib/usePayAtDoor'
import FlyerImage from '../FlyerImage'
import MyPackages from './PackageParts'
import { BatchPassCard } from '../../pages/passes/MyPasses'
import { flyerSrc } from '../../lib/flyer'
import { TicketIcon, QrIcon, ShareIcon, CheckIcon, HandIcon, ClockIcon, CardIcon, ChevronDownIcon, CloseIcon } from '../Icons'
import { seatNumberLabel } from '../../lib/passes'

// My Tickets on the ticket engine (tix-03, option B): a pinned "Next up" card for the soonest upcoming ticket with its live QR,
// then an All / Paid / Reserved filter over one date-sorted list of the other upcoming tickets, and past tickets in a collapsed
// "Past" row that loads when=past only when opened. One row per SEAT (one person, one QR). Tap a ticket -> /t/<view_id>, where
// Pay now (reserved) and Send (paid) live. Cancel for an unpaid reservation stays on its row, because /t/ has no cancel.
const path = (s) => s.view_path || `/t/${s.view_id}`
const titleOf = (s) => s.event?.title || s.link?.title || 'Ticket'

export default function MySeats() {
  const [data, setData] = useState(null)
  const [batches, setBatches] = useState([])
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [sheet, setSheet] = useState(null)   // { kind: 'send' | 'cancel', seat }
  const [pastOpen, setPastOpen] = useState(false)
  const [past, setPast] = useState(null)
  const [pastError, setPastError] = useState('')
  const load = useCallback(() => {
    setError('')
    return Promise.all([
      getMine('upcoming').catch(e => { setError(ticketErrorText(e)); return { seats: [] } }),
      getMyPasses().catch(() => ({ batches: [] })),
    ]).then(([mineRes, passRes]) => {
      setData(mineRes || { seats: [] })
      setBatches(Array.isArray(passRes?.batches) ? passRes.batches : [])
    })
  }, [])
  useEffect(() => { load() }, [load])
  const loadPast = useCallback(() => { setPastError(''); return getMine('past').then(setPast, e => { setPast({ seats: [] }); setPastError(ticketErrorText(e)) }) }, [])
  const togglePast = () => { const open = !pastOpen; setPastOpen(open); if (open && past === null) loadPast() }
  const reloadAll = () => { load(); if (past !== null) loadPast() }
  const seats = data?.seats || []
  const { next, rest } = useMemo(() => splitNextUp(seats), [seats])
  const shown = useMemo(() => filterSeats(rest, filter), [rest, filter])
  const groups = useMemo(() => groupByEvent(next ? shown : seats, batches), [next, shown, seats, batches])
  const pastSeats = useMemo(() => sortByDate(past?.seats || []).reverse(), [past])
  const onShare = (s, v) => { if (v.shareMode === 'send') setSheet({ kind: 'send', seat: s }) }
  const onCancel = (seat) => setSheet({ kind: 'cancel', seat })
  const hasAny = seats.length > 0 || batches.length > 0
  return (
    <div className="mx-auto max-w-md pb-8" data-testid="my-seats">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand text-brand-fg"><TicketIcon width="22" height="22" /></span>
        <h1 className="font-display text-[26px] font-semibold">My Tickets</h1>
      </div>
      <MyPackages className="mb-4" />
      {data === null && <div className="space-y-3" aria-busy="true">{[0, 1].map(i => <div key={i} className="skeleton h-24" />)}</div>}
      {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
      {data && !error && !hasAny && <p className="py-8 text-center text-white/55" data-testid="my-seats-empty">No tickets yet</p>}
      {next && <NextUp seat={next} onShare={onShare} onCancel={onCancel} />}
      {next && rest.length > 0 && (
        <Segmented value={filter} onChange={setFilter} counts={{ all: rest.length, paid: filterSeats(rest, 'paid').length, reserved: filterSeats(rest, 'reserved').length }} />
      )}
      {groups.length > 0 && (
        <div className={next ? 'mt-4 space-y-4' : 'space-y-4'} data-testid="my-seats-list">
          {groups.map(g => (
            <EventGroup key={g.key} group={g} onShare={onShare} onCancel={onCancel} onReload={reloadAll} />
          ))}
        </div>
      )}
      {next && rest.length > 0 && shown.length === 0 && batches.length === 0 && (
        <p className="mt-6 text-center text-[13px] text-white/45" data-testid="my-seats-filter-empty">{filter === 'paid' ? 'No paid tickets' : 'No reserved tickets'}</p>
      )}
      {next && rest.length === 0 && batches.length === 0 && <p className="mt-6 text-center text-[13px] text-white/40" data-testid="my-seats-single">Your other tickets will show here</p>}
      {data && !error && (
        <PastSection open={pastOpen} onToggle={togglePast} seats={pastSeats} loading={pastOpen && past === null} error={pastError} />
      )}
      {sheet?.kind === 'send' && <SendSheet seat={sheet.seat} onClose={() => setSheet(null)} onSent={() => reloadAll()} />}
      {sheet?.kind === 'cancel' && <CancelSeatSheet seat={sheet.seat} onClose={() => setSheet(null)} onDone={() => { setSheet(null); reloadAll() }} />}
    </div>
  )
}

function EventGroup({ group, onShare, onCancel, onReload }) {
  const ev = group.event || {}
  const title = ev.title || group.seats[0]?.link?.title || 'Event'
  const showHeader = group.batches.length > 0 || group.seats.length > 1
  if (!showHeader && group.seats.length === 1) {
    return <ul className="space-y-2"><SeatRow seat={group.seats[0]} onShare={onShare} onCancel={onCancel} /></ul>
  }
  return (
    <section className="rounded-2xl bg-white/[0.03] p-3 ring-1 ring-white/10" data-testid="my-event-group">
      <div className="mb-2.5 flex items-center gap-2.5">
        {ev.flyer_url && <span className="block h-14 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800"><FlyerImage src={flyerSrc(ev.flyer_url, { w: 140 })} alt="" className="h-full w-full object-cover" /></span>}
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[16px] font-semibold uppercase leading-tight">{title}</p>
          {ev.event_date && <p className="truncate text-[12.5px] text-brand">{evWhen(ev)}</p>}
          {ev.venue && <p className="truncate text-[12px] text-white/50">{ev.venue}</p>}
        </div>
      </div>
      {group.seats.length > 0 && (
        <div className={group.batches.length > 0 ? 'mb-3' : ''}>
          {group.batches.length > 0 && <p className="mb-1.5 px-0.5 text-[12px] font-semibold uppercase tracking-wide text-white/55">Your tickets</p>}
          <ul className="space-y-2">{group.seats.map(s => <SeatRow key={s.seat_id} seat={s} onShare={onShare} onCancel={onCancel} />)}</ul>
        </div>
      )}
      {group.batches.length > 0 && (
        <div className="space-y-2.5">
          {group.batches.map(b => <BatchPassCard key={b.pass.id} batch={b} onChange={onReload} embedded />)}
        </div>
      )}
    </section>
  )
}

function Segmented({ value, onChange, counts }) {
  const seg = [['all', TicketIcon, 'All'], ['paid', CardIcon, 'Paid'], ['reserved', HandIcon, 'Reserved']]
  return (
    <div className="mt-5 flex rounded-full bg-white/[0.06] p-1 ring-1 ring-white/10" role="tablist" aria-label="Filter tickets" data-testid="my-seats-seg">
      {seg.map(([k, Icon, label]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} aria-label={`${label} (${counts[k]})`} onClick={() => onChange(k)} data-filter={k}
          className={`flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full text-[14px] font-semibold transition ${value === k ? 'bg-brand text-brand-fg' : 'text-white/70'}`}>
          <Icon width="18" height="18" /><span>{label}</span>
        </button>
      ))}
    </div>
  )
}

// Status badge: the existing seatView() chip text (e.g. "Paid $15", "Reserved · unpaid", "Pay $20 at the door", "Confirming payment").
function StatusChip({ v, reserved }) {
  if (!v.chip) return null
  const Icon = v.chip.tone === 'green' ? CheckIcon : reserved ? HandIcon : v.key === 'transfer_pending' ? ShareIcon : undefined
  return <Chip tone={v.chip.tone} icon={Icon} testid="seat-chip">{v.chip.text}</Chip>
}

function NextUp({ seat, onShare, onCancel }) {
  const nav = useNavigate()
  const v = seatView(withDoor(seat, usePayAtDoor(seat)))
  const reserved = v.key === 'reserved' || v.key === 'pending'
  const [full, setFull] = useState(false)
  const ev = seat.event || {}
  const showQr = v.qr === 'live'
  const open = () => nav(path(seat))
  return (
    <section className="relative overflow-hidden rounded-[22px] border border-brand/35 p-3.5" style={{ background: 'linear-gradient(180deg, rgb(34 28 14), rgb(14 13 10) 70%)' }} aria-label="Next up" data-testid="my-seats-next">
      <button type="button" onClick={open} className="absolute inset-0 rounded-[22px]" aria-label={`Open ticket ${seat.seat_label}, ${titleOf(seat)}`} data-testid="my-seats-next-open" />
      <div className="pointer-events-none relative">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-brand">Next up</span>
          <span className="flex items-center gap-1.5">
            {v.shareMode === 'send' && (
              <button type="button" onClick={() => onShare(seat, v)} aria-label="Send to a friend" data-testid="seat-share" className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full bg-brand/15 text-brand ring-1 ring-brand/35"><ShareIcon width="17" height="17" /></button>
            )}
            {seat.actions?.cancel && (
              <button type="button" onClick={() => onCancel(seat)} aria-label={reserved ? 'Cancel reservation' : 'Cancel ticket'} data-testid="seat-cancel" className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.07] text-white/60 ring-1 ring-white/10"><CloseIcon width="17" height="17" /></button>
            )}
            <StatusChip v={v} reserved={reserved} />
          </span>
        </div>
        <div className="flex gap-3">
          <span className="block h-[84px] w-[66px] shrink-0 overflow-hidden rounded-lg bg-zinc-800">{ev.flyer_url && <FlyerImage src={flyerSrc(ev.flyer_url, { w: 160 })} alt="" className="h-full w-full object-cover" />}</span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-[18px] font-semibold uppercase leading-tight">{titleOf(seat)}</p>
            {ev.event_date && <p className="mt-0.5 text-[13px] text-white/60" data-testid="seat-when">{evWhen(ev)}</p>}
            {ev.venue && <p className="truncate text-[13px] text-white/55">{ev.venue}</p>}
            <p className="mt-0.5 text-[12px] text-white/45">Ticket {seat.seat_label}{seat.tier?.name ? ` · ${seat.tier.name}` : ''}</p>
          </div>
        </div>
        {showQr ? (
          <>
            <button type="button" onClick={(e) => { e.stopPropagation(); setFull(true) }} className="pointer-events-auto relative mt-3 flex w-full flex-col items-center rounded-2xl pb-1 pt-1" aria-label="Show QR full screen" data-testid="my-seats-next-qr">
              <LiveQr seat={seat} inside={v.inside} size="h-[216px] w-[216px]" compact />
            </button>
            <p className="mt-4 flex items-center justify-center gap-1.5 text-[12px] text-white/50"><QrIcon width="14" height="14" />{pt("Tap the QR for full screen")}</p>
          </>
        ) : (
          <p className="mt-3 flex h-12 items-center justify-center gap-2 rounded-2xl bg-white/[0.06] text-[14px] font-semibold text-white/75 ring-1 ring-white/10" data-testid="my-seats-next-noqr"><TicketIcon width="18" height="18" />Open ticket</p>
        )}
      </div>
      {full && <QrFullScreen seat={seat} v={v} onClose={() => setFull(false)} />}
    </section>
  )
}

// Full-screen QR: a white page so the phone can go bright and any door camera reads it. Tap anywhere or the X to close.
function QrFullScreen({ seat, v, onClose }) {
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [onClose])
  const ev = seat.event || {}
  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-white px-5 text-black" role="dialog" aria-modal="true" aria-label="Ticket QR code" onClick={onClose} data-testid="qr-fullscreen">
      <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] flex h-11 w-11 items-center justify-center rounded-full bg-black/[0.06] text-black" data-testid="qr-fullscreen-close"><CloseIcon width="22" height="22" /></button>
      <p className="mb-1 max-w-full truncate text-center font-display text-[20px] font-semibold uppercase">{titleOf(seat)}</p>
      <p className="mb-5 text-center text-[14px] text-black/60">{[ev.event_date && evWhen(ev), `Ticket ${seat.seat_label}`].filter(Boolean).join(' · ')}</p>
      <div onClick={(e) => e.stopPropagation()}><LiveQr seat={seat} inside={v.inside} size="h-[min(78vw,320px)] w-[min(78vw,320px)]" /></div>
      {v.chip && <p className="mt-8 text-center text-[15px] font-semibold text-black/70">{v.chip.text}</p>}
    </div>,
    document.body,
  )
}

function SeatRow({ seat, onShare, onCancel, past = false }) {
  const nav = useNavigate()
  const v = seatView(withDoor(seat, usePayAtDoor(seat)))
  const out = v.key === 'transferred_out'
  const reserved = v.key === 'reserved' || v.key === 'pending'
  const ev = seat.event || {}
  const live = v.qr === 'live' && !reserved && !past
  return (
    <li className={`rounded-2xl ring-1 ${reserved && !past ? 'bg-brand/[0.04] ring-brand/30' : 'bg-white/[0.04] ring-white/10'} ${out || past ? 'opacity-60' : ''}`} data-testid="seat-row" data-state={v.key} data-bucket={bucketOf(seat)}>
      <div className="flex items-center gap-1.5 p-2.5">
        <button type="button" onClick={() => nav(path(seat))} disabled={out} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" aria-label={`Open ticket ${seat.seat_label}, ${titleOf(seat)}`}>
          <span className="block h-[60px] w-[48px] shrink-0 overflow-hidden rounded-lg bg-zinc-800">{ev.flyer_url && <FlyerImage src={flyerSrc(ev.flyer_url, { w: 160 })} alt="" className="h-full w-full object-cover" />}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-display text-[15px] font-semibold uppercase">{titleOf(seat)}</span>
            {ev.event_date && <span className="block truncate text-[13px] text-brand">{evWhen(ev)}</span>}
            <span className="mt-1 flex items-center gap-1.5"><StatusChip v={v} reserved={reserved} />{seatNumberLabel(seat) && seatNumberLabel(seat) !== '1 of 1' && <span className="whitespace-nowrap text-[12px] text-white/45">{seatNumberLabel(seat)}</span>}</span>
          </span>
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${live ? 'bg-white text-black' : 'bg-white/10 text-white/60'}`} aria-hidden="true"><QrIcon width="22" height="22" /></span>
        </button>
        {!past && !out && v.shareMode === 'send' && (
          <button type="button" onClick={() => onShare(seat, v)} aria-label="Send to a friend" data-testid="seat-share" data-share={v.shareMode}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand ring-1 ring-brand/35"><ShareIcon width="18" height="18" /></button>
        )}
        {!past && seat.actions?.cancel && (
          <button type="button" onClick={() => onCancel(seat)} aria-label={reserved ? 'Cancel reservation' : 'Cancel ticket'} data-testid="seat-cancel"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-white/60 ring-1 ring-white/10"><CloseIcon width="18" height="18" /></button>
        )}
      </div>
    </li>
  )
}

function PastSection({ open, onToggle, seats, loading, error }) {
  return (
    <section className="mt-5" data-testid="my-seats-past">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex h-11 w-full items-center justify-between rounded-2xl bg-white/[0.05] px-3.5 text-[15px] font-semibold text-white/80 ring-1 ring-white/10" data-testid="my-seats-past-toggle">
        <span className="flex items-center gap-2"><ClockIcon width="16" height="16" className="text-white/45" />Past{seats.length > 0 && <span className="tabular-nums text-white/45">{seats.length}</span>}</span>
        <ChevronDownIcon width="20" height="20" className={`transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && loading && <div className="skeleton mt-2 h-20" aria-busy="true" />}
      {open && error && <p className="mt-2 text-sm text-red-300" role="alert">{error}</p>}
      {open && !loading && !error && !seats.length && <p className="py-5 text-center text-[13px] text-white/50">No past tickets</p>}
      {open && seats.length > 0 && <ul className="mt-2 space-y-2">{seats.map(s => <SeatRow key={s.seat_id} seat={s} past />)}</ul>}
    </section>
  )
}

// Cancel a ticket that wasn't paid (a reservation or a free RSVP; `cancel-seat`, §6.4a): the seat becomes void and the spot goes back on sale. Paid seats are
// refunded by an admin instead, so the button only exists when the server says seat.actions.cancel.
function CancelSeatSheet({ seat, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try { await cancelSeats([seat.seat_id]); showToast({ text: 'Ticket cancelled', ms: 2500 }); onDone() } catch (e) { setError(ticketErrorText(e)); setBusy(false) }
  }
  return (
    <FloatSheet label="Cancel ticket" onClose={onClose} testid="cancel-seat-sheet">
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
