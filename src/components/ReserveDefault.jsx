import { useState } from 'react'
import { CardIcon, CheckIcon, ChevronRightIcon, HandIcon, LinkIcon, LockIcon, MoreIcon, PencilIcon, PercentIcon, PlusIcon, TagIcon, TicketIcon, UsersIcon, WarnIcon } from './Icons'
import { Chip, Row, Stepper } from './EditUi'
import { doorLine, printedPrices } from '../lib/reserveDefault'
import { SELL_NEEDS_TIER, cleanTiers, hasFreeTier, priceOf, tierDisplayName, tierZeroIsFree } from '../lib/tiers'

// Create > Tickets when the flyer reading found NO outside ticket link: a prompt card asks the promoter to allow RSVP (the starting choice;
// a reservation, pay at the door) or to sell tickets here. One tap on OK is the whole job; the spot count and ⋯ (tiers & prices, door deal,
// per person) are only there if wanted. Sell is admin-only today (the server's sell action), so it is greyed for everyone else.
const SPOTS = ['25', '50', '100']
export const FINE_RSVP = 'No obligation to buy. Track who’s coming and offer door deals to people who RSVP.'
export const FINE_SELL = 'Guests pay by card on the site. RSVP stays open too.'

// Small, muted print under the card: read once, not priority info.
export function ReserveFine({ sell }) {
  return <p className="px-6 pb-4 pt-2 text-center text-[11px] leading-snug text-white/35" data-testid="reserve-fine">{sell ? FINE_SELL : FINE_RSVP}</p>
}

