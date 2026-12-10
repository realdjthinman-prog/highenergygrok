import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import FloatSheet from '../FloatSheet'
import { Stepper, GoldButton, GhostButton, evWhen } from './TixUi'
import { TicketIcon, CardIcon, HandIcon, ClockIcon, CheckIcon, UsersIcon } from '../Icons'
import PartyRequest from './PartyRequest'
import SoldOutChip from '../SoldOutChip'
import { book, getQuote, getMine, ticketErrorText } from '../../lib/ticketApi'
import { heldCounts, pickerMax, initialPickerQty, perPersonCap, rawTierMap } from '../../lib/pickerQty'
import { cartLine, cartTotal, usd, payAtDoorQuote } from '../../lib/ticketEngine'
import { accountPrefill } from '../../lib/rsvp'
import { canManageEvent } from '../../lib/eventPerms'
import { tierSoldOut, tierStepperMax } from '../../lib/tierStock'
import { useAuth } from '../../lib/auth'
import { showToast } from '../../lib/toast'

// "Already have n" for a tier: the booked mint (same as the card's booked pill and the old reserve sheet's ✓ chip), check + count.
function HeldBadge({ n, className = '' }) {
  if (!n) return null
  return (
    <span className={`booked-chip inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[13px] font-semibold tabular-nums ${className}`}
      aria-label={n === 1 ? 'You already have 1' : `You already have ${n}`} data-testid="picker-held"><CheckIcon width="13" height="13" />{n}</span>
  )
}

