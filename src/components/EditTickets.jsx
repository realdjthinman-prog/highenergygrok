import { useEffect, useRef, useState } from 'react'
import { CardIcon, ClipboardIcon, CloseIcon, HandIcon, LinkIcon, MinusIcon, MoreIcon, PencilIcon, PercentIcon, PlusIcon, SparkleIcon, TagIcon, TicketIcon, UsersIcon, LayersIcon, WarnIcon } from './Icons'
import { CheckMark, Chip, ErrorText, ModeTabs, Row, Stepper, Switch, bad, fieldCls } from './EditUi'
import { Hint } from './EditSheets'
import { useAuth } from '../lib/auth'
import { getPayConfig, setSellTickets } from '../lib/rsvpApi'
import { tierLine } from '../lib/editRows'
import { newTierRow } from '../lib/myEvents'
import { fromPrice, tierDeal, toCents, usd, validateDiscount } from '../lib/ticketEngine'
import { SELL_NEEDS_TIER, cleanTiers, hasTier, isBlankNewTier, priceOf, tierDisplayName, tierZeroIsFree } from '../lib/tiers'
import { TICKET_LINK_CODE_MAX } from '../lib/ticketLinkCode'
import { tierOverride } from '../../api/_lib/ticketMath.js'

// Sell tickets (paid checkout by card, Stripe): ADMINS ONLY, saved at once on its own (not part of edit_event, which owners use).
// Hidden for everyone else; disabled when the Stripe keys are not set on the server. Same rules as before, now chosen as a "Sell here" mode.
// The Sell switch only CHOOSES now (local state, nothing is sent): the call goes out from commit(), which the form runs on Save after the
// tiers are saved, and only when at least one tier exists (the form blocks Save otherwise). onWant(v) lets the form follow the choice
// (booking on, outside link cleared); onChange(v) runs after the server accepted it.
export function useSellTickets(ev, onChange, onWant) {
  const { isAdmin } = useAuth()
  const [cfg, setCfg] = useState(null)
  const [saved, setSaved] = useState(ev.sell_tickets === true)   // what the server has
  const [on, setOn] = useState(ev.sell_tickets === true)         // what the person chose
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (isAdmin) getPayConfig().then(setCfg, () => setCfg({ payments: false })) }, [isAdmin])
  const flip = (next) => { setError(''); setOn(next === true); onWant?.(next === true) }
  // -> the value the server now has, or null when the call failed (error is set).
  const commit = async () => {
    if (on === saved) return saved
    setBusy(true); setError('')
    try { const out = await setSellTickets(ev.id, on); const v = out.sell_tickets === true; setSaved(v); setOn(v); onChange?.(v); setBusy(false); return v } catch (e) { setError(e.message || 'Could not save'); setBusy(false); return null }
  }
  return { isAdmin, cfg, on, saved, dirty: on !== saved, busy, error, flip, commit, ready: isAdmin && !!cfg }
}

// The printed tiers as compact cards (Prices only / Sell here): the printed label and price, no price = none shown. Tap = the tiers sheet.
function TierCards({ tiers, onOpen }) {
  const list = cleanTiers(tiers)
  return (
    <div className="space-y-2 px-3.5 pb-3.5 pt-1" data-testid="tier-cards">
      {list.map((t, i) => {
        const p = priceOf(t)
        return (
          <button key={t.id || i} type="button" onClick={onOpen} aria-label={`Edit ${tierLine(t)}`} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-3 text-left ring-1 ring-white/10">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-semibold text-white">{tierDisplayName(t.name) || (p !== null ? `$${p}` : '')}</span>
              {t.notes ? <span className="block truncate text-xs text-white/45">{t.notes}</span> : null}
            </span>
            {t.name && p !== null && !(p === 0 && !tierZeroIsFree(t)) ? <span className="shrink-0 rounded-full bg-brand/15 px-3 py-1 text-base font-bold text-brand ring-1 ring-brand/30">{p === 0 ? (tierZeroIsFree(t) ? 'Free' : '') : `$${Number.isInteger(p) ? p : p.toFixed(2)}`}</span> : null}
          </button>
        )
      })}
      <button type="button" onClick={onOpen} aria-label={list.length ? 'Edit ticket tiers' : 'Add a ticket tier'} data-testid="tier-add"
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl text-brand ring-1 ring-dashed ring-brand/45">
        {list.length ? <PencilIcon width="18" height="18" /> : <PlusIcon width="18" height="18" />}<TicketIcon width="21" height="21" />
      </button>
    </div>
  )
}

