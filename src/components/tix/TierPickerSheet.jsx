import { beginCheckout as adBeginCheckout } from '../../lib/adAttr'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import FloatSheet from '../FloatSheet'
import { Stepper, GoldButton, GhostButton, evWhen } from './TixUi'
import { BackIcon, CloseIcon, TicketIcon, CardIcon, HandIcon, ClockIcon, CheckIcon, UsersIcon, UserIcon, CalendarCheckIcon, ChevronRightIcon } from '../Icons'
import { supabase } from '../../lib/supabase'
import { saveOnReserve } from '../../lib/reserveCalendar'
import { useSaved } from '../../lib/savedStore'
import PartyRequest from './PartyRequest'
import SoldOutChip from '../SoldOutChip'
import { book, guestBook, cancelSeats, getQuote, getMine, ticketErrorText, cachedQuote, prefetchQuote, rememberQuote } from '../../lib/ticketApi'
import { myTicketsStore } from '../../lib/myTicketsStore'
import { heldCounts, pickerMax, initialPickerQty, perPersonCap, rawTierMap, moreTicketsState } from '../../lib/pickerQty'
import { cartLine, cartTotal, usd, payAtDoorQuote } from '../../lib/ticketEngine'
import { accountBookingName, accountPrefill } from '../../lib/rsvp'
import { requireContact } from '../../lib/phoneAuth'
import { tierSoldOut, tierStepperMax, eventSoldOut } from '../../lib/tierStock'
import { useAuth } from '../../lib/auth'
import { showToast } from '../../lib/toast'
import LiveQr from './LiveQr'
import QrCode from '../QrCode'
import BirthdayPackage from './BirthdayPackage'
import { useMarketingOptIn } from '../../lib/useMarketingOptIn'
import MarketingOptIn from '../MarketingOptIn'
import { tierDisplayName, tierZeroIsFree, rsvpTierIsFreeEntry, freeTierLabel } from '../../lib/tiers'
import { packageOf, PACKAGE_TYPES, bookingsClosed, packageCutoff, dayLabel } from '../../lib/partyPackage'
import { GiftIcon } from '../Icons'
import GuestEmailStep from './GuestEmailStep'

// Guest checkout + member price (user, 2026-12-19): signed-out guests can pay for tickets with a name and an email; signed-in accounts
// get events.signup_discount_cents off each ticket on Pay now. The picks survive the email-code sign-in (sessionStorage, this tab only).
const PICK_KEY = (id) => 'he_guest_pick_' + id
function readPick(id) {
  try { const v = JSON.parse(sessionStorage.getItem(PICK_KEY(id)) || 'null'); return v && Date.now() - Number(v.at || 0) < 30 * 60e3 ? v : null } catch { return null }
}
function savePick(id, v) { try { sessionStorage.setItem(PICK_KEY(id), JSON.stringify({ ...v, at: Date.now() })) } catch { /* private mode */ } }
function clearPick(id) { try { sessionStorage.removeItem(PICK_KEY(id)) } catch { /* private mode */ } }

// "Already have n" for a tier: the booked mint (same as the card's booked pill and the old reserve sheet's ✓ chip), check + count.
function HeldBadge({ n, className = '' }) {
  if (!n) return null
  return (
    <span className={`booked-chip inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[13px] font-semibold tabular-nums ${className}`}
      aria-label={n === 1 ? 'You already have 1' : `You already have ${n}`} data-testid="picker-held"><CheckIcon width="13" height="13" />{n}</span>
  )
}

// The picker's own header (the sheet's built-in close button is hidden for these views): optional back, title, a one-line subtitle, close.
function SheetHead({ title, sub, onBack = null, onClose, className = '' }) {
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      {onBack && <button type="button" onClick={onBack} aria-label="Back to tickets" data-testid="picker-back" className="chrome flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/85"><BackIcon width="20" height="20" /></button>}
      <span className="min-w-0 flex-1"><span className="block font-display text-[19px] font-semibold uppercase leading-tight tracking-wide text-white" data-testid="picker-title">{title}</span>{sub && <span className="block text-[13px] leading-snug text-white/55">{[].concat(sub).map((s, i, a) => <span key={i} className="mr-1 inline-block">{s}{i < a.length - 1 ? ' ·' : ''}</span>)}</span>}</span>
      <button type="button" onClick={onClose} aria-label="Close" className="chrome flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/85"><CloseIcon width="20" height="20" /></button>
    </div>
  )
}

// "Includes: Custom Flyer, Booth, 6 Passes" -> "Custom Flyer · Booth · 6 Passes" (only what the host typed).
const includesLine = (notes) => String(notes || '').replace(/^\s*includes?\s*:?\s*/i, '').split(/[,;·•\n]/).map((s) => s.trim()).filter(Boolean).join(' · ')

