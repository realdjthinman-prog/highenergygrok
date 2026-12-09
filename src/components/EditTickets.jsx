import { useEffect, useRef, useState } from 'react'
import { CardIcon, ClipboardIcon, CloseIcon, DollarIcon, HandIcon, LinkIcon, PencilIcon, PercentIcon, PlusIcon, TagIcon, TicketIcon, UsersIcon } from './Icons'
import { CheckMark, Chip, ErrorText, ModeTabs, Row, Stepper, Switch, bad, fieldCls } from './EditUi'
import { Hint } from './EditSheets'
import { useAuth } from '../lib/auth'
import { getPayConfig, setSellTickets } from '../lib/rsvpApi'
import { composePerk, parsePerk, tierLine } from '../lib/editRows'
import { cleanTiers, priceOf } from '../lib/tiers'
import { TICKET_LINK_CODE_MAX } from '../lib/ticketLinkCode'

// Sell tickets (paid checkout by card, Stripe): ADMINS ONLY, saved at once on its own (not part of edit_event, which owners use).
// Hidden for everyone else; disabled when the Stripe keys are not set on the server. Same rules as before, now chosen as a "Sell here" mode.
export function useSellTickets(ev, onChange) {
  const { isAdmin } = useAuth()
  const [cfg, setCfg] = useState(null)
  const [on, setOn] = useState(ev.sell_tickets === true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (isAdmin) getPayConfig().then(setCfg, () => setCfg({ payments: false })) }, [isAdmin])
  const flip = async (next) => {
    setBusy(true); setError('')
    try { const out = await setSellTickets(ev.id, next); setOn(out.sell_tickets === true); onChange?.(out.sell_tickets === true) } catch (e) { setError(e.message || 'Could not save') }
    setBusy(false)
  }
  return { isAdmin, cfg, on, busy, error, flip, ready: isAdmin && !!cfg }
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
              <span className="block truncate text-base font-semibold text-white">{t.name || (p !== null ? `$${p}` : '')}</span>
              {t.notes ? <span className="block truncate text-xs text-white/45">{t.notes}</span> : null}
            </span>
            {t.name && p !== null ? <span className="shrink-0 rounded-full bg-brand/15 px-3 py-1 text-base font-bold text-brand ring-1 ring-brand/30">{p === 0 ? 'Free' : `$${Number.isInteger(p) ? p : p.toFixed(2)}`}</span> : null}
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

// Reservations: independent of how tickets are sold. Free, the guest reserves without paying. An optional discount (the perk, as chips
// over the same free-text field) and the same limit stepper. Maps onto rsvp_enabled / rsvp_perk / rsvp_capacity: nothing new is stored.
const LIMITS = ['25', '50', '100']
function Reservations({ form, set, errors }) {
  const [kind, setKind] = useState(() => parsePerk(form.rsvp_perk).kind)
  const parsed = parsePerk(form.rsvp_perk)
  const pick = (k) => { setKind(k); if (k === 'none') set('rsvp_perk', ''); else if (k !== 'custom') set('rsvp_perk', composePerk(k, k === parsed.kind ? parsed.amount : '')) }
  const amountKind = kind === 'amount' || kind === 'percent'
  const amount = amountKind ? (parsed.kind === kind ? parsed.amount : '') : ''
  return (
    <div data-testid="rsvp-fields">
      <label className="flex min-h-[68px] items-center gap-3 px-3.5 py-2">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-brand"><HandIcon width="20" height="20" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-medium uppercase tracking-wide text-white/45">Reservations</span>
          <span className={`block truncate text-[15px] ${form.rsvp_enabled ? 'text-white' : 'text-white/35'}`}>{form.rsvp_enabled ? (form.rsvp_capacity ? `limit ${form.rsvp_capacity}` : 'no limit') : 'Off'}{form.rsvp_enabled && form.rsvp_perk ? ` · ${form.rsvp_perk}` : ''}</span>
        </span>
        <Switch checked={!!form.rsvp_enabled} onChange={v => set('rsvp_enabled', v)} label="Free reservations" testid="rsvp-enabled" />
      </label>
      {form.rsvp_enabled && (
        <div className="space-y-4 px-3.5 pb-4 pt-1">
          <div>
            <div className="mb-2 flex items-center gap-2 px-0.5 text-xs font-medium uppercase tracking-wide text-white/45"><UsersIcon width="16" height="16" className="text-brand" />Limit</div>
            <Stepper value={form.rsvp_capacity} onChange={v => set('rsvp_capacity', v)} ariaLabel="Limit (optional, guests in all)" testid="rsvp-capacity" invalid={!!errors.rsvp_capacity} />
            <div className="mt-2.5 flex flex-wrap justify-center gap-2">
              {LIMITS.map(v => <Chip key={v} active={form.rsvp_capacity === v} onClick={() => set('rsvp_capacity', v)}>{v}</Chip>)}
              <Chip active={form.rsvp_capacity === ''} onClick={() => set('rsvp_capacity', '')} label="No limit">∞</Chip>
            </div>
            <ErrorText>{errors.rsvp_capacity}</ErrorText>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-2 px-0.5 text-xs font-medium uppercase tracking-wide text-white/45"><TagIcon width="16" height="16" className="text-brand" />Discount<span className="normal-case tracking-normal text-white/30">optional</span></div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Discount">
              <Chip active={kind === 'none'} onClick={() => pick('none')} label="No discount"><CloseIcon width="16" height="16" /></Chip>
              <Chip active={kind === 'amount'} onClick={() => pick('amount')} label="Dollars off"><DollarIcon width="16" height="16" />off</Chip>
              <Chip active={kind === 'percent'} onClick={() => pick('percent')} label="Percent off"><PercentIcon width="16" height="16" />off</Chip>
              <Chip active={kind === 'custom'} onClick={() => pick('custom')} label="Write your own"><PencilIcon width="15" height="15" /></Chip>
            </div>
            {amountKind && (
              <div className="relative mt-2.5">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg font-bold text-brand" aria-hidden="true">{kind === 'percent' ? '%' : '$'}</span>
                <input type="number" inputMode="decimal" min="0" step="any" value={amount} onChange={e => set('rsvp_perk', composePerk(kind, e.target.value))} placeholder="—" aria-label={kind === 'percent' ? 'Percent off' : 'Dollars off'} data-testid="rsvp-discount"
                  className={`${fieldCls} pl-10 text-lg font-bold ${errors.rsvp_perk ? bad : ''}`} />
              </div>
            )}
            {kind === 'custom' && (
              <input value={form.rsvp_perk} onChange={e => set('rsvp_perk', e.target.value)} maxLength={120} placeholder="e.g. free entry before 10" aria-label="Perk for reservation holders (optional, paid at the door)" data-testid="rsvp-perk" aria-invalid={errors.rsvp_perk ? 'true' : undefined}
                className={`${fieldCls} mt-2.5 ${errors.rsvp_perk ? bad : ''}`} />
            )}
            <ErrorText>{errors.rsvp_perk}</ErrorText>
          </div>
        </div>
      )}
    </div>
  )
}

