import { useEffect, useState } from 'react'
import { scanView, initials, groupLabel } from '../../lib/ticketEngine'
import { Chip } from './TixUi'
import { CheckIcon, CloseIcon, RefreshIcon, WarnIcon, ClockIcon, UndoIcon, WifiOffIcon, ScanIcon, CardIcon, HandIcon, CoinIcon, CalendarIcon, ImageIcon, QrXIcon, CalendarXIcon, BanIcon, SearchIcon, UsersIcon, ChevronRightIcon } from '../Icons'
import FlyerImage from '../FlyerImage'
import { flyerSrc } from '../../lib/flyer'

// One door scan result (tix-12 green, tix-13 amber re-entry, tix-14 red owes). The server's ScanResult decides tone, title, deal and buttons
// (API_CONTRACT §7); scanView only fills gaps. Buttons: Next · Admit / Refuse · Collected in person / Re-check · undo (small, top right).
const ICON = { check: CheckIcon, close: CloseIcon, refresh: RefreshIcon, warn: WarnIcon, clock: ClockIcon, undo: UndoIcon, wifi: WifiOffIcon, calendar: CalendarIcon, image: ImageIcon, 'qr-x': QrXIcon, 'calendar-x': CalendarXIcon, ban: BanIcon }
const LOOK = {
  green: { panel: 'linear-gradient(180deg, rgb(16 80 56), rgb(8 40 28))', ring: 'ring-emerald-400/30', dot: 'bg-emerald-400 text-emerald-950', title: 'text-emerald-200', box: 'bg-black/20 ring-emerald-300/25' },
  amber: { panel: 'linear-gradient(180deg, rgb(110 80 10), rgb(52 36 6))', ring: 'ring-amber-300/30', dot: 'bg-amber-400 text-amber-950', title: 'text-amber-200', box: 'bg-black/25 ring-amber-200/25' },
  red: { panel: 'linear-gradient(180deg, rgb(120 26 26), rgb(58 12 12))', ring: 'ring-red-300/30', dot: 'bg-red-500 text-white', title: 'text-red-100', box: 'bg-black/25 ring-red-200/25' },
  grey: { panel: 'linear-gradient(180deg, rgb(48 48 48), rgb(24 24 24))', ring: 'ring-white/15', dot: 'bg-white/20 text-white', title: 'text-white', box: 'bg-black/25 ring-white/15' },
}
// head: the event this door is open on (for "Scanning for …" under a wrong-event result). onGuestList opens the guest list.
// children: the offline guest list (tix-33), drawn between the header and the footnote.
// card: the guest's display name and picture (user profiles phase 2), or null for today's ticket name and initials.
export default function DoorResult({ result, card = null, head = null, busy = '', onNext, onAdmit, onRefuse, onCollect, onRecheck, onUndo, onGuestList, children }) {
  const v = scanView(result)
  const L = LOOK[v.tone] || LOOK.grey
  const Icon = ICON[v.icon] || CloseIcon
  const has = (a) => v.actions.includes(a)
  const DealIcon = v.deal?.owes ? HandIcon : v.deal?.kind === 'collected' ? CoinIcon : CardIcon
  // group check-in: the stepper starts at everyone left in the group; staff counts down to who is actually here
  const group = v.group?.pending && has('admit') && !v.legacySeats ? v.group : null
  const [count, setCount] = useState(group?.left || 1)
  useEffect(() => { setCount(group?.left || 1) }, [result?.scan_id, group?.left])
  const admittedN = v.groupAdmitted > 1 ? v.groupAdmitted : 0
  return (
    <div className={`flex min-h-[420px] flex-1 flex-col rounded-[26px] p-4 ring-1 ${L.ring}`} style={{ background: L.panel }} role="status" aria-live="assertive" data-testid="door-result" data-tone={v.tone} data-result={v.result}>
      <div className="flex items-start gap-3">
        <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full ${L.dot}`}><Icon width="28" height="28" /></span>
        <div className="min-w-0 flex-1 pt-1">
          <p className={`font-display font-semibold leading-tight ${L.title} ${v.other || v.hint || v.guestList ? 'text-[24px]' : 'text-[20px]'}`}>{v.title}</p>
          {v.sub && !v.other && <p className="text-[12.5px] text-white/60">{v.sub}</p>}
        </div>
        {has('undo') && <button type="button" onClick={onUndo} disabled={!!busy} aria-label="Undo check-in" className="flex h-9 w-9 items-center justify-center rounded-full bg-black/25 text-white/75" data-testid="door-undo"><UndoIcon width="17" height="17" /></button>}
      </div>
      {group && (
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-brand/15 px-4 py-3 ring-2 ring-brand/60" data-testid="door-group">
          <UsersIcon width="30" height="30" className="shrink-0 text-brand" />
          <div className="min-w-0">
            <p className="font-display text-[26px] font-bold leading-tight text-brand" data-testid="door-group-label">{groupLabel(group)}</p>
            <p className="text-[12.5px] text-white/70">This QR can admit {group.left} people on this order. Count who is here.</p>
          </div>
        </div>
      )}
      {admittedN > 0 && (
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-black/20 px-4 py-3 ring-1 ring-emerald-300/30" data-testid="door-group-admitted">
          <UsersIcon width="26" height="26" className="shrink-0 text-emerald-200" />
          <p className="font-display text-[22px] font-bold leading-tight">{admittedN} people checked in{v.group?.left > 0 ? ` · ${v.group.left} still unused` : ''}</p>
        </div>
      )}
      {v.holder && (
        <div className="mt-4 flex items-center gap-3">
          {result?.holder_photo_url || card?.avatar
            ? <img src={result?.holder_photo_url || card.avatar} alt="" className="h-14 w-14 rounded-full object-cover" data-testid="door-holder-photo" />
            : <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15 font-display text-[18px] font-bold">{initials(card?.name || v.holder)}</span>}
          <div>
            <p className="font-display text-[24px] font-semibold leading-tight">{card?.name || v.holder}</p>
            {card?.name && card.name !== v.holder && <p className="text-[12.5px] text-white/60" data-testid="door-ticket-name">Name on ticket: {v.holder}</p>}
            <p className="mt-0.5 flex items-center gap-2 text-[13px] text-white/70">{v.tier && <Chip>{v.tier}</Chip>}{v.seatLabel}{v.chip && <Chip tone="amber" icon={v.chip.icon === 'clock' ? ClockIcon : undefined}>{v.chip.text}</Chip>}</p>
          </div>
        </div>
      )}
      {v.deal && (
        <div className={`mt-4 flex items-center gap-3 rounded-2xl px-4 py-3 ring-1 ${L.box}`} data-testid="door-deal">
          <DealIcon width="20" height="20" className="shrink-0 text-white/80" />
          <div className="min-w-0">
            <p className={`font-display font-semibold ${v.deal.owes ? 'text-[24px]' : 'text-[17px]'}`}>{v.deal.line}</p>
            {v.deal.detail && <p className="text-[12px] text-white/60">{v.deal.detail}</p>}
          </div>
        </div>
      )}
      {v.note && (
        <div className={`mt-4 flex items-center gap-3 rounded-2xl px-4 py-3 ring-1 ${L.box}`} data-testid="door-note">
          <RefreshIcon width="22" height="22" className="shrink-0 text-amber-300" />
          <div className="min-w-0"><p className="font-display text-[16px] font-semibold leading-tight">{v.note.title}</p><p className="text-[12.5px] text-white/60">{v.note.sub}</p></div>
        </div>
      )}
      {v.other && (
        <>
          <div className={`mt-4 flex items-center gap-3 rounded-2xl p-3 ring-1 ${L.box}`} data-testid="door-other-event">
            {v.other.flyer && <span className="block h-14 w-12 shrink-0 overflow-hidden rounded-lg bg-black/30"><FlyerImage src={flyerSrc(v.other.flyer, { w: 160 })} alt="" className="h-full w-full object-cover" /></span>}
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-wide text-white/50">Ticket is for</p>
              <p className="font-display text-[19px] font-semibold leading-tight">{v.other.title}</p>
              {v.other.when && <p className="text-[14px] text-white/80">{v.other.when}</p>}
            </div>
          </div>
          {head?.title && <p className="mt-3 flex items-center gap-2 text-[12.5px] text-white/60"><ScanIcon width="15" height="15" className="shrink-0" /><span className="min-w-0 truncate">Scanning for <b className="text-white">{head.title}</b>{head.when ? ` · ${head.when}` : ''}</span></p>}
        </>
      )}
      {v.hint && (
        <button type="button" onClick={onGuestList} className={`mt-4 flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left ring-1 ${L.box}`} data-testid="door-hint">
          <SearchIcon width="22" height="22" className="shrink-0 text-red-200" />
          <span className="min-w-0 flex-1"><span className="block font-display text-[17px] font-semibold leading-tight">{v.hint.title}</span><span className="text-[12.5px] text-white/60">{v.hint.sub}</span></span>
          <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/40" />
        </button>
      )}
      {children}
      {v.legacySeats && (
        <ul className="mt-3 space-y-1.5">{v.legacySeats.map(s => (
          <li key={s.seat_id}><button type="button" onClick={() => onAdmit?.(s.seat_id)} className="flex w-full items-center justify-between rounded-xl bg-black/25 px-3 py-2.5 text-left text-[14px]"><span>{s.holder_short} · {s.seat_label}</span><CheckIcon width="16" height="16" /></button></li>
        ))}</ul>
      )}
      <div className="mt-auto space-y-2 pt-5">
        {group && (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-black/25 px-3 py-2" data-testid="door-group-stepper">
            <span className="text-[15px] font-semibold">Admitting</span>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setCount(c => Math.max(1, c - 1))} disabled={!!busy || count <= 1} aria-label="Fewer people" className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-[26px] font-bold disabled:opacity-40" data-testid="door-group-minus">−</button>
              <span className="min-w-[2.5ch] text-center font-display text-[30px] font-bold tabular-nums" data-testid="door-group-count" aria-live="polite">{count}</span>
              <button type="button" onClick={() => setCount(c => Math.min(group.left, c + 1))} disabled={!!busy || count >= group.left} aria-label="More people" className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-[26px] font-bold disabled:opacity-40" data-testid="door-group-plus">+</button>
            </div>
          </div>
        )}
        {has('admit') && has('refuse') && !v.legacySeats && (
          <div className="flex gap-2.5">
            <button type="button" onClick={() => onAdmit?.(undefined, group ? count : undefined)} disabled={!!busy} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-400 text-[17px] font-bold text-emerald-950 disabled:opacity-60" data-testid="door-admit"><CheckIcon width="20" height="20" />{group ? `Admit ${count}` : 'Admit'}</button>
            <button type="button" onClick={onRefuse} disabled={!!busy} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-red-500/25 text-[17px] font-bold text-red-100 ring-1 ring-red-300/40 disabled:opacity-60" data-testid="door-refuse"><CloseIcon width="20" height="20" />Refuse</button>
          </div>
        )}
        {has('collect') && <button type="button" onClick={onCollect} disabled={!!busy} className="flex h-14 w-full items-center justify-center gap-2 gold relative rounded-2xl text-[17px] font-bold text-brand-fg disabled:opacity-60" data-testid="door-collect"><CoinIcon width="22" height="22" />Collected in person</button>}
        {has('recheck') && <button type="button" onClick={onRecheck} disabled={!!busy} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/10 text-[16px] font-semibold disabled:opacity-60" data-testid="door-recheck"><RefreshIcon width="19" height="19" />Re-check</button>}
        {(has('next') || !v.actions.length) && !v.guestList && <button type="button" onClick={onNext} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/10 text-[16px] font-semibold" data-testid="door-next"><ScanIcon width="19" height="19" />Next</button>}
        {v.hint && <button type="button" onClick={onGuestList} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/[0.07] text-[16px] font-semibold" data-testid="door-guest-list"><UsersIcon width="19" height="19" />Guest list</button>}
      </div>
    </div>
  )
}