// After a successful Reserve: the confirmation, in the reserve sheet's earlier confirmed look (gold check, event name in display type, chips).
// OK, a tap outside or waiting a few seconds closes the sheet and leaves the guest on the event they came from.
export const CONFIRM_AUTO_CLOSE_MS = 5000
export const CONFIRM_QR_AUTO_CLOSE_MS = 12000   // with the ticket QR on the confirmation, a little longer so the guest can show it at the door
// The ticket QR, as on the earlier reserve sheet's confirmation: the engine's live ticket QR for the booked seat (the same one My Tickets
// shows), else the plain ticket link the booking returned.
function ConfirmationQr({ seat, path, compact = false }) {
  if (seat?.seat_id && seat?.view_id) return <div data-testid="reserved-qr"><LiveQr seat={seat} compact size={compact ? 'h-[160px] w-[160px]' : 'h-[192px] w-[192px]'} /></div>
  if (!path) return null
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const url = /^https?:/.test(path) ? path : `${origin}${path}`
  return <div className="rounded-2xl bg-white p-2.5" data-testid="reserved-qr"><QrCode text={url} label="Ticket QR code" className="h-[150px] w-[150px] !rounded-none" /></div>
}

function ReservedConfirmation({ ev, guests, doorNote, seat, path, onOk, auto = true, onTickets = null, onMore = null, moreNote = '', onCancel = null, cancelNote = '' }) {
  const ok = useRef(onOk)
  ok.current = onOk
  const hasQr = !!((seat?.seat_id && seat?.view_id) || path)
  const extras = !!(onMore || onCancel || moreNote)   // the held view's extra actions: a smaller QR so all of it fits a phone without scrolling
  useEffect(() => {
    if (!auto) return undefined
    const t = setTimeout(() => ok.current?.(), hasQr ? CONFIRM_QR_AUTO_CLOSE_MS : CONFIRM_AUTO_CLOSE_MS)
    return () => clearTimeout(t)
  }, [hasQr, auto])
  const chip = 'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold'
  const inCal = useSaved().ids.has(ev?.id)
  return (
    <div className="flex flex-col items-center pb-1 pt-2 text-center" role="status" data-testid="reserved-confirmation">
      <span className={`flex items-center justify-center rounded-full bg-primary text-[#17120a] ${hasQr ? 'mb-2 h-9 w-9' : 'mb-3 h-12 w-12'}`} aria-hidden="true"><CheckIcon width={hasQr ? 20 : 26} height={hasQr ? 20 : 26} /></span>
      {hasQr && <div className={extras ? 'mb-3 mt-0.5' : 'mb-5 mt-1'}><ConfirmationQr seat={seat} path={path} compact={extras} /></div>}
      <h2 className={`font-display font-bold uppercase tracking-wide text-white ${hasQr ? 'text-[22px]' : 'text-[24px]'}`} data-testid="reserved-title">Reserved</h2>
      <p className="mt-1 max-w-full break-words font-display text-[17px] font-semibold uppercase leading-tight text-primary" data-testid="reserved-event">{ev.title}</p>
      {/* the night: "Thu, Jan 7 · 9PM" (the app's evWhen: the event's own calendar day and start time, no time-zone shift) */}
      {evWhen(ev) && <p className="mt-1 text-[14px] font-semibold text-white/70" data-testid="reserved-when">{evWhen(ev)}</p>}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        <span className={`${chip} border-white/15 bg-white/5 text-white/90`} aria-label={guests === 1 ? '1 guest' : `${guests} guests`} data-testid="reserved-guests"><UserIcon width="16" height="16" />{guests === 1 ? '1 guest' : `${guests} guests`}</span>
        {/* Reserving put it in My Calendar on its own (no button, user 2026-12-11): this chip just says so. */}
        {inCal && <span className={`${chip} border-[#7be0b4]/40 bg-[#7be0b4]/10 text-[#7be0b4]`} aria-label="Saved to My Calendar" data-testid="reserved-calendar"><CalendarCheckIcon width="16" height="16" /><CheckIcon width="14" height="14" /></span>}
        {doorNote && <span className={`${chip} border-primary/40 bg-primary/15 text-primary`} data-testid="reserved-door"><ClockIcon width="15" height="15" />{doorNote}</span>}
      </div>
      <div className={`flex w-full gap-2.5 ${hasQr ? 'mt-4' : 'mt-5'}`}>
        {onTickets && <GhostButton icon={TicketIcon} onClick={onTickets} aria-label="My Tickets" data-testid="reserved-tickets" className="!w-16 shrink-0 !gap-0" />}
        <GoldButton onClick={onOk} data-testid="reserved-ok" className="!text-[16px]">OK</GoldButton>
      </div>
      {onMore && <GhostButton icon={TicketIcon} onClick={onMore} data-testid="reserved-more" className="mt-2 !h-12 !text-[16px]">Get more tickets</GhostButton>}
      {!onMore && moreNote && <p className="mt-3 text-[13px] text-white/50" data-testid="reserved-more-note">{moreNote}</p>}
      {onCancel && <button type="button" onClick={onCancel} data-testid="reserved-cancel" className="mt-1 flex h-10 items-center justify-center gap-1.5 px-3 text-[14px] font-semibold text-red-300/90"><CloseIcon width="16" height="16" />{cancelNote || 'Cancel my ticket'}</button>}
    </div>
  )
}