// The guest's picker (tix-02): pick tiers and quantities, then Pay now or Reserve. The per-tier discount applies to both (user,
// 2026-12-09), so each tier shows ONE price, with the printed price crossed out beside it. Reserve = pay later, any time before or at the
// door (no pay-by date). Only real tier data: a tier the server quotes without a price isn't sold here. Prices come from `quote`;
// the server recomputes every amount on `book`.
export default function TierPickerSheet({ ev, onClose }) {
  const nav = useNavigate()
  const { user, isAdmin } = useAuth()
  const [q, setQ] = useState(null)
  const [error, setError] = useState('')
  const [qty, setQty] = useState({})
  const [busy, setBusy] = useState('')
  const [party, setParty] = useState(false)   // the party request (5+ guests) replaces the picker inside the same sheet
  const [held, setHeld] = useState(null)   // { total, byTier }: tickets the account already holds for this event; null while loading
  useEffect(() => {
    let live = true
    getQuote(ev.id).then(r => { if (live) setQ(r) }, e => { if (live) setError(ticketErrorText(e)) })
    if (user) getMine().then(m => { if (live) setHeld(heldCounts(m, ev.id)) }, () => { if (live) setHeld({ total: 0, byTier: {} }) })
    else setHeld({ total: 0, byTier: {} })
    return () => { live = false }
  }, [ev.id, user])
  // cap per person: free 2, paid 10, reserve-only 2, or the creator's own "Per person" on the tier (read from the event's tiers)
  const raw = useMemo(() => rawTierMap(ev.ticket_pricing_tiers), [ev.ticket_pricing_tiers])
  const flags = { sellTickets: q?.sell_tickets === true, reservePayLater: q?.reserve_pay_later === true }
  const tiers = useMemo(() => (q?.tiers || []).map(t => ({ key: t.id, id: t.id, name: t.name, notes: t.notes, price: t.price_cents / 100, discount: (t.discount_cents || 0) / 100,
    cap: perPersonCap({ tier: raw.get(t.id), dueCents: t.due_cents ?? (t.price_cents - (t.discount_cents || 0)), sellTickets: q?.sell_tickets === true, reservePayLater: q?.reserve_pay_later === true }),
    // stock: the quote's own tier first, else the event's saved tier (works when the server sends neither)
    stock: { sold_out: t.sold_out ?? raw.get(t.id)?.sold_out, remaining: t.remaining ?? raw.get(t.id)?.remaining, quantity_left: t.quantity_left ?? raw.get(t.id)?.quantity_left } })), [q, raw])
  // hosts / admins may have the stepper capped by a remaining count the server sends them; buyers never use or see counts
  const host = canManageEvent(ev, { userId: user?.id || null, isAdmin: isAdmin === true })
  const plain = q && !tiers.length   // no tiers: one plain reservation with a guest count
  const cart = cartTotal(tiers, qty)
  const count = plain ? (qty.plain || 0) : cart.count
  const allFree = tiers.length > 0 && cart.lines.every(l => l.net === 0)
  const canPay = !!q?.sell_tickets && !!q?.payments && cart.net > 0
  const canReserve = !!q && (plain || q.reserve_pay_later || allFree)
  const door = payAtDoorQuote(q) && !canPay   // reserve-only: card checkout is off, guests pay at the door
  const heldTotal = held?.total || 0
  const max = pickerMax({ spotsLeft: q?.spots_left ?? null, heldTotal })   // more this account can add (10 per account, minus held; spots left)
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
  const setOne = (k, n) => setQty(x => ({ ...x, [k]: n }))
  const go = async (mode) => {
    setBusy(mode); setError('')
    const who = accountPrefill(user)
    try {
      const items = plain ? [{ tier_id: null, qty: qty.plain || 1 }] : cart.lines.map(l => ({ tier_id: l.key, qty: l.qty }))
      const out = await book({ eventId: ev.id, mode, items, name: who.name || undefined, email: who.email || undefined })
      if (out.checkout_url) { window.location.assign(out.checkout_url); return }
      showToast({ text: mode === 'reserve' ? (door ? `Reserved · pay ${usd(cart.net)} at the door` : 'Reserved · pay any time before or at the door') : 'You’re in', ms: 3500 })
      onClose()
      nav(out.ticket_path || '/tickets')
    } catch (e) {
      if (e?.code === 'tier_sold_out') { showToast({ text: 'That ticket just sold out. Pick another.', ms: 3500 }); getQuote(ev.id).then(setQ, () => {}) }
      else setError(ticketErrorText(e))
    }
    setBusy('')
  }
  return (
    <FloatSheet label={party ? 'Party request' : 'Tickets'} onClose={onClose} testid="tier-picker">
      {party ? <PartyRequest ev={ev} onBack={() => setParty(false)} onDone={onClose} /> : <div className="pb-1">
        <div className="mb-3 flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg"><TicketIcon width="22" height="22" /></span>
          <span className="min-w-0 flex-1"><span className="block truncate font-display text-[18px] font-semibold uppercase leading-tight">{ev.title}</span><span className="block text-[12.5px] text-white/50">{evWhen(ev)}</span></span>
          {q && user && <button type="button" onClick={() => setParty(true)} aria-label="Party of 5 or more" data-testid="picker-party" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-brand"><UsersIcon width="22" height="22" /></button>}
        </div>
        {(!q || !started) && !error && <div className="space-y-2" aria-busy="true"><div className="skeleton h-16" /><div className="skeleton h-16" /></div>}
        {started && plain && (
          <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-3 ring-1 ring-white/10">
            <span className="flex flex-1 items-center gap-2 text-[17px] font-semibold">Guests<HeldBadge n={heldTotal} /></span>
            <span className="flex flex-col items-end">
              <Stepper value={qty.plain || 0} onChange={n => setOne('plain', n)} max={Math.min(max, plainLeft)} label="guests" />
              {(qty.plain || 0) >= Math.min(max, plainLeft) && plainLeft <= max && <span className="mt-0.5 pr-1 text-[11.5px] text-white/45" data-testid="picker-max">Max {plainCap}</span>}
            </span>
          </div>
        )}
        <div className="space-y-2">
          {started && tiers.map(t => {
            const n = qty[t.key] || 0
            const has = t.price !== null && Number.isFinite(t.price)
            const soldOut = tierSoldOut(t.stock)
            const limit = soldOut ? 0 : tierStepperMax({ base: Math.max(n, Math.min(n + max - count, capLeft(t))), tier: t.stock, host })   // the + stops at the tier's per-person cap, the account limit or the spots left (hosts: also a remaining count, if sent)
            return (
              <div key={t.key} aria-disabled={soldOut || undefined} className={`flex items-center gap-2 rounded-2xl px-4 py-3 ring-1 ${soldOut ? 'bg-white/[0.03] ring-white/10 opacity-60' : n ? 'bg-brand/[0.07] ring-brand/45' : 'bg-white/[0.05] ring-white/10'}`} data-testid="picker-tier" data-sold-out={soldOut || undefined}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5"><span className="truncate text-[17px] font-semibold leading-tight">{t.name || usd(t.price * 100)}</span><HeldBadge n={held?.byTier?.[t.key] || 0} />
                    </span>
                  {t.notes && <span className="block truncate text-[12.5px] text-white/45">{t.notes}</span>}
                  {soldOut && <SoldOutChip className="mt-1 inline-block" />}
                </span>
                {has && (
                  <span className="text-right leading-tight">
                    <span className="block font-display text-[19px] font-bold text-brand">{usd((t.price - t.discount) * 100)}</span>
                    {t.discount > 0 && <span className="block text-[11.5px] text-white/45"><s>{usd(t.price * 100)}</s> · {usd(t.discount * 100)} off</span>}
                  </span>
                )}
                <span className="flex flex-col items-end">
                  <Stepper value={soldOut ? 0 : n} onChange={v => setOne(t.key, Math.min(v, limit))} max={limit} label={t.name || 'tickets'} />
                  {n >= limit && capLeft(t) <= n + max - count && <span className="mt-0.5 pr-1 text-[11.5px] text-white/45" data-testid="picker-max">Max {t.cap}</span>}
                </span>
              </div>
            )
          })}
        </div>
        {cart.count > 0 && (
          <div className="mt-3 flex items-center justify-between px-1">
            <span className="flex items-center gap-2 text-[13px] text-white/55"><TicketIcon width="15" height="15" className="text-brand" />{cartLine(cart)}{cart.off > 0 && <s className="text-white/35">{usd(cart.full)}</s>}</span>
            <span className="font-display text-[24px] font-bold" data-testid="picker-total">{usd(cart.net)}</span>
          </div>
        )}
        {error && <p className="mt-2 text-center text-sm text-red-300" role="alert" data-testid="picker-error">{error}</p>}
        {q && (
          <div className="mt-3 flex gap-2.5">
            {canPay && <GoldButton icon={CardIcon} busy={busy === 'pay'} disabled={!count || !!busy} onClick={() => go('pay')} data-testid="picker-pay" className="!text-[16px]">Pay now</GoldButton>}
            {canReserve && (door
              ? <GoldButton icon={HandIcon} busy={busy === 'reserve'} disabled={!count || !!busy} onClick={() => go('reserve')} data-testid="picker-reserve" className="!text-[16px]">Reserve Only</GoldButton>
              : <GhostButton icon={HandIcon} disabled={!count || !!busy} onClick={() => go('reserve')} data-testid="picker-reserve" className="!text-[16px]">{busy === 'reserve' ? '…' : 'Reserve'}</GhostButton>)}
          </div>
        )}
        {door && canReserve && cart.net > 0 && <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[13px] font-semibold text-brand" data-testid="picker-door-note"><ClockIcon width="14" height="14" />Payment required at the door.</p>}
        {!door && canReserve && !plain && cart.net > 0 && <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[12px] text-white/45"><ClockIcon width="13" height="13" />Reserve now · pay later, even at the door</p>}
      </div>}
    </FloatSheet>
  )
}
