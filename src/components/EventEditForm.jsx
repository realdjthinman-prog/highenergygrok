import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import DateRowsEditor from './DateRowsEditor'
import { TicketIcon, PlusIcon, CardIcon } from './Icons'
import { useAuth } from '../lib/auth'
import { getPayConfig, setSellTickets } from '../lib/rsvpApi'
import { TIER_NOTES_MAX, TIER_MAX } from '../lib/tiers'
import FormSection from './FormSection'
import AdminVisibility from './AdminVisibility'
import { statusSummaryWithVisibility } from '../lib/eventVisibility'
import { sectionStartsOpen, detailsSummary, lineupSummary, rsvpSummary, sectionsWithProblems, statusSummary, ticketsSummary, titleSummary, venueSummary, whenSummary } from '../lib/formSections'
import { buildLineupMap } from '../lib/lineup'
import { calmTitle, eventTitle } from '../lib/text'
import {
  EDIT_FIELDS, STATUS_CHOICES, addDateRow, newTierRow, moveTier, removeDateRow, reasonMissing, analysedValues, applySaved, currentLineup, editRequest, fullFormFromEvent,
  hasChanges, textFromNames, validateEventForm,
} from '../lib/myEvents'

const input = 'mt-1 w-full min-h-[44px] rounded-control bg-raised px-3 text-base'
const area = 'mt-1 w-full rounded-control bg-raised p-2 text-base'
const TYPE = Object.fromEntries(EDIT_FIELDS.map(f => [f.key, f.type]))
const LABEL = Object.fromEntries(EDIT_FIELDS.map(f => [f.key, f.label]))

// The lists exactly as the card shows them: event_people (confirmed), best-billed first. One tiny query for this event.
async function loadPeople(eventId) {
  try {
    const { data, error } = await supabase.from('event_people')
      .select('event_id, role, person_id, billing_order, raw_name, people(name)')
      .eq('event_id', eventId).in('role', ['promoter', 'entertainer']).eq('status', 'confirmed')
      .order('billing_order', { ascending: true, nullsFirst: false }).order('id', { ascending: true })
    if (error) return {}
    const m = buildLineupMap(data || [], calmTitle).get(eventId)
    return { entertainers: (m?.performers || []).map(p => p.name), promoters: m?.organizers || [] }
  } catch { return {} }
}

function Hint({ analysed, current, onUse, shown }) {
  const a = String(analysed ?? '').trim()
  if (!a || a === String(current ?? '').trim()) return null
  const text = shown ?? (a.length > 140 ? `${a.slice(0, 140)}…` : a)
  return (
    <span className="mt-1 flex items-start justify-between gap-2 text-xs text-gray-400" data-testid="analysed-hint">
      <span className="min-w-0 break-words">Read from the flyer: <span className="text-gray-200">{text}</span></span>
      <button type="button" onClick={onUse} className="shrink-0 text-brand underline">Use this</button>
    </span>
  )
}

// One form for every owner / admin edit of an event: all the fields the card shows, pre-filled from what is saved (which came
// from the flyer analysis), the analysed value beside any field that has since been changed, and a clear "No start time".
// Saving goes through the edit_event RPC, which the database only allows for the event's owner or an admin.
// Sell tickets (paid checkout by card, Stripe): ADMINS ONLY, saved at once on its own (not part of edit_event, which owners use).
// Hidden for everyone else; disabled when the Stripe keys are not set on the server.
function SellTickets({ ev, onChange }) {
  const { isAdmin } = useAuth()
  const [cfg, setCfg] = useState(null)
  const [on, setOn] = useState(ev.sell_tickets === true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (isAdmin) getPayConfig().then(setCfg, () => setCfg({ payments: false })) }, [isAdmin])
  if (!isAdmin || !cfg) return null
  const flip = async (next) => {
    setBusy(true); setError('')
    try { const out = await setSellTickets(ev.id, next); setOn(out.sell_tickets === true); onChange(out.sell_tickets === true) } catch (e) { setError(e.message || 'Could not save') }
    setBusy(false)
  }
  return (
    <div className="mt-2" data-testid="sell-tickets">
      <label className={`flex min-h-[44px] items-center gap-3 rounded-control bg-raised px-3 ${cfg.payments ? '' : 'opacity-50'}`}>
        <input type="checkbox" checked={on} disabled={busy || (!cfg.payments && !on)} onChange={e => flip(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--brand))]" data-testid="sell-tickets-toggle" />
        <CardIcon width="18" height="18" className="text-primary" />
        <span className="flex-1">Sell tickets</span>
        {cfg.mode === 'test' && <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200" data-testid="sell-test-mode">Test</span>}
        {busy && <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-white" aria-label="Saving" />}
      </label>
      {!cfg.payments && <p className="mt-1 text-xs text-gray-400">Stripe keys not set</p>}
      {error && <p className="mt-1 text-xs text-red-400" role="alert">{error}</p>}
    </div>
  )
}