// The guest's picker (tix-02): pick tiers and quantities, then Pay now or Reserve. The per-tier discount applies to both (user,
// 2026-12-09), so each tier shows ONE price, with the printed price crossed out beside it. Reserve = pay later, any time before or at the
// door (no pay-by date). Only real tier data: a tier the server quotes without a price isn't sold here. Prices come from `quote`;
// the server recomputes every amount on `book`.
export default function TierPickerSheet({ ev, onClose, initialPackage = '' }) {
  const nav = useNavigate()
  const { user } = useAuth()
  const opt = useMarketingOptIn(user, 'rsvp')   // unchecked by default; separate from the booking
  const [q, setQ] = useState(() => cachedQuote(ev.id))   // the prefetched / last quote at once; refreshed below
  const [error, setError] = useState('')
  const [qty, setQty] = useState(() => (user ? null : readPick(ev.id)?.qty) || {})
  const [busy, setBusy] = useState('')
  const [sel, setSel] = useState(() => (user ? null : readPick(ev.id)?.sel ?? null))   // step 2: the tier (its key) the guest tapped in the list; its confirm screen replaces the list inside the same sheet
  const [pkgOpen, setPkgOpen] = useState(null)   // the Birthday Package form (a package tier's id) replaces the picker inside the same sheet
  const [party, setParty] = useState(false)   // the party request (5+ guests) replaces the picker inside the same sheet
  // What the account already holds, from the event screen's /api/rsvp/mine (myTicketsStore) at once; refreshed below.
  const storeMine = () => { const s = myTicketsStore.get(); return user && s.ready && s.uid === user.id && s.mine ? s.mine : null }
  const heldSeatsOf = (m) => (Array.isArray(m?.seats) ? m.seats : []).filter(x => x?.kind !== 'link' && x?.event?.id === ev.id && x.list_state !== 'sent_out' && x.actions?.show_qr && x.seat_id && x.view_id)
  const [held, setHeld] = useState(() => { const m = storeMine(); return m ? heldCounts(m, ev.id) : null })   // { total, byTier }: tickets the account already holds for this event; null while loading
  const [heldSeats, setHeldSeats] = useState(() => heldSeatsOf(storeMine()))   // those tickets (engine seats), so a guest who is already at the limit can still get to their QR
  const [browsing, setBrowsing] = useState(false)   // a holder tapped "Get more tickets": the picker (with the held badges) replaces their ticket view
  const [cancelling, setCancelling] = useState(false)   // the "Cancel my ticket" confirm step inside the same sheet
  const [cancelBusy, setCancelBusy] = useState(false)
  const [confirmed, setConfirmed] = useState(null)   // { guests, doorNote } after a successful Reserve: the confirmation replaces the picker in the same sheet
  useEffect(() => {
    let live = true
    // fresh quote: reuse one fetched in the last few seconds (the pill's prefetch), else ask now
    prefetchQuote(ev.id, { maxAge: 5000 }).then(r => { if (live) setQ(r) }, e => { if (live && !cachedQuote(ev.id)) setError(ticketErrorText(e)) })
    if (user) getMine().then(m => {
      if (!live) return
      myTicketsStore.setMine(user.id, m)
      setHeld(heldCounts(m, ev.id))
      setHeldSeats(heldSeatsOf(m))
    }, () => { if (live) setHeld(h => h || { total: 0, byTier: {} }) })
    else setHeld({ total: 0, byTier: {} })
    return () => { live = false }
  }, [ev.id, user])
  // cap per person: free 2, paid 10, reserve-only 2, or the creator's own "Per person" on the tier (read from the event's tiers)
  const raw = useMemo(() => rawTierMap(ev.ticket_pricing_tiers), [ev.ticket_pricing_tiers])
  const flags = { sellTickets: q?.sell_tickets === true, reservePayLater: q?.reserve_pay_later === true }
  const isPkg = (t) => !!packageOf(raw.get(t.id))
  const tiers = useMemo(() => (q?.tiers || []).filter(t => !isPkg(t)).map(t => ({ key: t.id, id: t.id, name: tierDisplayName(t.name), notes: t.notes, price: t.price_cents / 100, discount: (t.discount_cents || 0) / 100,
    cap: perPersonCap({ tier: raw.get(t.id), dueCents: t.due_cents ?? (t.price_cents - (t.discount_cents || 0)), sellTickets: q?.sell_tickets === true, reservePayLater: q?.reserve_pay_later === true }),
    // stock: sold_out only. The picker always honours a whole order while the tier is not sold out (the booking goes through, then it flips to sold out), so a
    // remaining count (owner / admin only) never caps the stepper either.
    stock: { sold_out: t.sold_out === true } })), [q, raw])
  // package tiers (Birthday Package) are not steppers: each is a card that opens its own form. Shown only when the server says a package could be paid for.
  const pkgCards = useMemo(() => (q?.party_packages === true && q?.sell_tickets === true && q?.payments ? (q?.tiers || []).filter(isPkg).map(t => ({ id: t.id, name: t.name, notes: t.notes, price: t.price_cents / 100, package: packageOf(raw.get(t.id)), soldOut: t.sold_out === true })) : []), [q, raw]) // eslint-disable-line react-hooks/exhaustive-deps
  const plain = q && !(q.tiers || []).length   // no tiers at all: one plain reservation with a guest count
  const cart = cartTotal(tiers, qty)
  const count = plain ? (qty.plain || 0) : cart.count
  const allFree = tiers.length > 0 && cart.lines.every(l => l.net === 0)
  const canPay = !!q?.sell_tickets && !!q?.payments && cart.net > 0
  const canReserve = !!q && (plain || q.reserve_pay_later || allFree)
  const door = payAtDoorQuote(q) && !canPay   // reserve-only: card checkout is off, guests pay at the door
  const heldTotal = held?.total || 0
  const max = pickerMax({ spotsLeft: q?.max_order ?? null, heldTotal })   // more this account can add (10 per account, minus held; spots left)
  const plainCap = perPersonCap({ dueCents: 0, ...flags })
  const capLeft = (t) => Math.max(0, t.cap - (held?.byTier?.[t.key] || 0))   // more of this tier within its per-person cap, minus what they hold
  const plainLeft = Math.max(0, plainCap - heldTotal)
  // Starting quantity, set once the quote and the held count are both in: no tiers / one tier -> 1, 2+ tiers -> all 0.
  const [started, setStarted] = useState(false)
  useEffect(() => {
    if (started || !q || !held) return
    const only = tiers.length === 1 && !tierSoldOut(tiers[0].stock) ? Math.min(max, capLeft(tiers[0])) : 0
    setQty(initialPickerQty(plain ? ['plain'] : tiers.map(t => t.key), plain ? Math.min(max, plainLeft) : only))
    setStarted(true)
  }, [started, q, held, plain, tiers, max, plainLeft]) // eslint-disable-line react-hooks/exhaustive-deps
  // At the per-person limit already (e.g. 2 door reservations): the picker has nothing to add, so show the reservation they hold (its QR) instead of a greyed-out Reserve.
  const canAddMore = plain ? Math.min(max, plainLeft) > 0 : tiers.some(t => !tierSoldOut(t.stock) && Math.min(max, capLeft(t)) > 0)
  const showHeld = started && !!held && heldSeats.length > 0 && !canAddMore && !browsing
  const soldOutAll = !!q && started && !showHeld && eventSoldOut(q)   // the whole event is sold out: say so (no count), no dead Pay / Reserve buttons
  const nothingOffered = !!q && started && !canPay && !canReserve && !showHeld && !pkgCards.length   // card checkout and reserve are both off for this event: say so, not an empty sheet
  // "Get more tickets" on the held view: only when some tier (or a birthday package, 1 per person) still has room and sales are open; else say why.
  const salesOpen = !!q && (plain || q.reserve_pay_later === true || (q.sell_tickets === true && !!q.payments) || tiers.some(x => x.price - x.discount <= 0))
  const more = moreTicketsState({ plain, tiers, pkgs: pkgCards.map(c => ({ id: c.id, soldOut: c.soldOut, closed: bookingsClosed(ev.event_date) })), held, max, plainLeft, salesOpen, tierIsSoldOut: x => tierSoldOut(x.stock) })
  const moreNote = !q ? '' : more.reason === 'limit' ? 'You’ve reached the limit for this event.' : more.reason === 'soldout' ? 'Sold out. No more tickets to get.' : more.reason === 'closed' ? 'Ticket sales are closed.' : ''
  const cancelable = heldSeats.filter(x => x.actions?.cancel)
  const cancelNote = cancelable.length > 1 ? 'Cancel my tickets' : 'Cancel my ticket'
  const doCancel = async (close) => {
    setCancelBusy(true)
    try {
      await cancelSeats(cancelable.slice(0, 10).map(x => x.seat_id))
      if (user) myTicketsStore.attach(user.id, { force: true })   // the Booked pill and My Tickets drop them
      showToast({ text: cancelable.length > 1 ? 'Tickets cancelled' : 'Ticket cancelled', ms: 2500 })
      close()
    } catch (e) { showToast({ text: ticketErrorText(e) }); setCancelBusy(false) }
  }
  const heldOwes = heldSeats.reduce((n, x) => n + (x.pay_at_door === true ? Math.max(0, Number(x.owes_cents) || 0) : 0), 0)
  const pkgOpenCard = pkgOpen ? pkgCards.find(c => c.id === pkgOpen) || null : null
  // a package link (/e/<id>/birthday) opens straight on that package's form, once
  const autoOpened = useRef(false)
  useEffect(() => {
    if (autoOpened.current || !initialPackage || !pkgCards.length) return
    autoOpened.current = true
    const hit = pkgCards.find(c => c.package.slug === initialPackage)
    if (hit) setPkgOpen(hit.id)
  }, [initialPackage, pkgCards])
  const setOne = (k, n) => setQty(x => ({ ...x, [k]: n }))
  // The same cap the stepper always used: the tier's per-person cap, the account limit, the spots left; 0 when sold out.
  const tierMax = (t, n) => tierSoldOut(t.stock) ? 0 : tierStepperMax({ base: Math.max(n, Math.min(n + max - count, capLeft(t))), tier: t.stock })
  const pickable = (t) => tierStepperMax({ base: Math.min(max, capLeft(t)), tier: t.stock }) > 0
  const zeroQty = () => Object.fromEntries(tiers.map(x => [x.key, 0]))
  // Step 1 -> 2: one tier at a time (starts at 1). One lone tier with no package goes straight to its confirm screen (nothing to pick).
  const pickTier = (t) => { if (!pickable(t)) return; setError(''); setQty({ ...zeroQty(), [t.key]: 1 }); setSel(t.key) }
  const backToList = () => { setError(''); setQty(zeroQty()); setSel(null) }
  const soloTier = tiers.length === 1 && !pkgCards.length && !tierSoldOut(tiers[0].stock) ? tiers[0] : null
  const selFound = sel ? tiers.find(x => x.key === sel) || null : null
  const selTier = selFound ? (tierSoldOut(selFound.stock) ? null : selFound) : soloTier
  const confirmView = started && !nothingOffered && !soldOutAll && (plain || !!selTier)
  // ── guest checkout / member price ──
  const memberOff = Math.max(0, Number(q?.signup_discount_cents) || 0)   // cents off each paid ticket, Pay now, signed-in accounts only
  const paidUnits = cart.lines.reduce((n, l) => n + (l.unit.net > 0 ? l.qty : 0), 0)
  const memberSave = cart.lines.reduce((n, l) => n + (l.unit.net > 0 ? Math.min(l.unit.net, memberOff) * l.qty : 0), 0)
  const memberNet = Math.max(0, cart.net - memberSave)
  const guest = !user
  const [guestOpen, setGuestOpen] = useState(false)       // signed out: the name + email form for paying as a guest
  const [signInStep, setSignInStep] = useState(false)     // signed out: the email-code sign-in step inside this sheet
  const [gName, setGName] = useState('')
  const [gEmail, setGEmail] = useState('')
  useEffect(() => { if (user) clearPick(ev.id) }, [user, ev.id])
  const keepPicks = () => savePick(ev.id, { sel, qty })
  const guestPay = async () => {
    const name = gName.trim(), email = gEmail.trim()
    if (!name) { setError('Enter your name.'); return }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { setError('Enter a valid email.'); return }
    setBusy('guest'); setError('')
    try {
      const items = cart.lines.map(l => ({ tier_id: l.key, qty: l.qty }))
      const attr = adBeginCheckout({ eventId: ev.id, title: ev.title, value: cart.net, count, kind: 'ticket' })
      const out = await guestBook({ eventId: ev.id, items, name, email, attr })
      if (out.checkout_url) {
        await Promise.race([opt.record(email, 'checkout'), new Promise((r) => setTimeout(r, 1500))])
        window.location.assign(out.checkout_url)
        return
      }
      nav(out.ticket_path || '/')
    } catch (e) {
      if (e?.code === 'tier_sold_out') { showToast({ text: 'That ticket just sold out. Pick another.', ms: 3500 }); getQuote(ev.id).then(r => { rememberQuote(ev.id, r); setQ(r) }, () => {}) }
      else setError(ticketErrorText(e))
    }
    setBusy('')
  }
  const go = async (mode) => {
    if (!user) {   // signed out: Pay now asks guest details (or sign in); Reserve still needs an account
      if (mode === 'pay' && canPay) { setGuestOpen(true); setError('') } else setSignInStep(true)
      return
    }
    if (!requireContact(user)) return   // phone-only account with no email yet: the details sheet opens
    setBusy(mode); setError('')
    const who = accountPrefill(user)
    try {
      const items = plain ? [{ tier_id: null, qty: qty.plain || 1 }] : cart.lines.map(l => ({ tier_id: l.key, qty: l.qty }))
      // Meta Pixel: InitiateCheckout (a card payment carries its value; a free reservation does not). attr is undefined when the Pixel is off.
      const attr = adBeginCheckout({ eventId: ev.id, title: ev.title, value: mode === 'pay' ? cart.net : 0, count, kind: mode === 'pay' ? 'ticket' : 'reserve' })
      const out = await book({ eventId: ev.id, mode, items, name: accountBookingName(user) || undefined, email: who.email || undefined, attr })
      if (out.checkout_url) {
        await Promise.race([opt.record(who.email, 'checkout'), new Promise((r) => setTimeout(r, 1500))])   // saved before we leave for Stripe (never longer than 1.5 s)
        window.location.assign(out.checkout_url)
        return
      }
      opt.record(who.email, 'rsvp')   // a reservation: only if the box is ticked; never blocks the confirmation
      if (mode === 'reserve') {
        // Reserve: the confirmation shows in this sheet, over the event (like the earlier reserve sheet); closing it leaves the guest on the event.
        // The reservation stays in My Tickets.
        saveOnReserve(supabase, ev.id)   // into My Calendar by default (user, 2026-12-11); never blocks the confirmation
        if (user) myTicketsStore.attach(user.id, { force: true })   // the Booked pill and the next open of this sheet see the new seats
        setConfirmed({ guests: count, doorNote: door && cart.net > 0 ? `${usd(cart.net)} at the door` : '', seat: out.seats?.[0] || null, path: out.ticket_path || '' })
        setBusy('')
        return
      }
      showToast({ text: 'You’re in', ms: 3500 })
      onClose()
      nav(out.ticket_path || '/tickets')
    } catch (e) {
      if (e?.code === 'tier_sold_out') { showToast({ text: 'That ticket just sold out. Pick another.', ms: 3500 }); getQuote(ev.id).then(r => { rememberQuote(ev.id, r); setQ(r) }, () => {}) }
      else setError(ticketErrorText(e))
    }
    setBusy('')
  }
  // which view is on screen (the sheet's built-in close button and height depend on it): held ticket / confirmation / package form / party request / picker
  const heldView = showHeld && !confirmed && !party
  const pkgView = !heldView && !confirmed && !!pkgOpenCard
  const pickerView = !heldView && !confirmed && !pkgOpenCard && !party
  return (
    <FloatSheet label={confirmed || showHeld ? (cancelling ? 'Cancel ticket' : 'Reserved') : pkgOpenCard ? (PACKAGE_TYPES[pkgOpenCard.package.type]?.label || 'Package') : party ? 'Party request' : 'Tickets'} onClose={onClose} testid={confirmed ? 'reserve-confirmed' : showHeld ? 'reserve-held' : 'tier-picker'} hideClose={pickerView || pkgView} tall={pkgView} scroll={!pkgView}>
      {(close) => (showHeld && !confirmed && !party && cancelling ? (
        <div className="pb-1" data-testid="reserve-cancel-confirm">
          <p className="font-display text-[19px] font-semibold">{cancelable.length > 1 ? `Cancel ${cancelable.length} tickets?` : 'Cancel your ticket?'}</p>
          <p className="mt-1 text-[14px] text-white/60">{ev.title}{evWhen(ev) ? ` · ${evWhen(ev)}` : ''}. Your spot goes back on sale. You can get a ticket again if there’s room.</p>
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => setCancelling(false)} disabled={cancelBusy} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-white/[0.08] text-[16px] font-semibold ring-1 ring-white/10">Keep it</button>
            <button type="button" onClick={() => doCancel(close)} disabled={cancelBusy} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-red-500/15 text-[16px] font-bold text-red-200 ring-1 ring-red-400/50 disabled:opacity-60" data-testid="reserve-cancel-yes"><CloseIcon width="19" height="19" />{cancelBusy ? '…' : 'Cancel it'}</button>
          </div>
        </div>
      ) : showHeld && !confirmed && !party ? <ReservedConfirmation ev={ev} guests={heldSeats.length} doorNote={heldOwes > 0 ? `${usd(heldOwes)} at the door` : ''} seat={heldSeats[0]} auto={false}
        onMore={more.can ? () => setBrowsing(true) : null} moreNote={moreNote} onCancel={cancelable.length ? () => setCancelling(true) : null} cancelNote={cancelNote}
        onTickets={() => { close(); setTimeout(() => nav('/tickets'), 0) }} onOk={close} /> : confirmed ? <ReservedConfirmation ev={ev} guests={confirmed.guests} doorNote={confirmed.doorNote} seat={confirmed.seat} path={confirmed.path} onOk={close} /> : pkgOpenCard ? <BirthdayPackage ev={ev} tier={pkgOpenCard} onBack={() => setPkgOpen(null)} onClose={close} /> : party ? <PartyRequest ev={ev} onBack={() => setParty(false)} onDone={onClose} /> : <div className="pb-1">
        {confirmView ? (
          <div data-testid="picker-confirm">
            <SheetHead onBack={sel && selTier ? backToList : null} onClose={close} title={plain ? ev.title : (selTier.name || selTier.notes || usd(selTier.price * 100))}
              sub={plain ? evWhen(ev) : [ev.title, evWhen(ev)].filter(Boolean)} className="mb-3.5" />
            {plain ? (
              <div className="box rounded-[18px] bg-white/[0.05] ring-1 ring-white/10">
                <div className="flex min-h-[64px] items-center justify-between gap-3 px-4 py-3">
                  <span className="flex items-center gap-2 text-[17px] font-semibold"><UsersIcon width="20" height="20" className="text-[#F2C744]" />Guests<HeldBadge n={heldTotal} /></span>
                  <span className="flex flex-col items-end">
                    <Stepper value={qty.plain || 0} onChange={n => setOne('plain', n)} max={Math.min(max, plainLeft)} label="guests" />
                    {(qty.plain || 0) >= Math.min(max, plainLeft) && plainLeft <= max && <span className="mt-0.5 pr-1 text-[11.5px] text-white/45" data-testid="picker-max">Max {plainCap}</span>}
                  </span>
                </div>
              </div>
            ) : (() => {
              const t = selTier
              const n = qty[t.key] || 0
              const limit = tierMax(t, n)
              return (
                <div className="rounded-[18px] bg-white/[0.05] ring-1 ring-white/10" data-testid="picker-tier" data-tier={t.key}>
                  {t.notes && t.name && <p className="px-4 pt-3 text-[13.5px] leading-snug text-white/55">{t.notes}</p>}
                  <div className="flex min-h-[64px] items-center justify-between gap-3 px-4 py-3">
                    <span className="flex items-center gap-2 text-[17px] font-semibold"><UsersIcon width="20" height="20" className="text-[#F2C744]" />Guests<HeldBadge n={held?.byTier?.[t.key] || 0} /></span>
                    <span className="flex flex-col items-end">
                      <Stepper value={n} onChange={v => setOne(t.key, Math.min(v, limit))} max={limit} label={t.name || 'tickets'} />
                      {n >= limit && capLeft(t) <= n + max - count && <span className="mt-0.5 pr-1 text-[11.5px] text-white/45" data-testid="picker-max">Max {t.cap}</span>}
                    </span>
                  </div>
                  <div className="flex min-h-[64px] items-center justify-between gap-3 border-t border-white/[0.08] px-4 py-3">
                    <span className="flex items-center gap-2 text-[17px] font-semibold"><TicketIcon width="20" height="20" className="text-[#F2C744]" />Total</span>
                    <span className="text-right leading-tight">
                      {user && memberSave > 0 && canPay && cart.net > 0 ? (
                        <>
                          <span className="block font-display text-[24px] font-bold" data-testid="picker-total">{usd(memberNet)}</span>
                          <span className="block text-[11.5px] text-white/45" data-testid="picker-member-off"><s>{usd(cart.net)}</s> · member price, {usd(memberOff)} off per ticket</span>
                        </>
                      ) : (
                        <>
                          <span className="block font-display text-[24px] font-bold" data-testid="picker-total">{cart.net <= 0 ? (cart.lines.some(l => l.net === 0 && Number(l.unit?.price) > 0) ? 'Free' : freeTierLabel(ev)) : usd(cart.net)}</span>
                          {cart.off > 0 && <span className="block text-[11.5px] text-white/45"><s>{usd(cart.full)}</s> · {usd(cart.off)} off</span>}
                        </>
                      )}
                    </span>
                  </div>
                </div>
              )
            })()}
            {guest && signInStep ? (
              <div data-testid="picker-signin">
                <p className="mt-3 text-center text-[14px] text-white/70">{memberOff > 0 && canPay ? `Sign up or sign in to save ${usd(memberOff)} per ticket on Pay now.` : 'Sign in to continue.'}</p>
                <GuestEmailStep passKey={'book:' + ev.id} next={typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/'} paid cta="Email me a code" />
                <button type="button" onClick={() => setSignInStep(false)} className="mx-auto mt-2 flex h-10 items-center rounded-full px-4 text-[13px] text-white/60" data-testid="picker-signin-back">Back</button>
                {error && <p className="mt-2 text-center text-sm text-red-300" role="alert">{error}</p>}
              </div>
            ) : guest && guestOpen && canPay ? (
              <div className="mt-3 space-y-2.5" data-testid="picker-guest">
                {memberSave > 0 && <p className="rounded-2xl border border-brand/35 bg-brand/[0.07] px-3.5 py-2.5 text-center text-[13.5px] font-semibold text-brand" data-testid="picker-member-hint">Sign up or sign in and save {usd(memberOff)} per ticket: pay {usd(memberNet)} instead of {usd(cart.net)}.</p>}
                <input value={gName} onChange={e => setGName(e.target.value.slice(0, 120))} placeholder="Your name" aria-label="Your name" autoComplete="name"
                  className="h-12 w-full rounded-2xl bg-white/[0.07] px-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-brand/60" data-testid="picker-guest-name" />
                <input value={gEmail} onChange={e => setGEmail(e.target.value.slice(0, 254))} placeholder="Email for your tickets" aria-label="Email for your tickets" autoComplete="email" inputMode="email" type="email"
                  className="h-12 w-full rounded-2xl bg-white/[0.07] px-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-brand/60" data-testid="picker-guest-email" />
                {error && <p className="text-center text-sm text-red-300" role="alert" data-testid="picker-error">{error}</p>}
                <MarketingOptIn opt={opt} tone="sheet" />
                <GoldButton icon={CardIcon} busy={busy === 'guest'} disabled={!count || !!busy} onClick={guestPay} data-testid="picker-guest-pay" className="!text-[16px]">Pay {usd(cart.net)} as guest</GoldButton>
                <GhostButton disabled={!!busy} onClick={() => { keepPicks(); setGuestOpen(false); setSignInStep(true); setError('') }} data-testid="picker-guest-signin" className="!text-[15px]">
                  {memberSave > 0 ? `Sign up / sign in & save ${usd(memberSave)}` : 'Sign up / sign in instead'}
                </GhostButton>
                <button type="button" onClick={() => { setGuestOpen(false); setError('') }} className="mx-auto flex h-10 items-center rounded-full px-4 text-[13px] text-white/60" data-testid="picker-guest-back">Back</button>
                <p className="text-center text-[11.5px] leading-snug text-white/40">No account needed. Your tickets are emailed to you.</p>
              </div>
            ) : (
            <>
            {guest && memberSave > 0 && canPay && <p className="mt-3 rounded-2xl border border-brand/35 bg-brand/[0.07] px-3.5 py-2.5 text-center text-[13.5px] font-semibold text-brand" data-testid="picker-member-hint">Sign up or sign in and save {usd(memberOff)} per ticket on Pay now.</p>}
            {error && <p className="mt-2 text-center text-sm text-red-300" role="alert" data-testid="picker-error">{error}</p>}
            <MarketingOptIn opt={opt} tone="sheet" className="mt-3" />
            <div className="mt-3 flex gap-2.5">
              {canPay && <GoldButton icon={CardIcon} busy={busy === 'pay'} disabled={!count || !!busy} onClick={() => go('pay')} data-testid="picker-pay" className="!text-[16px]">{user && memberSave > 0 ? `Pay now · ${usd(memberNet)}` : 'Pay now'}</GoldButton>}
              {canReserve && (door || !canPay
                ? <GoldButton icon={HandIcon} busy={busy === 'reserve'} disabled={!count || !!busy} onClick={() => go('reserve')} data-testid="picker-reserve" className="!text-[16px]">Reserve</GoldButton>
                : <GhostButton icon={HandIcon} disabled={!count || !!busy} onClick={() => go('reserve')} data-testid="picker-reserve" className="!text-[16px]">{busy === 'reserve' ? '…' : 'Reserve'}</GhostButton>)}
            </div>
            {door && canReserve && cart.net > 0 && <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[13px] font-semibold text-brand" data-testid="picker-door-note"><ClockIcon width="14" height="14" />{usd(cart.net)} at the door</p>}
            {door && canReserve && <p className="mt-3 text-center text-[11px] leading-snug text-white/35" data-testid="picker-fine">No obligation to buy.</p>}
            {!door && canReserve && !plain && cart.net > 0 && <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[12px] text-white/45"><ClockIcon width="13" height="13" />Reserve now · pay later, even at the door</p>}
            </>
            )}
          </div>
        ) : (
          <>
            <SheetHead onClose={close} title={ev.title} sub={evWhen(ev)} className="mb-3.5" />
            {browsing && heldSeats.length > 0 && <button type="button" onClick={() => setBrowsing(false)} data-testid="picker-back-held" className="-mt-1 mb-2 flex h-9 items-center gap-1 pr-2 text-[14px] font-semibold text-white/65"><BackIcon width="18" height="18" />Your ticket</button>}
            {(!q || !started) && !error && <div className="space-y-2.5" aria-busy="true"><div className="skeleton h-[76px]" /><div className="skeleton h-[76px]" /></div>}
            <div className="space-y-2.5" data-testid="picker-tiers">
              {started && !nothingOffered && tiers.map(t => {
                const soldOut = tierSoldOut(t.stock)
                const off = !pickable(t)
                const has = t.price !== null && Number.isFinite(t.price)
                const held1 = held?.byTier?.[t.key] || 0
                return (
                  <button key={t.key} type="button" disabled={off} onClick={() => pickTier(t)} aria-disabled={soldOut || undefined} data-testid="picker-tier" data-sold-out={soldOut || undefined}
                    className={`chrome flex min-h-[76px] w-full items-center gap-3 rounded-[18px] p-3 text-left transition active:scale-[0.98] ${off ? 'opacity-60' : ''}`}>
                    <span className="chrome chrome-on flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[14px]"><TicketIcon width="24" height="24" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5"><span className="text-[17.5px] font-semibold leading-tight text-white">{t.name || t.notes || usd(t.price * 100)}</span><HeldBadge n={held1} /></span>
                      {t.name && t.notes && <span className="mt-0.5 block text-[13px] leading-snug text-white/55 line-clamp-2 [text-wrap:balance]">{t.notes}</span>}
                      {soldOut && <SoldOutChip className="mt-1 inline-block" />}
                    </span>
                    {has && (
                      <span className="text-right leading-tight">
                        <span className="block font-display text-[21px] font-bold text-[#F2C744]">{t.price - t.discount <= 0 ? (tierZeroIsFree(t) || rsvpTierIsFreeEntry(t, ev) ? freeTierLabel(ev) : '') : usd((t.price - t.discount) * 100)}</span>
                        {t.discount > 0 && <span className="block text-[11.5px] text-white/45"><s>{usd(t.price * 100)}</s></span>}
                      </span>
                    )}
                    <ChevronRightIcon width="22" height="22" className="-ml-1 shrink-0 text-white/45" />
                  </button>
                )
              })}
              {started && pkgCards.map(c => {
                const closed = bookingsClosed(ev.event_date)
                const off = c.soldOut || closed
                const inc = includesLine(c.notes) || `Entry for ${c.package.seats}`
                return (
                  <button key={c.id} type="button" disabled={off} onClick={() => setPkgOpen(c.id)} data-testid="picker-package" data-slug={c.package.slug}
                    className={`chrome chrome-gold flex min-h-[76px] w-full items-center gap-3 rounded-[18px] p-3 text-left transition active:scale-[0.98] ${off ? 'opacity-60' : ''}`}>
                    <span className="gold flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[14px]"><GiftIcon width="24" height="24" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[17.5px] font-semibold leading-tight text-white">{c.name || PACKAGE_TYPES[c.package.type]?.label}</span>
                      {c.soldOut ? <SoldOutChip className="mt-1 inline-block" /> : closed ? <span className="mt-0.5 block text-[13px] leading-snug text-white/55" data-testid="picker-package-closed">Closed {dayLabel(packageCutoff(ev.event_date))}</span> : <span className="mt-0.5 block text-[13px] leading-snug text-white/55 line-clamp-2 [text-wrap:balance]">{inc}</span>}
                    </span>
                    <span className="font-display text-[21px] font-bold text-[#F2C744]">{usd(c.price * 100)}</span>
                    <ChevronRightIcon width="22" height="22" className="-ml-1 shrink-0 text-white/45" />
                  </button>
                )
              })}
            </div>
            {error && <p className="mt-2 text-center text-sm text-red-300" role="alert" data-testid="picker-error">{error}</p>}
            {nothingOffered && !error && <p className="mt-3 text-center text-[14px] text-white/55" data-testid="picker-closed">{ticketErrorText({ code: 'reserve_off' })}</p>}
            {soldOutAll && !nothingOffered && !error && <p className="mt-3 flex items-center justify-center gap-2 text-center text-[14px] font-semibold text-white/70" data-testid="picker-sold-out"><SoldOutChip />This event is sold out.</p>}
            {q && user && <button type="button" onClick={() => setParty(true)} aria-label="Party of 5 or more" data-testid="picker-party" className="chrome mx-auto mt-3.5 flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-semibold text-white/65"><UsersIcon width="18" height="18" />Party of 5+</button>}
          </>
        )}
      </div>)}
    </FloatSheet>
  )
}
