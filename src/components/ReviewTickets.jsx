// Create > Review > Tickets sheet: the compact RSVP / Tiers / Sell (or Link / Tiers / Sell) choice, the spots, the ticket link (and its High
// Energy code), and the printed tiers as short name + price rows. Every field is Create's own state, mapped through lib/reviewTickets.js
// so publishing (ticketsPlan / applyTicketsPlan) works exactly as with the old Tickets editor. The full tier editor (fine print, quantity,
// discount, order) is one tap away (the list icon), the same TiersSheet Edit uses.
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import { getPayConfig } from '../lib/rsvpApi'
import { newTierRow } from '../lib/myEvents'
import { SELL_NEEDS_TIER, dropAutoFreeRsvp, hasFreeTier, hasTier, isBlankNewTier, pruneBlankTiers, withFreeRsvp, tierDisplayName } from '../lib/tiers'
import { applyChoice, choiceOptions, ticketChoice } from '../lib/reviewTickets'
import { TiersSheet } from './EditSheets'
import { FlyerSays, TableReservations } from './TicketsNotes'
import { Choice, reviewInput, round } from './ReviewParts'
import { BackIcon, CloseIcon, ExternalIcon, HandIcon, LinkIcon, ListIcon, PlusIcon, UserIcon, WarnIcon } from './Icons'