export default function EventEditForm({ ev, onSaved, onCancel, onPatched }) {
  const [people, setPeople] = useState(null)
  useEffect(() => { let live = true; loadPeople(ev.id).then(p => { if (live) setPeople(p) }); return () => { live = false } }, [ev.id])
  if (people === null) return <p className="p-4 text-sm text-gray-400" role="status">Loading…</p>
  return <Form ev={ev} people={people} onSaved={onSaved} onCancel={onCancel} onPatched={onPatched} />
}

export function Form({ ev, people, onSaved, onCancel, onPatched }) {
  const [sell, setSell] = useState(ev.sell_tickets === true)
  const was = useMemo(() => currentLineup(ev, people), [ev, people])
  const analysed = useMemo(() => analysedValues(ev), [ev])
  const [form, setForm] = useState(() => fullFormFromEvent(ev, people))
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reasonErr, setReasonErr] = useState(false) // cancelled / postponed without saying why
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const setDate = (i, k, v) => setForm(f => ({ ...f, dates: f.dates.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }))
  const setTier = (i, k, v) => setForm(f => ({ ...f, tiers: f.tiers.map((t, j) => (j === i ? { ...t, [k]: v } : t)) }))

  async function save(e) {
    e.preventDefault()
    const problems = validateEventForm(form)
    setErrors(problems)
    if (Object.keys(problems).length) return setError('Fix the highlighted fields first.')
    if (reasonMissing(ev, form)) { setReasonErr(true); return setError(`Say why the event is ${form.status}.`) }
    setReasonErr(false)
    const req = editRequest(ev, form, people)
    if (!hasChanges(req)) return onCancel()
    setBusy(true); setError('')
    const { data, error: err } = await supabase.rpc('edit_event', { p_event_id: ev.id, p_patch: req.patch, p_lineup: req.lineup })
    setBusy(false)
    if (err) return setError(/42501|only the event|sign in/i.test(`${err.code} ${err.message}`) ? 'Only the event’s owner or an admin can edit this.' : err.message || 'Could not save')
    onSaved({ ...applySaved(ev, data, req.patch, req.lineup), sell_tickets: sell })
  }

  const field = (key, extra = {}) => (
    <label key={key} className="block text-sm">
      <span className="text-gray-400">{LABEL[key]}{key === 'title' || key === 'event_date' ? ' *' : ''}</span>
      {TYPE[key] === 'textarea'
        ? <textarea value={form[key]} onChange={e => set(key, e.target.value)} rows={4} className={area} />
        : <input type={TYPE[key] || 'text'} value={form[key]} onChange={e => set(key, e.target.value)} inputMode={extra.inputMode} className={`${input} ${errors[key] ? 'ring-2 ring-red-400' : ''}`} aria-invalid={errors[key] ? 'true' : undefined} />}
      {errors[key] && <span className="mt-1 block text-xs text-red-400" role="alert">{errors[key]}</span>}
      {analysed?.fields[key] != null && <Hint analysed={analysed.fields[key]} current={form[key]} onUse={() => set(key, analysed.fields[key])} />}
    </label>
  )
  const listHint = (key, list) => list?.length ? <Hint analysed={textFromNames(list)} current={form[key]} shown={list.join(', ')} onUse={() => set(key, textFromNames(list))} /> : null

  // Sections open by themselves when something in them is invalid (after a failed save) or a cancelled / postponed event has no reason.
  const bad = sectionsWithProblems(errors, reasonErr ? { status_reason: 'Say why' } : {})
  // the RSVP section (with the admin's Sell tickets row) starts open when the event has no outside ticket link
  const sec = (id, title, summary, children) => <FormSection id={id} title={title} summary={summary} problem={bad.has(id)} defaultOpen={sectionStartsOpen(id) || (id === 'rsvp' && !form.ticket_url?.trim())}>{children}</FormSection>

  return (
    <form onSubmit={save} className="space-y-2 p-4" aria-label={`Edit ${eventTitle(ev)}`} data-testid="event-edit-form" noValidate>
      {!analysed && <p className="rounded-control bg-raised p-2 text-xs text-gray-400">No flyer reading was kept for this event, so the fields show what is saved.</p>}
      {sec('title', 'Title', titleSummary(form), field('title'))}
      {sec('when', 'Date & time', whenSummary(form), form.dates.length >= 2 ? (
        <DateRowsEditor rows={form.dates} onChange={setDate} onAdd={() => setForm(f => addDateRow(f))} onRemove={i => setForm(f => removeDateRow(f, i))} error={errors.dates} />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            {field('event_date')}
            <div>{field('start_time')}{form.start_time && <button type="button" onClick={() => set('start_time', '')} className="mt-1 text-xs text-brand underline">No start time</button>}</div>
            <div>{field('end_time')}{form.end_time && <button type="button" onClick={() => set('end_time', '')} className="mt-1 text-xs text-brand underline">No end time</button>}</div>
          </div>
          {!form.start_time && <p className="text-xs text-gray-400">No start time: the card shows the date only.</p>}
          {form.end_date ? field('end_date') : null}
          <button type="button" onClick={() => setForm(f => addDateRow(f))} className="text-xs text-brand underline" data-testid="add-dates">The flyer prints more than one date</button>
        </>
      ))}
      {sec('venue', 'Venue', venueSummary(form), <>
        {field('venue')}
        {field('venue_address')}
        <div className="grid grid-cols-2 gap-2">{field('city')}{field('state')}</div>
      </>)}
      {sec('lineup', 'Lineup', lineupSummary(form), <>
        <label className="block text-sm">
          <span className="text-gray-400">DJs / lineup (one per line)</span>
          <textarea value={form.entertainers} onChange={e => set('entertainers', e.target.value)} rows={4} className={area} />
          {listHint('entertainers', analysed?.entertainers)}
        </label>
        <label className="block text-sm">
          <span className="text-gray-400">Promoters (one per line)</span>
          <textarea value={form.promoters} onChange={e => set('promoters', e.target.value)} rows={2} className={area} />
          {listHint('promoters', analysed?.promoters)}
        </label>
      </>)}
      {sec('tickets', 'Tickets', ticketsSummary(form), <>
        {field('ticket_url')}
        <fieldset className="min-w-0 text-sm" data-testid="tier-editor">
          <legend className="flex items-center gap-1.5 text-gray-400"><TicketIcon width="16" height="16" />Ticket tiers</legend>
          {form.tiers.map((t, i) => (
            <div key={t.id || `row${i}`} className="mt-2 rounded-control bg-raised/60 p-2 ring-1 ring-white/10" data-testid="tier-row">
              <div className="flex gap-2">
                <input aria-label={`Tier ${i + 1} name`} value={t.name} onChange={e => setTier(i, 'name', e.target.value)} maxLength={200} placeholder="Name" className="min-h-[44px] min-w-0 flex-1 rounded-control bg-raised px-3 text-base" data-testid="tier-name" />
                <span className="relative w-24 shrink-0">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true">$</span>
                  <input aria-label={`Tier ${i + 1} price`} type="number" inputMode="decimal" min="0" step="any" value={t.price ?? ''} onChange={e => setTier(i, 'price', e.target.value)} placeholder="—" className="min-h-[44px] w-full rounded-control bg-raised pl-6 pr-2 text-base" data-testid="tier-price" />
                </span>
              </div>
              <div className="mt-2 flex items-center gap-1">
                <input aria-label={`Tier ${i + 1} fine print`} value={t.notes || ''} onChange={e => setTier(i, 'notes', e.target.value)} maxLength={TIER_NOTES_MAX} placeholder="Fine print" className="min-h-[40px] min-w-0 flex-1 rounded-control bg-raised px-3 text-sm text-gray-300" data-testid="tier-notes" />
                <button type="button" aria-label={`Move tier ${i + 1} up`} disabled={i === 0} onClick={() => setForm(f => ({ ...f, tiers: moveTier(f.tiers, i, -1) }))} className="touch rounded-control px-2 text-gray-300 disabled:opacity-25">↑</button>
                <button type="button" aria-label={`Move tier ${i + 1} down`} disabled={i === form.tiers.length - 1} onClick={() => setForm(f => ({ ...f, tiers: moveTier(f.tiers, i, 1) }))} className="touch rounded-control px-2 text-gray-300 disabled:opacity-25">↓</button>
                <button type="button" aria-label={`Remove tier ${i + 1}`} onClick={() => setForm(f => ({ ...f, tiers: f.tiers.filter((_, j) => j !== i) }))} className="touch rounded-control px-2 text-red-300">✕</button>
              </div>
            </div>
          ))}
          {errors.tiers && <span className="mt-1 block text-xs text-red-400" role="alert">{errors.tiers}</span>}
          {form.tiers.length < TIER_MAX && (
            <button type="button" onClick={() => setForm(f => ({ ...f, tiers: [...f.tiers, newTierRow()] }))} aria-label="Add a ticket tier" data-testid="tier-add"
              className="mt-2 inline-flex min-h-[40px] items-center gap-1 rounded-full px-3 text-brand ring-1 ring-brand/40"><PlusIcon width="16" height="16" /><TicketIcon width="18" height="18" /></button>
          )}
        </fieldset>
      </>)}
      {sec('rsvp', 'RSVP', rsvpSummary(form),
        <fieldset className="text-sm" data-testid="rsvp-fields">
          <legend className="sr-only">RSVP</legend>
          <label className="mt-1 flex min-h-[44px] items-center gap-3 rounded-control bg-raised px-3">
            <input type="checkbox" checked={!!form.rsvp_enabled} onChange={e => set('rsvp_enabled', e.target.checked)} className="h-5 w-5 accent-[hsl(var(--brand))]" data-testid="rsvp-enabled" />
            <span>Take RSVPs on the event page</span>
          </label>
          {!form.ticket_url?.trim() && <SellTickets ev={ev} onChange={(v) => { setSell(v); if (v) set('rsvp_enabled', true); onPatched?.({ ...ev, sell_tickets: v }) }} />}
          {form.rsvp_enabled && (
            <label className="mt-2 block">
              <span className="text-gray-400">Limit (optional, guests in all)</span>
              <input type="number" inputMode="numeric" min="1" step="1" value={form.rsvp_capacity} onChange={e => set('rsvp_capacity', e.target.value)} placeholder="No limit" className={`${input} ${errors.rsvp_capacity ? 'ring-2 ring-red-400' : ''}`} data-testid="rsvp-capacity" aria-invalid={errors.rsvp_capacity ? 'true' : undefined} />
              {errors.rsvp_capacity && <span className="mt-1 block text-xs text-red-400" role="alert">{errors.rsvp_capacity}</span>}
            </label>
          )}
          {form.rsvp_enabled && (
            <label className="mt-2 block">
              <span className="text-gray-400">Perk for reservation holders (optional, paid at the door)</span>
              <input value={form.rsvp_perk} onChange={e => set('rsvp_perk', e.target.value)} maxLength={120} placeholder="e.g. $5 off at the door" className={`${input} ${errors.rsvp_perk ? 'ring-2 ring-red-400' : ''}`} data-testid="rsvp-perk" aria-invalid={errors.rsvp_perk ? 'true' : undefined} />
              {errors.rsvp_perk && <span className="mt-1 block text-xs text-red-400" role="alert">{errors.rsvp_perk}</span>}
            </label>
          )}
          {form.rsvp_enabled && form.ticket_url?.trim() && <p className="mt-1 text-xs text-gray-400">This event has a ticket link, so the Reserve button stays hidden. Clear the link to show it.</p>}
        </fieldset>)}
      {sec('details', 'Details', detailsSummary(form), <>
        <div className="grid grid-cols-2 gap-2">{field('age_restriction')}{field('dress_code')}</div>
        {field('category')}
        {field('description')}
      </>)}
      {sec('status', 'Status', statusSummaryWithVisibility(statusSummary(form), ev), <>
        <fieldset className="text-sm">
          <legend className="sr-only">Status</legend>
          <div className="mt-1 flex gap-2">
            {STATUS_CHOICES.map(s => (
              <button key={s.value} type="button" onClick={() => set('status', s.value)} aria-pressed={form.status === s.value}
                className={`touch flex-1 rounded-control px-3 ${form.status === s.value ? 'bg-brand text-brand-fg font-semibold' : 'bg-raised'}`}>{s.label}</button>
            ))}
          </div>
        </fieldset>
        {(form.status === 'cancelled' || form.status === 'postponed') && (
          <label className="block text-sm">
            <span className="text-gray-400">Why is it {form.status}? * (shown with the banner and sent to people who saved it)</span>
            <textarea value={form.status_reason || ''} onChange={e => { set('status_reason', e.target.value); setReasonErr(false) }} rows={2} className={area} />
          </label>
        )}
        <AdminVisibility ev={ev} onChanged={(next) => onPatched?.(next)} />
      </>)}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <div className="flex gap-2 pt-1">
        <button type="submit" disabled={busy} className="flex-1 min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60">{busy ? 'Saving…' : 'Save changes'}</button>
        <button type="button" onClick={onCancel} className="min-h-[48px] rounded-control bg-raised px-4">Cancel</button>
      </div>
    </form>
  )
}