// "Sell or Reserve" (tix-01): the tiers read off the flyer, editable in place (label, fine print, price), each with an OPTIONAL discount
// that applies to Pay now and Reserve alike (user, 2026-12-09; saved as ticket_pricing_tiers[i].discount in dollars, API_CONTRACT §3.1/§8).
// Rows can be added or removed. Never a made-up price: a tier with no price shows "—" and can't be bought until one is typed.
function TierEditRow({ t, i, onSet, onRemove, error }) {
  const [showOff, setShowOff] = useState(() => toCents(t.discount) > 0)
  const own = tierOverride(t)
  const [showPer, setShowPer] = useState(() => own !== null || (t.quantity !== '' && t.quantity !== null && t.quantity !== undefined))   // the ⋯ sub-menu: Per person + Quantity
  const deal = tierDeal(t)
  const offErr = validateDiscount(t.price, t.discount)
  return (
    <div className="rounded-2xl bg-white/[0.06] py-2.5 pl-4 pr-2 ring-1 ring-white/10" data-testid="sell-tier">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <input value={tierDisplayName(t.name) ?? ''} onChange={e => onSet(i, 'name', e.target.value)} placeholder="Tier" aria-label="Tier name (as printed)" maxLength={200}
            className="w-full bg-transparent text-[17px] font-semibold leading-tight text-white outline-none placeholder:text-white/30" />
          <input value={t.notes || ''} onChange={e => onSet(i, 'notes', e.target.value)} placeholder="fine print" aria-label="Fine print" maxLength={200}
            className="w-full truncate bg-transparent text-[12.5px] text-white/50 outline-none placeholder:text-white/25" />
        </div>
        <label className={`flex h-10 w-[78px] shrink-0 items-center rounded-full bg-brand/15 px-3 ring-1 ${error ? 'ring-red-400/80' : 'ring-brand/35'}`}>
          <span className="text-[14px] font-bold text-brand/70" aria-hidden="true">$</span>
          <input type="number" inputMode="decimal" min="0" step="any" value={t.price ?? ''} onChange={e => onSet(i, 'price', e.target.value)} placeholder="—" aria-label={`Price for ${t.name || 'this tier'}`}
            className="w-full min-w-0 bg-transparent text-[17px] font-bold text-brand outline-none placeholder:text-brand/40" data-testid="sell-tier-price" />
        </label>
        <button type="button" onClick={() => onRemove(i)} aria-label={`Remove ${t.name || 'tier'}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/45"><MinusIcon width="20" height="20" /></button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        {showOff ? (
          <>
            <label className={`flex h-9 shrink-0 items-center gap-0.5 rounded-full bg-white/10 pl-2.5 pr-2.5 text-[14px] font-semibold ring-1 ${offErr ? 'ring-red-400/70' : 'ring-transparent'}`}>
              <PercentIcon width="16" height="16" className="text-brand" /><span className="text-brand">$</span>
              <input type="number" inputMode="decimal" min="0" step="any" value={t.discount ?? ''} onChange={e => onSet(i, 'discount', e.target.value)} placeholder="0" autoFocus={!t.discount}
                aria-label={`Discount for ${t.name || 'this tier'}, dollars off`} style={{ width: `${Math.max(1, String(t.discount ?? '').length) + 0.4}ch` }} className="min-w-[1.4ch] bg-transparent outline-none" data-testid="sell-tier-discount" />
              <span>off</span>
            </label>
            {deal && deal.off > 0 && !offErr && <span className="min-w-0 text-[12.5px] leading-tight text-white/50" title="The same price whether they pay now or reserve">→ <b className="text-white">{usd(deal.net)}</b> either way</span>}
            <button type="button" onClick={() => { onSet(i, 'discount', ''); setShowOff(false) }} aria-label="Remove discount" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/40"><CloseIcon width="16" height="16" /></button>
          </>
        ) : (
          <button type="button" onClick={() => setShowOff(true)} disabled={toCents(t.price) === null || toCents(t.price) === 0} data-testid="sell-tier-add-discount"
            className="flex h-9 items-center gap-1.5 rounded-full px-3 text-[13.5px] text-brand ring-1 ring-dashed ring-brand/45 disabled:opacity-35">
            <PercentIcon width="16" height="16" /><span>Discount</span><span className="text-white/35">optional</span>
          </button>
        )}
        <button type="button" onClick={() => setShowPer(v => !v)} aria-expanded={showPer} aria-label={`More for ${t.name || 'this tier'}`} data-testid="tier-more"
          className={`ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${showPer ? 'bg-brand/20 text-brand' : 'bg-white/10 text-white/70'}`}><MoreIcon width="18" height="18" /></button>
      </div>
      {showPer && (
        <div className="mt-2 rounded-2xl bg-black/25 px-3 py-2.5 ring-1 ring-white/10" data-testid="tier-per-person">
          <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-white/45"><UsersIcon width="15" height="15" className="text-brand" />Per person</div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => onSet(i, 'max_per_person', Math.max(1, (own ?? 2) - 1))} disabled={own !== null && own <= 1} aria-label="Fewer per person" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.12] text-white disabled:opacity-30"><MinusIcon width="18" height="18" /></button>
            <span className="w-9 text-center font-display text-[20px] font-bold tabular-nums text-white" data-testid="tier-per-person-value" aria-live="polite">{own ?? 'Auto'}</span>
            <button type="button" onClick={() => onSet(i, 'max_per_person', Math.min(10, (own ?? 1) + 1))} disabled={own !== null && own >= 10} aria-label="More per person" className="flex h-10 w-10 items-center justify-center rounded-full bg-brand text-brand-fg disabled:opacity-40"><PlusIcon width="18" height="18" /></button>
            {own !== null && <button type="button" onClick={() => onSet(i, 'max_per_person', '')} aria-label="Back to automatic" className="ml-auto h-9 rounded-full px-3 text-[13px] font-semibold text-brand ring-1 ring-brand/45">Auto</button>}
          </div>
          <p className="mt-2 text-[12.5px] leading-snug text-white/45">{own === null ? 'Auto: 2 for free and reserve-only tickets, 10 for paid ones.' : `Each person can hold up to ${own} of this ticket.`}</p>
          <div className="mt-3 border-t border-white/10 pt-2.5">
            <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-white/45"><LayersIcon width="15" height="15" className="text-brand" />Quantity</div>
            <input type="number" inputMode="numeric" min="1" step="1" value={t.quantity ?? ''} onChange={e => onSet(i, 'quantity', e.target.value)} placeholder="No limit"
              aria-label={`Quantity available for ${t.name || 'this tier'} (optional)`} data-testid="tier-quantity"
              className="h-10 w-[120px] rounded-full bg-white/10 px-3.5 text-[16px] font-semibold tabular-nums text-white outline-none ring-1 ring-white/10 placeholder:font-medium placeholder:text-white/30 focus:ring-brand/60" />
          </div>
        </div>
      )}
      {offErr && <p className="mt-1 text-xs text-red-400" role="alert">{offErr}</p>}
    </div>
  )
}

// RESERVE · PAY ON USE: guests may reserve now and pay later, any time before or at the door (events.reserve_pay_later, API_CONTRACT §8),
// plus the existing limit (rsvp_capacity). The creator sets both; Sell tickets (card checkout) stays admin-only.
const LIMITS = ['25', '50', '100']
function ReserveRow({ form, set, errors }) {
  const on = !!form.reserve_pay_later
  const [limitOpen, setLimitOpen] = useState(!!errors.rsvp_capacity)
  return (
    <div className="border-t border-white/10" data-testid="reserve-row">
      <div className="flex min-h-[68px] items-center gap-3 px-3.5 py-2">
        <button type="button" onClick={() => setLimitOpen(o => !o)} aria-expanded={limitOpen} aria-label="Reserve, pay on use: set the limit" className="flex min-w-0 flex-1 items-center gap-3 text-left" data-testid="reserve-limit-open">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-brand"><HandIcon width="20" height="20" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-medium uppercase tracking-wide text-white/45">Reserve · pay on use</span>
            <span className={`block truncate text-[15px] ${on ? 'text-white' : 'text-white/35'}`}>{on ? 'pay later' : 'pay now only'} · {form.rsvp_capacity ? `limit ${form.rsvp_capacity}` : 'no limit'}</span>
          </span>
        </button>
        <Switch checked={on} onChange={v => set('reserve_pay_later', v)} label="Reserve, pay on use" testid="reserve-pay-later" />
      </div>
      {limitOpen && <div className="px-3.5 pb-3.5">
        <div className="mb-2 flex items-center gap-2 px-0.5 text-xs font-medium uppercase tracking-wide text-white/45"><UsersIcon width="16" height="16" className="text-brand" />Limit</div>
        <Stepper value={form.rsvp_capacity} onChange={v => set('rsvp_capacity', v)} ariaLabel="Limit (optional, guests in all)" testid="rsvp-capacity" invalid={!!errors.rsvp_capacity} />
        <div className="mt-2.5 flex flex-wrap justify-center gap-2">
          {LIMITS.map(v => <Chip key={v} active={form.rsvp_capacity === v} onClick={() => set('rsvp_capacity', v)}>{v}</Chip>)}
          <Chip active={form.rsvp_capacity === ''} onClick={() => set('rsvp_capacity', '')} label="No limit">∞</Chip>
        </div>
        <ErrorText>{errors.rsvp_capacity}</ErrorText>
      </div>}
    </div>
  )
}

function SellBody({ form, set, errors, sell, readFromFlyer }) {
  const tiers = Array.isArray(form.tiers) ? form.tiers : []
  const onSet = (i, k, v) => set('tiers', tiers.map((t, j) => (j === i ? { ...t, [k]: v } : t)))
  const onRemove = (i) => set('tiers', tiers.filter((_, j) => j !== i))
  const test = sell.cfg?.mode === 'test' && <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200" data-testid="sell-test-mode">Test</span>
  return (
    <div data-testid="sell-body">
      <div className="px-3.5 pb-3">
        <div className="mb-2 flex items-center gap-2 px-0.5 text-[11px] font-medium uppercase tracking-wide text-white/45">
          <TicketIcon width="15" height="15" className="text-brand" />Tiers
          {readFromFlyer && <span className="ml-1 inline-flex items-center gap-1 normal-case tracking-normal text-brand/90"><SparkleIcon width="13" height="13" /><span className="text-[11px]">read from flyer</span></span>}
        </div>
        <div className="space-y-2">
          {tiers.map((t, i) => <TierEditRow key={t.id || `n${i}`} t={t} i={i} onSet={onSet} onRemove={onRemove} error={!!errors.tiers} />)}
          <button type="button" onClick={() => set('tiers', [...tiers, newTierRow()])} aria-label="Add a ticket tier" data-testid="tier-add"
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-brand ring-1 ring-dashed ring-brand/45"><PlusIcon width="20" height="20" /><TicketIcon width="21" height="21" /></button>
        </div>
        <ErrorText>{errors.tiers}</ErrorText>
      </div>
      {sell.isAdmin && (
        <Row icon={CardIcon} label="Sell tickets" badge={test} value={sell.cfg?.payments ? (sell.on ? 'Card checkout on' : 'Off · reserve only') : 'Stripe keys not set'} muted={!sell.cfg?.payments || !sell.on}
          trailing={sell.busy ? <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-white" aria-label="Saving" /> : <Switch checked={sell.on} disabled={!sell.cfg?.payments && !sell.on} onChange={v => { sell.flip(v); if (v && !hasTier(tiers) && !tiers.some(isBlankNewTier)) set('tiers', [...tiers, newTierRow()]) }} label="Sell tickets" testid="sell-tickets-toggle" />} />
      )}
      {sell.isAdmin && sell.on && !hasTier(tiers) && <p className="flex items-center gap-1.5 px-4 pb-2.5 text-[13.5px] font-medium text-red-300" role="alert" data-testid="tier-hint"><WarnIcon width="16" height="16" />{SELL_NEEDS_TIER}</p>}
      {sell.isAdmin && (
        <p className="px-4 pb-2.5 text-[12.5px] leading-snug text-white/45" data-testid="sell-booking-note">
          Turning on Sell tickets also opens booking, and clears an outside ticket link when you save. Switching to Link or Prices turns booking and Sell tickets off.
        </p>
      )}
      <ReserveRow form={form} set={set} errors={errors} />
      {!sell.isAdmin && (
        <p className="border-t border-white/10 px-4 py-3 text-[12.5px] leading-snug text-white/50" data-testid="sell-request-note">
          Want to sell paid tickets or birthday packages through High Energy? Reach out to the High Energy team and we’ll get selling turned on for your account. RSVP, pay-at-the-door reservations and your own ticket link work today.
        </p>
      )}
    </div>
  )
}

const SellReserveIcon = (p) => <span className="flex items-center gap-1" aria-hidden="true"><CardIcon {...p} width="21" height="21" /><HandIcon {...p} width="21" height="21" /></span>

// The whole Tickets section body: how tickets are sold, what that mode needs, the printed prices, and (independently) reservations.
export default function TicketsBody({ form, set, errors, mode, onMode, sell, marks, openTiers, readLink, analysed, readTiers = false }) {
  const pasteRef = useRef(null)
  const canPaste = typeof navigator !== 'undefined' && !!navigator.clipboard?.readText
  const paste = async () => { try { const x = await navigator.clipboard.readText(); if (x) set('ticket_url', x.trim()) } catch { /* no permission */ } }
  const noLinkRead = !readLink
  const options = [
    { id: 'link', icon: LinkIcon, label: 'Add Link' },
    // Sell or Reserve: every owner (creators set tiers, discounts and pay-later); the card-checkout switch inside it is admin-only.
    { id: 'sell', icon: SellReserveIcon, label: 'RSVP/Sell', suggested: noLinkRead, busy: sell.busy },
    { id: 'prices', icon: TagIcon, label: 'Price Only', suggested: noLinkRead },
  ]
  const hasTiers = cleanTiers(form.tiers).length > 0
  return (
    <>
      <div className="px-3.5 pb-3 pt-3.5" data-testid="sell-tickets">
        <ModeTabs value={mode} onChange={onMode} options={options} />
        {sell.isAdmin && sell.cfg && !sell.cfg.payments && <p className="mt-2 px-1 text-xs text-white/45">Stripe keys not set</p>}
        {sell.error && <p className="mt-2 px-1 text-xs text-red-400" role="alert">{sell.error}</p>}
      </div>
      {mode === 'link' && (
        <div className="px-3.5 pb-3.5">
          <div className="mb-2 flex items-center gap-2 px-0.5 text-xs font-medium uppercase tracking-wide text-white/45"><LinkIcon width="16" height="16" className="text-brand" />Ticket link{marks.link && <CheckMark />}</div>
          <div className="relative">
            <LinkIcon width="19" height="19" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-brand" />
            <input ref={pasteRef} type="url" inputMode="url" aria-label="Ticket link" value={form.ticket_url} onChange={e => set('ticket_url', e.target.value)} placeholder="https://" aria-invalid={errors.ticket_url ? 'true' : undefined}
              className={`${fieldCls} pl-11 pr-14 ${errors.ticket_url ? bad : marks.link ? '!ring-1 !ring-amber-400/60' : ''}`} data-testid="ticket-link" />
            {form.ticket_url
              ? <button type="button" onClick={() => set('ticket_url', '')} aria-label="Clear ticket link" className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-white/60"><CloseIcon width="16" height="16" /></button>
              : canPaste ? <button type="button" onClick={paste} aria-label="Paste" className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-brand"><ClipboardIcon width="18" height="18" /></button> : null}
          </div>
          <ErrorText>{errors.ticket_url}</ErrorText>
          {analysed?.fields.ticket_url != null && <Hint analysed={analysed.fields.ticket_url} current={form.ticket_url} onUse={() => set('ticket_url', analysed.fields.ticket_url)} />}
          {/* High Energy code (optional, creator-entered): Eventbrite links open with discount=CODE; other outside links show it as a
              copyable chip next to Tickets. */}
          <div className="mt-3">
            <div className="mb-2 flex items-center gap-2 px-0.5 text-xs font-medium uppercase tracking-wide text-white/45"><PercentIcon width="16" height="16" className="text-brand" />High Energy code<span className="normal-case tracking-normal text-white/30">optional</span></div>
            <div className="relative">
              <PercentIcon width="19" height="19" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-brand" />
              <input type="text" autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={TICKET_LINK_CODE_MAX + 1} aria-label="High Energy code (optional)" value={form.ticket_link_code ?? ''}
                onChange={e => set('ticket_link_code', e.target.value)} placeholder="e.g. HIGHENERGY" aria-invalid={errors.ticket_link_code ? 'true' : undefined}
                className={`${fieldCls} pl-11 pr-14 ${errors.ticket_link_code ? bad : ''}`} data-testid="ticket-link-code" />
              {form.ticket_link_code
                ? <button type="button" onClick={() => set('ticket_link_code', '')} aria-label="Clear High Energy code" className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-white/60"><CloseIcon width="16" height="16" /></button>
                : null}
            </div>
            <ErrorText>{errors.ticket_link_code}</ErrorText>
          </div>
        </div>
      )}
      {mode === 'sell' && <SellBody form={form} set={set} errors={errors} sell={sell} readFromFlyer={readTiers} />}
      {mode === 'prices' && (
        <div>
          <TierCards tiers={form.tiers} onOpen={openTiers} />
          {fromPrice(form.tiers) && <p className="px-4 pb-3 text-[13px] text-white/55" data-testid="prices-preview">Shows <b className="text-brand">{fromPrice(form.tiers)}</b> on the event</p>}
          <ErrorText>{errors.tiers && <span className="px-3.5">{errors.tiers}</span>}</ErrorText>
        </div>
      )}
      {/* An event with an outside ticket link just sends people to that site: no reservations in Link mode (user, 2026-12-09). */}
      {mode === 'link' && (
        <Row icon={TicketIcon} label="Prices" value={hasTiers ? cleanTiers(form.tiers).map(tierLine).join(' · ') : 'None listed'} muted={!hasTiers} check={!!marks.tiers} problem={!!errors.tiers} onClick={openTiers} testid="row-tiers" />
      )}
    </>
  )
}
