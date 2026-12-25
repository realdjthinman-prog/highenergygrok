import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useUpdateHold } from '../lib/useUpdateHold'
import { supabase } from '../lib/supabase'
import { completeWithKnownVenues, completeness, parseAddress } from '../lib/venueAddress'
import { CalendarIcon, CloseIcon, FilterIcon, FlagIcon, ImageIcon, MapPinIcon, MusicIcon, NoteIcon, PencilIcon, TagIcon, TicketIcon, UsersIcon } from './Icons'
import TicketsBody, { useSellTickets } from './EditTickets'
import ReserveDefault from './ReserveDefault'
import { DEFAULT_SPOTS } from '../lib/reserveDefault'
import FloatSheet from './FloatSheet'
import { InlineContext, Row, Section, SheetHead } from './EditUi'
import FloatingActions from './FloatingActions'
import { FORM_GRID, FORM_MAIN, FORM_MEDIA } from '../lib/formLayout'
import { FlyerSays, TableReservations } from './TicketsNotes'
import { DescriptionSheet, DetailsSheet, LineupSheet, PromoterSheet, StatusSheet, TiersSheet, TitleSheet, VenueSheet, WhenSheet } from './EditSheets'
import { entertainmentSummary, firstProblemRow, moreSummary, rowsWithProblems, summaries, ticketMode, ticketsSectionSummary } from '../lib/editRows'
import { SECTION_OF_ROW, accuracyOf, openSections, sectionMarked } from '../lib/editAccuracy'
import { sectionStartsOpen } from '../lib/formSections'
import { namesFromText, newTierRow } from '../lib/myEvents'
import { dropAutoFreeRsvp, hasTier, isBlankNewTier, pruneBlankTiers, withFreeRsvp } from '../lib/tiers'
import { hasTierQuantities, loadEditTierQuantities } from '../lib/editTierQuantities'
import { buildLineupMap } from '../lib/lineup'
import { statusSummaryWithVisibility } from '../lib/eventVisibility'
import { calmTitle, eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { useCategoryMeta } from './CategoryPicker'
import {
  STATUS_CHOICES, analysedValues, applySaved, editRequest, fullFormFromEvent, hasChanges, reasonMissing, validateEventForm,
} from '../lib/myEvents'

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

// The app-like editor for every owner / admin edit of an event. A flyer header, then the same six accordion sections as Create, in the same order (Title, Date & time,
// Venue, Lineup, Tickets, Details); the short ones (title, date & time, venue) are typed straight into their section. A section whose fields were read with high accuracy starts collapsed and shows one line; one with a doubtful field
// starts open with a subtle amber dot on exactly the rows to check (see lib/editAccuracy.js). A row opens a focused sheet that floats over
// the screen with just that field's controls. Same fields as before, pre-filled from what is saved, the analysed value beside any field
// that has since been changed, a clear "No start time". The form state lives here, so a closed sheet loses nothing.
// Nothing is written until the round check button, which only appears once something changed; it saves only the changed fields through
// the edit_event RPC, which the database only allows for the event's owner or an admin.
//
// Tickets: "how are tickets sold" (Link / Sell here / Prices) is DERIVED from what is stored (sell_tickets, ticket_url), so no new field is
// saved. Reservations (rsvp_enabled / rsvp_capacity / rsvp_perk) are independent of it. Sell here is ADMINS ONLY, saved at once on its own
// (not part of edit_event, which owners use), disabled when the Stripe keys are not set on the server.

// Short fields typed straight into their section (title, date & time, venue): the sheet's own controls, without the sheet.
const INLINE = new Set(['title', 'when', 'venue'])
const Inline = ({ children, hint }) => (
  <InlineContext.Provider value><div className="px-3.5 py-3">{children}{hint ? <p className="mt-2 px-1 text-xs text-amber-300/80">{hint}</p> : null}</div></InlineContext.Provider>
)

// extras: more rows the screen that hosts the editor adds ([{ id, icon, label, value, render() }]): Flyers and Guests on the event page.
export default function EventEditForm({ ev, onSaved, onCancel, onPatched, extras, initialRow = '' }) {
  const [people, setPeople] = useState(null)
  // The per-tier quantities, loaded the same way from every entry point (the feed / ☰ row is public and has none after step 12).
  const [qtyEv, setQtyEv] = useState(() => (hasTierQuantities(ev) ? ev : null))
  useEffect(() => { let live = true; loadPeople(ev.id).then(p => { if (live) setPeople(p) }); return () => { live = false } }, [ev.id])
  useEffect(() => {
    if (hasTierQuantities(ev)) { setQtyEv(ev); return }
    let live = true
    loadEditTierQuantities(ev).then(e => { if (live) setQtyEv(e) }, () => { if (live) setQtyEv(ev) })
    return () => { live = false }
  }, [ev])
  if (people === null || qtyEv === null || qtyEv.id !== ev.id) return <p className="p-4 text-sm text-gray-400" role="status">Loading…</p>
  return <Form ev={qtyEv} people={people} onSaved={onSaved} onCancel={onCancel} onPatched={onPatched} extras={extras} initialRow={initialRow} />
}

export function Form({ ev, people, onSaved, onCancel, onPatched, extras = [], initialRow = '' }) {
  const analysed = useMemo(() => analysedValues(ev), [ev])
  const accuracy = useMemo(() => accuracyOf(ev), [ev])
  // Edit matches Create: quiet app updates wait while an edit form is open, and apply once it is saved or closed.
  useUpdateHold(true)
  const [form, setForm] = useState(() => fullFormFromEvent(ev, people))
  const first = useRef(JSON.stringify(form)) // the form as opened: anything different from it counts as a change, even one that would not save (an emptied title)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reasonErr, setReasonErr] = useState(false) // cancelled / postponed without saying why
  const [openRow, setOpenRow] = useState(() => (initialRow && !INLINE.has(initialRow) && initialRow !== 'where' ? initialRow : null))
  const [confirmClose, setConfirmClose] = useState(false)
  const [reviewed, setReviewed] = useState(() => new Set())   // rows the person has opened since: their amber mark goes away
  // The same sections start open as on Create (Lineup and Tickets); any other one opens when a field in it is marked.
  const [open, setOpen] = useState(() => { const o = openSections({ marks: accuracy.marks }); return { ...o, title: o.title || initialRow === 'title', when: o.when || initialRow === 'when', where: o.where || initialRow === 'where' || initialRow === 'venue', lineup: o.lineup || sectionStartsOpen('lineup'), tickets: o.tickets || sectionStartsOpen('tickets') || initialRow === 'tickets' } })
  const [picked, setPicked] = useState(null)
  // Sell is only CHOSEN here; the call goes out on Save (sell.commit), after the tiers are saved, and never with zero tiers.
  const sell = useSellTickets(ev, (v) => {
    onPatched?.({ ...ev, sell_tickets: v, ...(v ? { rsvp_enabled: true } : {}) })
  }, (v) => {
    // Sell tickets on opens booking (database trigger 09_sell_opens_booking does the same on save): show it in the form now, so the
    // check button saves nothing stale. Sell off leaves booking as it is.
    // An outside ticket link hides in-app booking for guests (rsvpOffered), so it is cleared in the form, as picking "Sell or Reserve" does;
    // it is saved with the check button.
    // Sell ON starts the tier list with a $0 Free RSVP tier (same as Create); Sell OFF takes back only the one Sell added and the host never touched.
    // An event that LOADED with Sell on and no free tier is left alone (the card offers "Add Free RSVP tier").
    if (v && !sell.on) setForm(f => ({ ...f, tiers: withFreeRsvp(f.tiers, { auto: true }) }))
    else if (!v && sell.on) setForm(f => ({ ...f, tiers: dropAutoFreeRsvp(f.tiers) }))
    if (v) setForm(f => {
      const clearLink = String(f.ticket_url ?? '').trim() !== ''
      if (f.rsvp_enabled === true && !clearLink) return f
      return { ...f, rsvp_enabled: true, ...(clearLink ? { ticket_url: '' } : {}) }
    })
  })
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const catMeta = useCategoryMeta()   // genres / holidays / themes save only once the categories SQL is applied
  const catOpts = { categories: catMeta.on }
  const setDate = (i, k, v) => setForm(f => ({ ...f, dates: f.dates.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }))
  const setTier = (i, k, v) => setForm(f => ({ ...f, tiers: f.tiers.map((t, j) => (j === i ? { ...t, [k]: v } : t)) }))
  // Closing the tiers sheet drops tiers that were added and left empty (they would only block saving).
  const closeSheet = useCallback(() => setOpenRow(r => { if (r) setReviewed(x => new Set(x).add(r)); if (r === 'tiers') setForm(f => ({ ...f, tiers: pruneBlankTiers(f.tiers) })); return null }), [])
  // One blank tier, then the tiers sheet: what choosing Sell and the add-tier row do.
  const openNewTier = () => { setForm(f => (f.tiers.some(isBlankNewTier) ? f : { ...f, tiers: [...f.tiers, newTierRow()] })); setOpenRow('tiers') }
  const toggle = (id) => setOpen(o => ({ ...o, [id]: !o[id] }))

  // Sell on with no tier: the tier row turns red ("Add a tier to sell").
  const sellNoTier = sell.isAdmin && sell.on && !hasTier(form.tiers)
  // Loaded with Sell already on (an existing event like that): warn only, Save and OK stay usable so other edits save (user, 2026-12-12).
  const sellLoadedOn = ev.sell_tickets === true
  // Sell newly turned on in this edit with zero tiers: Save and OK are locked.
  const sellBlocked = sellNoTier && !sellLoadedOn
  const dirty = useMemo(() => { if (sell.dirty || JSON.stringify(form) !== first.current) return true; try { return hasChanges(editRequest(ev, form, people, catOpts)) } catch { return true } }, [ev, form, people, sell.dirty, catMeta.on]) // eslint-disable-line react-hooks/exhaustive-deps
  const bad = useMemo(() => rowsWithProblems(errors, reasonErr ? { status_reason: 'Say why' } : {}), [errors, reasonErr])
  const marks = useMemo(() => Object.fromEntries(Object.entries(accuracy.marks).filter(([r]) => !reviewed.has(r))), [accuracy, reviewed])
  const mode = ticketMode({ sell: sell.on, ticket_url: form.ticket_url, picked, reserve: form.rsvp_enabled === true })
  // Tickets with NO outside ticket link: the same RSVP / Sell card as Create (ReserveDefault). The tiles start on the event's own state:
  // Sell when card checkout is on; RSVP when reservations are on with "Reserve, pay on use"; RSVP with 30 spots when neither is on
  // (e.g. an older event with rsvp_enabled but no pay-at-door reserve). The card only changes the form; the check button saves it
  // through edit_event (rsvp_enabled, reserve_pay_later, rsvp_capacity). Sell tickets itself stays the admin-only sell call.
  const [cardDone, setCardDone] = useState(false)
  const [cardChoice, setCardChoice] = useState(null)   // 'rsvp' | 'sell' once a tile is tapped
  const [cardSpots, setCardSpots] = useState(null)
  const cardLink = !!String(form.ticket_url ?? '').trim() || picked === 'link' || picked === 'prices'
  const reserveOn = form.rsvp_enabled === true && form.reserve_pay_later === true
  const cardSell = cardChoice ? cardChoice === 'sell' : sell.on
  const cardSpotsValue = cardSpots ?? (reserveOn || sell.on ? (form.rsvp_capacity ?? '') : (form.rsvp_capacity || DEFAULT_SPOTS))
  const sellNote = !sell.isAdmin ? 'Admin sets this up' : sell.cfg && !sell.cfg.payments ? 'Stripe keys not set' : ''
  const applyCard = (wantSell, spots) => {
    if (wantSell) {
      if (sell.isAdmin && sell.cfg?.payments && !sell.on) sell.flip(true)
      if (!form.rsvp_enabled) set('rsvp_enabled', true)
      return
    }
    if (sell.on && sell.isAdmin) sell.flip(false)
    setForm(f => ({ ...f, rsvp_enabled: true, reserve_pay_later: true, rsvp_capacity: spots }))
  }
  // Three ways (tix-01): Link (outside site, no reservations) / Sell or Reserve (booking here: rsvp_enabled on, tiers + per-tier discount,
  // "Reserve · pay on use"; admins also get the card-checkout switch) / Prices (display only, "from $XX"). Link and Sell or Reserve never
  // coexist: Sell or Reserve clears the outside link (saved with the check); Link or Prices turn booking off. Sell tickets itself is saved
  // at once by the admin-only call; an admin picking Sell or Reserve on a Stripe-ready site switches it on, as before.
  const pickMode = (m) => {
    if (m === 'sell') {
      if (sell.isAdmin && sell.cfg?.payments && !sell.on) { sell.flip(true); if (!hasTier(form.tiers)) setForm(f => (f.tiers.some(isBlankNewTier) ? f : { ...f, tiers: [...f.tiers, newTierRow()] })) }
      if (form.ticket_url) set('ticket_url', '')
      if (!form.rsvp_enabled) set('rsvp_enabled', true)
      setPicked('sell')
      return
    }
    if (sell.on) sell.flip(false)
    if (form.rsvp_enabled) set('rsvp_enabled', false)
    setPicked(m)
    if (m === 'prices' && form.ticket_url) set('ticket_url', '')
  }

  async function save(e) {
    e?.preventDefault?.()
    const problems = validateEventForm({ ...form, want_sell: sell.isAdmin && sell.on, sell_loaded_on: sellLoadedOn })
    setErrors(problems)
    const noReason = !Object.keys(problems).length && reasonMissing(ev, form)
    if (Object.keys(problems).length || noReason) {
      setReasonErr(noReason)
      setError(noReason ? `Say why the event is ${form.status}.` : 'Fix the highlighted fields first.')
      const rows = rowsWithProblems(problems, noReason ? { status_reason: 'Say why' } : {})
      setOpen(o => { const n = openSections({ problems: rows }); return Object.fromEntries(Object.keys(o).map(k => [k, o[k] || n[k]])) })
      const first1 = firstProblemRow(rows)
      setOpenRow(sheets[first1] && !INLINE.has(first1) ? first1 : null)
      return
    }
    setReasonErr(false)
    const req = editRequest(ev, form, people, catOpts)
    // Venue address: fold the City / State fields into the saved address, and fill gaps from known venues.
    // A fuller saved address is never replaced by a shorter one.
    try {
      const venueTouched = ['venue', 'venue_address', 'city', 'state'].some(k => k in req.patch) || ['venue', 'venue_address', 'city', 'state'].some(k => String(form?.[k] ?? '') !== String(ev?.[k] ?? ''))
      const current = 'venue_address' in req.patch ? req.patch.venue_address : ev.venue_address
      const done = await completeWithKnownVenues(supabase, {
        venue: 'venue' in req.patch ? req.patch.venue : (form?.venue ?? ev.venue),
        venue_address: current,
        city: form?.city || '',
        state: form?.state || '',
      })
      let nextAddr = done.changed && done.venue_address ? done.venue_address : current
      const prev = parseAddress(ev.venue_address)
      const nextP = parseAddress(nextAddr)
      const shortened = completeness(nextP) < completeness(prev) && String(ev.venue_address || '').toLowerCase().includes(String(nextAddr || '').toLowerCase().split(',')[0])
      if (shortened) nextAddr = ev.venue_address
      if (nextAddr && nextAddr !== (ev.venue_address || null) && (venueTouched || done.changed)) req.patch.venue_address = nextAddr
      if (shortened && 'venue_address' in req.patch) req.patch.venue_address = ev.venue_address
    } catch { /* keep the address as entered */ }
    if (!hasChanges(req) && !sell.dirty) return onCancel()
    setBusy(true); setError('')
    let data = null
    if (hasChanges(req)) {
      const res = await supabase.rpc('edit_event', { p_event_id: ev.id, p_patch: req.patch, p_lineup: req.lineup })
      if (res.error) {
        setBusy(false)
        const err = res.error
        return setError(/42501|only the event|sign in/i.test(`${err.code} ${err.message}`) ? 'Only the event’s owner or an admin can edit this.' : err.message || 'Could not save')
      }
      data = res.data
    }
    // Sell tickets goes out only now, after the tiers are saved (and only with at least one tier: Save is locked otherwise).
    let committed = null
    if (sell.dirty) {
      committed = await sell.commit()
      if (committed === null) { setBusy(false); return setError('Saved, but Sell tickets did not switch. Try Save again.') }
    }
    setBusy(false)
    // Booking switched off turns Sell tickets off (trigger 09): the saved row is the truth, not the switch as it was when the editor opened.
    const savedSell = committed !== null ? committed : data && typeof data === 'object' && 'sell_tickets' in data ? data.sell_tickets === true : sell.on
    onSaved({ ...applySaved(ev, data, req.patch, req.lineup), sell_tickets: savedSell })
  }
  const requestClose = useCallback(() => { if (dirty && !busy) setConfirmClose(true); else onCancel() }, [dirty, busy, onCancel])
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !openRow && !confirmClose) requestClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose, openRow, confirmClose])

  const sum = summaries(form)
  const title = eventTitle({ ...ev, title: form.title }) || 'Untitled'
  const thumb = ev.flyer_url ? flyerSrc(ev.flyer_url, { w: 320 }) : ''
  const hintFor = (id) => (marks[id] === 'year' ? 'Year not printed' : marks[id] === 'review' ? 'Check the date' : '')
  const row = (id, icon, label, value, extra = {}) => (
    <Row key={id} testid={`row-${id}`} icon={icon} label={label} value={value} muted={/^(Not set|None listed|Off)$/.test(value)} problem={bad.has(id)} check={!!marks[id]} hint={hintFor(id)} onClick={() => setOpenRow(id)} {...extra} />
  )
  const secBad = (id) => [...bad].some(r => (SECTION_OF_ROW[r] || 'details') === id)
  const djs = namesFromText(form.entertainers)

  const sheets = {
    title: <TitleSheet {...{ form, set, errors, analysed }} />,
    when: <WhenSheet {...{ form, set, setForm, setDate, errors, analysed }} />,
    venue: <VenueSheet {...{ form, set, errors, analysed }} />,
    promoter: <PromoterSheet {...{ form, set, analysed }} />,
    lineup: <LineupSheet {...{ form, set, analysed }} />,
    tiers: (close) => <TiersSheet {...{ form, setForm, setTier, errors }} onDone={close} eventDate={form.event_date} />,
    description: <DescriptionSheet {...{ form, set, analysed }} />,
    details: <DetailsSheet {...{ form, set, errors, analysed, ev }} />,
    status: <StatusSheet {...{ form, set, errors, reasonErr, clearReasonErr: () => setReasonErr(false), ev, onPatched }} />,
  }
  const extra = (id) => extras.find(x => x.id === id)
  const statusLabel = STATUS_CHOICES.find(s => s.value === form.status)?.label || 'On'

  return (
    <form onSubmit={save} className={`relative px-3 pb-24 pt-3 lg:px-8 lg:pt-8 ${FORM_GRID}`} aria-label={`Edit ${eventTitle(ev)}`} data-testid="event-edit-form" noValidate>
      {/* header: the flyer and the title (rename it in Title), close */}
      <div className={`flex items-center gap-3.5 px-1 pb-4 pt-1 lg:flex-col lg:items-start lg:gap-4 lg:px-0 ${FORM_MEDIA}`}>
        {thumb ? <img src={thumb} alt="" className="h-[88px] w-[66px] shrink-0 rounded-xl object-cover ring-1 ring-white/15 lg:h-auto lg:w-full lg:max-w-[22rem] lg:rounded-2xl" /> : <span className="flex h-[88px] w-[66px] shrink-0 items-center justify-center rounded-xl bg-white/10 text-brand"><ImageIcon width="24" height="24" /></span>}
        <div className="min-w-0 flex-1">
          <h2 className={`m-0 line-clamp-3 font-display text-xl font-bold uppercase leading-tight tracking-wide ${bad.has('title') ? 'text-red-300' : 'text-white'}`} data-testid="edit-title">{title}</h2>
          {form.status !== 'active' && <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${form.status === 'cancelled' ? 'bg-red-400/20 text-red-300' : 'bg-amber-400/20 text-amber-200'}`}>{statusLabel}</span>}
        </div>
        <button type="button" onClick={requestClose} aria-label="Close" data-testid="edit-close" className="flex h-11 w-11 shrink-0 items-center justify-center self-start rounded-full lg:fixed lg:right-8 lg:top-6 lg:z-10 bg-white/10 text-white/70"><CloseIcon width="19" height="19" /></button>
      </div>

      <div className={`space-y-3 ${FORM_MAIN}`}>
        {/* The same six sections, in the same order, as Create. Short fields are typed straight into the section; longer ones keep their sheet. */}
        <Section id="title" icon={PencilIcon} title="Title" summary={sum.title} open={!!open.title} onToggle={() => toggle('title')} marked={sectionMarked(marks, 'title')} problem={secBad('title')}>
          <Inline>{sheets.title}</Inline>
        </Section>
        <Section id="when" icon={CalendarIcon} title="Date & time" summary={sum.when} open={!!open.when} onToggle={() => toggle('when')} marked={sectionMarked(marks, 'when')} problem={secBad('when')}>
          <Inline hint={hintFor('when')}>{sheets.when}</Inline>
        </Section>
        <Section id="venue" icon={MapPinIcon} title="Venue" summary={sum.venue} open={!!open.venue} onToggle={() => toggle('venue')} marked={sectionMarked(marks, 'venue')} problem={secBad('venue')}>
          <Inline>{sheets.venue}</Inline>
        </Section>

        <Section id="lineup" icon={MusicIcon} title="Lineup" summary={entertainmentSummary(form)} open={!!open.lineup} onToggle={() => toggle('lineup')} marked={sectionMarked(marks, 'lineup')} problem={secBad('lineup')}>
          {row('promoter', UsersIcon, 'Main promoter', namesFromText(form.promoters).join(', ') || 'Not set')}
          {row('lineup', MusicIcon, 'Lineup', djs.length ? `${djs.length} on the lineup` : 'Not set')}
          {djs.length > 0 && (
            <ul className="flex flex-wrap gap-2 px-3.5 py-3" aria-label="Lineup">
              {djs.slice(0, 8).map(n => <li key={n} className="max-w-full truncate rounded-full bg-white/10 px-3.5 py-1.5 text-sm text-white">{n}</li>)}
              {djs.length > 8 && <li className="rounded-full px-2 py-1.5 text-sm text-white/45">+{djs.length - 8}</li>}
            </ul>
          )}
        </Section>

        <Section id="tickets" icon={TicketIcon} title="Tickets" summary={ticketsSectionSummary(form, { mode })} open={!!open.tickets} onToggle={() => toggle('tickets')} marked={sectionMarked(marks, 'tickets')} problem={secBad('tickets') || sellNoTier}>
          {String(ev.ticket_price_raw ?? '').trim() && <div className="px-3.5 py-3"><FlyerSays value={ev.ticket_price_raw} /></div>}
          {!cardLink ? (
            <ReserveDefault tiers={form.tiers} spots={cardSpotsValue} setSpots={v => setCardSpots(v)} sell={cardSell} setSell={v => { setCardChoice(v ? 'sell' : 'rsvp'); sell.flip(v) }} onAddTier={openNewTier} onAddFree={() => setForm(f => ({ ...f, tiers: withFreeRsvp(f.tiers) }))} softSell={sellLoadedOn}
              canSell={sell.ready && sell.cfg?.payments === true} sellNote={sellNote} done={cardDone}
              onOk={() => { if (!cardDone) applyCard(cardSell, cardSpotsValue); setCardDone(d => !d) }}
              onTiers={() => setOpenRow('tiers')} onLink={() => pickMode('link')} />
          ) : <TicketsBody form={form} set={set} errors={errors} mode={mode} onMode={pickMode} sell={sell} marks={marks} openTiers={() => setOpenRow('tiers')} readLink={!!ev.ticket_url} analysed={analysed} readTiers={Array.isArray(ev.primary_extracted?.ai?.ticket_pricing_tiers) && ev.primary_extracted.ai.ticket_pricing_tiers.length > 0} />}
          {/* pass links sit with the tickets: one shareable link with N spots and a locked price */}
          {extra('passes') && row('passes', extra('passes').icon, extra('passes').label, extra('passes').value, { muted: false })}
          {ev.table_reservation_info && (ev.table_reservation_info.text || ev.table_reservation_info.contact || ev.table_reservation_info.url) && <div className="px-3.5 py-3"><TableReservations info={ev.table_reservation_info} /></div>}
        </Section>

        <Section id="details" icon={FilterIcon} title="Details" summary={moreSummary(form)} open={!!open.details} onToggle={() => toggle('details')} problem={secBad('details')}>
          {row('description', NoteIcon, 'Description', sum.description)}
          {row('details', FilterIcon, 'Age, dress, category', sum.details)}
          {row('status', FlagIcon, 'Status', statusSummaryWithVisibility(statusLabel, ev), { muted: false })}
          {extras.filter(x => x.id !== 'passes').map(x => row(x.id, x.icon, x.label, x.value, { muted: false }))}
        </Section>
      </div>

      {error && <p className="mt-3 px-2 text-sm text-red-400 lg:col-start-2" role="alert">{error}</p>}

      {/* the only save: the round check, shown once something changed (the same button, same place as Create's) */}
      {dirty && (sellBlocked
        ? <FloatingActions blocked onClick={openNewTier} label="Save changes. Add a ticket tier first" testid="edit-save" />
        : <FloatingActions type="submit" busy={busy} label="Save changes" testid="edit-save" />)}

      {openRow && (sheets[openRow] || extra(openRow)) && (
        <FloatSheet label={extra(openRow)?.label || openRow} onClose={closeSheet} testid={`edit-sheet-${openRow}`}>
          {sheets[openRow] || <><SheetHead icon={extra(openRow).icon}>{extra(openRow).label}</SheetHead>{extra(openRow).render()}</>}
        </FloatSheet>
      )}
      {confirmClose && (
        <FloatSheet label="Discard changes?" onClose={() => setConfirmClose(false)} testid="edit-discard" scroll={false}>
          {(close) => (
            <div className="pb-1 text-center">
              <p className="m-0 mb-4 font-display text-lg font-semibold text-white">Discard changes?</p>
              <div className="flex gap-2">
                <button type="button" onClick={close} className="min-h-[52px] flex-1 rounded-2xl bg-white/10 text-white">Keep editing</button>
                <button type="button" onClick={onCancel} data-testid="edit-discard-confirm" className="min-h-[52px] flex-1 rounded-2xl bg-red-400/20 font-semibold text-red-300">Discard</button>
              </div>
            </div>
          )}
        </FloatSheet>
      )}
    </form>
  )
}