export default function ReviewTickets({ ticketUrl, setTicketUrl, tiers, setTiers, tix, setTix, errors = {}, priceRaw, tableInfo, eventDate = '' }) {
  const { isAdmin } = useAuth()
  const [cfg, setCfg] = useState(null)
  useEffect(() => { if (isAdmin) getPayConfig().then(setCfg, () => setCfg({ payments: false })) }, [isAdmin])
  const canSell = isAdmin && cfg?.payments === true
  const sellNote = !isAdmin ? 'Admin sets this up' : cfg && !cfg.payments ? 'Stripe keys not set' : ''
  const stash = useRef('')
  const now = ticketChoice({ ticket_url: ticketUrl, tix })
  const [picked, setPicked] = useState(null) // keeps "Link" lit while its box is empty
  const value = picked === 'link' && now === 'tiers' ? 'link' : now
  const [side, setSide] = useState(now === 'link' ? 'link' : 'rsvp') // which pill set: Link/Tiers/Sell or RSVP/Tiers/Sell
  const [full, setFull] = useState(false)

  const pick = (c) => {
    const next = applyChoice(c, { ticket_url: ticketUrl, tix, stash: stash.current }, { canSell })
    const wasSell = tix.sell === true
    stash.current = next.stash
    if (next.ticket_url !== ticketUrl) setTicketUrl(next.ticket_url)
    setTix(next.tix)
    setPicked(c)
    // Sell ON starts the tier list with a $0 Free RSVP tier (same as Edit); leaving Sell takes back only the one Sell added and the host never touched
    if (next.tix.sell === true && !wasSell) setTiers(ts => withFreeRsvp(ts, { auto: true }))
    else if (next.tix.sell !== true && wasSell) setTiers(dropAutoFreeRsvp)
    // Sell needs a tier: choosing it opens one blank row to fill in (an empty row is dropped again when this sheet is left)
    if (c === 'sell' && next.tix.sell === true && !hasTier(tiers)) setTiers(ts => (ts.some(isBlankNewTier) ? ts : [...ts, newTierRow()]))
  }
  const switchSide = (s) => { setSide(s); pick(s) }
  const setTier = (i, k, v) => setTiers(ts => ts.map((t, j) => (j === i ? { ...t, [k]: v } : t)))
  const setForm = (fn) => setTiers(ts => fn({ tiers: ts }).tiers)
  const priceText = (p) => (p === null || p === undefined ? '' : String(p))

  if (full) {
    return (
      <div data-testid="tiers-full">
        <button type="button" onClick={() => { setTiers(pruneBlankTiers); setFull(false) }} aria-label="Back to tickets" className={`${round} mb-2 h-10 w-10 bg-white/10 text-white/80`}><BackIcon width="18" height="18" /></button>
        <TiersSheet form={{ tiers }} setForm={setForm} setTier={setTier} errors={errors} onDone={() => { setTiers(pruneBlankTiers); setFull(false) }} eventDate={eventDate} />
      </div>
    )
  }

  return (
    <div className="space-y-3" data-testid="review-tickets">
      <Choice value={value} onChange={pick} opts={choiceOptions(side)} off={canSell ? [] : ['sell']} />
      {sellNote && <p className="-mt-1.5 text-right text-[11px] text-white/40" data-testid="sell-note">Sell: {sellNote.charAt(0).toLowerCase() + sellNote.slice(1)}</p>}

      {value === 'link' && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <input value={ticketUrl} onChange={e => setTicketUrl(e.target.value)} aria-label="Ticket link" placeholder="Ticket link" inputMode="url" autoComplete="off" className={reviewInput} data-testid="tix-link" />
            {String(ticketUrl || '').trim() && (
              <a href={/^https?:\/\//i.test(ticketUrl) ? ticketUrl : `https://${ticketUrl}`} target="_blank" rel="noopener noreferrer" aria-label="Open link" className={`${round} h-12 w-12 bg-white/10 text-brand`}><ExternalIcon width="18" height="18" /></a>
            )}
          </div>
          <input value={tix.ticket_link_code || ''} onChange={e => setTix(t => ({ ...t, ticket_link_code: e.target.value }))} aria-label="High Energy code" placeholder="High Energy code (optional)" className={reviewInput} data-testid="tix-code" />
          {errors.ticket_link_code && <p className="text-xs text-red-400" role="alert">{errors.ticket_link_code}</p>}
        </div>
      )}

      {(value === 'rsvp' || value === 'sell') && (
        <div className="space-y-1.5" data-testid="rsvp-line">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-11 items-center gap-2 rounded-full bg-white/[0.07] px-4 text-[15px] text-white ring-1 ring-white/10"><HandIcon width="16" height="16" className="text-brand" />Pay at the door</span>
            <label className="inline-flex h-11 items-center gap-1.5 rounded-full bg-white/[0.07] pl-4 pr-2 text-[15px] font-semibold text-white ring-1 ring-white/10">
              <UserIcon width="16" height="16" className="text-brand" aria-hidden="true" />
              <input value={tix.rsvp_capacity ?? ''} onChange={e => setTix(t => ({ ...t, rsvp_capacity: e.target.value.replace(/[^\d]/g, '') }))} inputMode="numeric" aria-label="Spots" placeholder="∞"
                className="w-14 bg-transparent text-[16px] font-semibold text-white outline-none" data-testid="tix-spots" />
            </label>
          </div>
          {errors.rsvp_capacity && <p className="text-xs text-red-400" role="alert">{errors.rsvp_capacity}</p>}
        </div>
      )}

      <div className="space-y-2" data-testid="tiers-list">
        {tiers.map((t, i) => (
          <div key={t.id || i} className="flex min-h-[48px] items-center gap-2 rounded-2xl bg-white/[0.06] pl-3.5 pr-2 ring-1 ring-white/10" data-testid="tier-row">
            <input value={tierDisplayName(t.name ?? t.label) ?? ''} onChange={e => setTier(i, 'name', e.target.value)} aria-label="Tier name" placeholder="Name" className="min-w-0 flex-1 bg-transparent text-[16px] text-white outline-none placeholder:text-white/30" />
            <label className="flex h-9 w-[5rem] shrink-0 items-center rounded-full bg-brand/15 pl-3 text-[16px] font-bold text-brand ring-1 ring-brand/30">
              <span aria-hidden="true">$</span>
              <input value={priceText(t.price)} onChange={e => setTier(i, 'price', e.target.value.replace(/^\s*\$/, ''))} aria-label="Tier price" placeholder="–" inputMode="decimal"
                className="w-full min-w-0 bg-transparent pr-2 text-[16px] font-bold text-brand outline-none placeholder:text-brand/40" />
            </label>
            <button type="button" onClick={() => setTiers(ts => ts.filter((_, j) => j !== i))} aria-label={`Remove ${t.name || 'tier'}`} className={`${round} h-8 w-8 bg-white/10 text-white/60`}><CloseIcon width="14" height="14" /></button>
          </div>
        ))}
        {errors.tiers && errors.tiers !== SELL_NEEDS_TIER && <p className="text-xs text-red-400" role="alert">{errors.tiers}</p>}
        {value === 'sell' && !hasTier(tiers) && <p className="flex items-center gap-1.5 text-[13.5px] font-medium text-red-300" role="alert" data-testid="tier-hint"><WarnIcon width="16" height="16" />{SELL_NEEDS_TIER}</p>}
        {value === 'sell' && !hasFreeTier(tiers) && (
          <button type="button" onClick={() => setTiers(ts => withFreeRsvp(ts))} data-testid="add-free-rsvp" className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-white/[0.06] text-[14px] font-semibold text-brand ring-1 ring-brand/35"><HandIcon width="18" height="18" />Add RSVP tier</button>
        )}
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setTiers(ts => [...ts, newTierRow()])} aria-label="Add tier" data-testid="add-tier"
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl border border-dashed border-brand/50 text-[16px] text-brand"><PlusIcon width="18" height="18" />Tier</button>
          {tiers.length > 0 && (
            <button type="button" onClick={() => setFull(true)} aria-label="Tier details (fine print, quantity, order)" data-testid="tiers-details" className={`${round} h-12 w-12 bg-white/10 text-white/80`}><ListIcon width="18" height="18" /></button>
          )}
        </div>
      </div>

      {side === 'rsvp'
        ? <button type="button" onClick={() => switchSide('link')} className="inline-flex min-h-[40px] items-center gap-1.5 px-1 text-[13px] text-white/50 underline decoration-white/25 underline-offset-4" data-testid="tix-to-link"><LinkIcon width="14" height="14" />Ticket link</button>
        : <button type="button" onClick={() => switchSide('rsvp')} className="inline-flex min-h-[40px] items-center gap-1.5 px-1 text-[13px] text-white/50 underline decoration-white/25 underline-offset-4" data-testid="tix-to-rsvp"><HandIcon width="14" height="14" />RSVP</button>}
      <FlyerSays value={priceRaw} />
      <TableReservations info={tableInfo} />
    </div>
  )
}