// The whole Tickets section body: how tickets are sold, what that mode needs, the printed prices, and (independently) reservations.
export default function TicketsBody({ form, set, errors, mode, onMode, sell, marks, openTiers, readLink, analysed }) {
  const pasteRef = useRef(null)
  const canPaste = typeof navigator !== 'undefined' && !!navigator.clipboard?.readText
  const paste = async () => { try { const x = await navigator.clipboard.readText(); if (x) set('ticket_url', x.trim()) } catch { /* no permission */ } }
  const noLinkRead = !readLink
  const options = [
    { id: 'link', icon: LinkIcon, label: 'Link' },
    ...(sell.isAdmin ? [{ id: 'sell', icon: CardIcon, label: 'Sell here', suggested: noLinkRead, disabled: !!sell.cfg && !sell.cfg.payments && !sell.on, busy: sell.busy }] : []),
    { id: 'prices', icon: TagIcon, label: 'Prices', suggested: noLinkRead },
  ]
  const hasTiers = cleanTiers(form.tiers).length > 0
  const test = sell.cfg?.mode === 'test' && <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200" data-testid="sell-test-mode">Test</span>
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
      {mode === 'sell' && (
        <div>
          <Row icon={CardIcon} label="Sell tickets" badge={test} value={sell.cfg?.payments ? 'Online checkout on' : 'Stripe keys not set'} muted={!sell.cfg?.payments}
            trailing={sell.busy ? <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-white" aria-label="Saving" /> : <Switch checked={sell.on} disabled={!sell.cfg?.payments && !sell.on} onChange={sell.flip} label="Sell tickets" testid="sell-tickets-toggle" />} />
        </div>
      )}
      {(mode === 'prices' || mode === 'sell') ? (
        <div><TierCards tiers={form.tiers} onOpen={openTiers} /><ErrorText>{errors.tiers && <span className="px-3.5">{errors.tiers}</span>}</ErrorText></div>
      ) : (
        <Row icon={TicketIcon} label="Prices" value={hasTiers ? cleanTiers(form.tiers).map(tierLine).join(' · ') : 'None listed'} muted={!hasTiers} check={!!marks.tiers} problem={!!errors.tiers} onClick={openTiers} testid="row-tiers" />
      )}
      {/* An event with an outside ticket link just sends people to that site: no reservations block in Link mode (user, 2026-12-09). */}
      {mode !== 'link' && <Reservations form={form} set={set} errors={errors} />}
    </>
  )
}