function Tile({ icon: Icon, title, sub, note, on, onClick, testid, disabled }) {
  return (
    <button type="button" role="radio" aria-checked={on} aria-disabled={disabled || undefined} onClick={disabled ? undefined : onClick} data-testid={testid}
      className={`relative flex min-h-[128px] flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-3 text-center transition ${on ? 'gold text-brand-fg' : 'bg-white/[0.06] text-white ring-1 ring-white/10'} ${disabled ? 'opacity-45' : ''}`}>
      <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${on ? 'bg-black/10' : 'bg-white/10 text-brand'}`}><Icon width="26" height="26" /></span>
      <span>
        <span className="block font-display text-[20px] font-semibold leading-tight">{title}</span>
        <span className={`block text-[12.5px] leading-snug ${on ? 'text-brand-fg/75' : 'text-white/50'}`}>{sub}</span>
        {note && <span className="mt-0.5 block text-[10.5px] leading-tight text-white/60" data-testid="sell-note">{note}</span>}
      </span>
      {on && <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/15"><CheckIcon width="14" height="14" /></span>}
    </button>
  )
}

// The tier entry, always on the card (it used to hide under ⋯ > Tiers & prices). No tiers: one big dashed gold row (ticket + plus); with tiers:
// the printed rows (label, and a price only when there is one; a label alone shows no price) and a small add row. needTier = Sell is on
// with no tier: the row turns red with a short hint.
function TierBlock({ tiers, needTier, onAdd, onOpen }) {
  const list = cleanTiers(tiers)
  if (!list.length) {
    return (
      <div className="px-3.5 pb-1 pt-3" data-testid="tier-block">
        <button type="button" onClick={onAdd} aria-label="Add a ticket tier" data-testid="tier-add-big"
          className={`flex h-[60px] w-full items-center justify-center gap-2.5 rounded-2xl ring-1 ring-dashed ${needTier ? 'bg-red-400/[0.08] text-red-300 ring-red-400/70' : 'bg-brand/[0.07] text-brand ring-brand/60'}`}>
          <PlusIcon width="22" height="22" /><TicketIcon width="26" height="26" />
        </button>
        {needTier && <p className="mt-2 flex items-center justify-center gap-1.5 text-[13.5px] font-medium text-red-300" role="alert" data-testid="tier-hint"><WarnIcon width="16" height="16" />{SELL_NEEDS_TIER}</p>}
      </div>
    )
  }
  return (
    <div className="space-y-2 px-3.5 pb-1 pt-3" data-testid="tier-block">
      {list.map((t, i) => {
        const p = priceOf(t)
        return (
          <button key={t.id || i} type="button" onClick={onOpen} aria-label={`Edit ${tierDisplayName(t.name) || (p !== null ? `$${p}` : 'tier')}`} data-testid="tier-card"
            className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-3 text-left ring-1 ring-white/10">
            <span className="min-w-0 flex-1 truncate text-base font-semibold text-white">{tierDisplayName(t.name) || `$${Number.isInteger(p) ? p : p.toFixed(2)}`}</span>
            {t.name && p !== null && !(p === 0 && !tierZeroIsFree(t)) ? <span className="shrink-0 rounded-full bg-brand/15 px-3 py-1 text-base font-bold text-brand ring-1 ring-brand/30">{p === 0 ? (tierZeroIsFree(t) ? 'Free' : '') : `$${Number.isInteger(p) ? p : p.toFixed(2)}`}</span> : null}
            <PencilIcon width="16" height="16" className="shrink-0 text-white/35" />
          </button>
        )
      })}
      <button type="button" onClick={onAdd} aria-label="Add a ticket tier" data-testid="tier-add-big" className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl text-brand ring-1 ring-dashed ring-brand/45"><PlusIcon width="18" height="18" /><TicketIcon width="21" height="21" /></button>
    </div>
  )
}

// sell = Sell is chosen. canSell = this person can turn selling on (admin, payments set up); sellNote = why not, shown tiny under Sell.
// onAddTier = add one blank tier and open the tier sheet; onTiers = open the sheet as it is.
// softSell = the event was loaded with Sell already on: the red warning still shows, but OK is not locked (other edits save).
export default function ReserveDefault({ tiers, spots, setSpots, sell, setSell, canSell, sellNote, onOk, onTiers, onAddTier, onAddFree, onLink, done, softSell = false }) {
  const [edit, setEdit] = useState(false)
  const [more, setMore] = useState(false)
  const door = doorLine(tiers)
  const hasTiers = cleanTiers(tiers).length > 0
  const needTier = sell && !hasTiers
  const offerFree = sell && !!onAddFree && !hasFreeTier(tiers)   // Sell on with no $0 tier: offer it (never added silently on an existing event)
  const pickSell = () => { setSell(true); if (!hasTiers) (onAddTier || onTiers)?.() }   // choosing Sell opens one blank tier
  const prices = printedPrices(tiers)
  const rsvpSub = door || 'Hold a spot, pay at the door'
  const summary = [sell ? 'Sell' : 'RSVP', sell ? '' : spots || '∞', sell ? prices : door || prices].filter(Boolean).join(' · ')
  if (done) {
    return (
      <>
        <button type="button" onClick={onOk} data-testid="reserve-done" aria-label={`${summary}. Change it`} className="flex min-h-[64px] w-full items-center gap-3 px-3.5 py-2 text-left">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg"><CheckIcon width="20" height="20" /></span>
          <span className="min-w-0 flex-1 text-[15px] leading-snug text-white">{summary}</span>
          <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/30" />
        </button>
        <ReserveFine sell={sell} />
      </>
    )
  }
  return (
    <div data-testid="reserve-default" data-choice={sell ? 'sell' : 'rsvp'}>
      <div className="flex items-center gap-2.5 px-3.5 pt-3.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-brand"><TicketIcon width="17" height="17" /></span>
        <span className="min-w-0 flex-1 text-[14px] font-medium text-white/80">No online tickets found</span>
        <button type="button" onClick={() => setMore(m => !m)} aria-expanded={more} aria-label="More ticket options" data-testid="reserve-more"
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${more ? 'bg-brand/20 text-brand' : 'bg-white/10 text-white/70'}`}><MoreIcon width="20" height="20" /></button>
      </div>
      <div className="grid grid-cols-2 gap-2 px-3.5 pt-3" role="radiogroup" aria-label="RSVP or Sell">
        <Tile icon={HandIcon} title="RSVP" sub={rsvpSub} on={!sell} onClick={() => setSell(false)} testid="choice-rsvp" />
        <Tile icon={CardIcon} title="Sell" sub="Sell tickets here" note={canSell ? '' : sellNote} on={sell} onClick={pickSell} disabled={!canSell} testid="choice-sell" />
      </div>
      <TierBlock tiers={tiers} needTier={needTier} onAdd={onAddTier || onTiers} onOpen={onTiers} />
      {offerFree && (
        <div className="px-3.5 pt-2">
          <button type="button" onClick={onAddFree} data-testid="add-free-rsvp" className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-white/[0.06] text-[14px] font-semibold text-brand ring-1 ring-brand/35"><HandIcon width="18" height="18" />Add RSVP tier</button>
          <p className="mt-1.5 px-1 text-center text-[12px] leading-snug text-white/45">A $0 RSVP tier so guests can still reserve a spot (up to 2 each).</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 px-3.5 pb-3 pt-3">
        {sell
          ? prices && <span className="inline-flex h-9 items-center rounded-full bg-brand/15 px-3.5 text-[15px] font-bold text-brand ring-1 ring-brand/30" data-testid="reserve-price">{prices}</span>
          : (
            <button type="button" onClick={() => setEdit(e => !e)} aria-expanded={edit} aria-label={`${spots || 'No limit'} spots. Change`} data-testid="reserve-spots"
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold tabular-nums ring-1 ${edit ? 'bg-white/15 text-white ring-brand/50' : 'bg-white/[0.07] text-white/70 ring-white/10'}`}><UsersIcon width="16" height="16" className="text-brand" />{spots || '∞'}</button>
          )}
      </div>
      {edit && !sell && (
        <div className="px-3.5 pb-3.5" data-testid="reserve-count">
          <Stepper value={spots} onChange={setSpots} ariaLabel="RSVP spots (optional)" testid="reserve-spots-input" />
          <div className="mt-2.5 flex flex-wrap justify-center gap-2">
            {SPOTS.map(v => <Chip key={v} active={spots === v} onClick={() => setSpots(v)}>{v}</Chip>)}
            <Chip active={spots === ''} onClick={() => setSpots('')} label="No limit">∞</Chip>
          </div>
        </div>
      )}
      {more && (
        <div className="divide-y divide-white/[0.07] border-t border-white/[0.07]" data-testid="reserve-more-list">
          <Row icon={TagIcon} label="Tiers & prices" value={door || prices || 'None listed'} muted={!door && !prices} onClick={onTiers} testid="more-tiers" />
          <Row icon={PercentIcon} label="Door deal" value="None" muted onClick={onTiers} testid="more-discount" />
          <Row icon={UsersIcon} label="Per person" value="Auto · 2" muted onClick={onTiers} testid="more-per-person" />
        </div>
      )}
      <div className={`px-3.5 pb-2 ${more ? 'pt-3.5' : ''}`}>
        {needTier && !softSell
          ? <button type="button" onClick={onAddTier || onTiers} data-testid="reserve-ok" aria-disabled="true" aria-label="OK. Add a tier first"
              className="flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-white/[0.08] text-[18px] font-bold text-white/40 ring-1 ring-white/10"><LockIcon width="22" height="22" />OK</button>
          : <button type="button" onClick={onOk} data-testid="reserve-ok" aria-label="OK"
              className="flex h-14 w-full items-center justify-center gap-2.5 gold relative rounded-2xl text-[18px] font-bold text-brand-fg active:scale-[0.98]"><CheckIcon width="22" height="22" />OK</button>}
      </div>
      <div className="pb-1 text-center">
        <button type="button" onClick={onLink} data-testid="reserve-add-link" className="inline-flex min-h-[40px] items-center gap-1.5 px-3 text-[13px] text-white/50 underline decoration-white/25 underline-offset-4"><LinkIcon width="14" height="14" />Have a ticket link? Add it</button>
      </div>
      <ReserveFine sell={sell} />
    </div>
  )
}
