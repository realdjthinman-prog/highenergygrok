import { useEffect, useRef, useState } from 'react'
import { CalendarIcon, CalendarPlusIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, ClockIcon, CloseIcon, FilterIcon, FlagIcon, MapPinIcon, MoreIcon, MusicIcon, NoteIcon, PencilIcon, PlusIcon, TicketIcon, TrashIcon, UsersIcon, ZapIcon } from './Icons'
import { Chip, ErrorText, PickTile, SheetHead, bad, fieldCls } from './EditUi'
import { formatDay, formatTime } from '../lib/eventTime'
import AdminVisibility from './AdminVisibility'
import { STATUS_CHOICES, addDateRow, moveTier, namesFromText, newTierRow, removeDateRow, textFromNames } from '../lib/myEvents'
import { SELL_NEEDS_TIER, TIER_MAX, TIER_NOTES_MAX, tierDisplayName } from '../lib/tiers'
import { useAuth } from '../lib/auth'
import PackagePanel from './PackagePanel'
import CategoryPicker from './CategoryPicker'

// The focused sheets of the app-like Edit screen. Each one holds ONLY its section's controls and writes straight into the one form
// state the screen owns (nothing is saved until the check button). Same fields, same validation messages as the old stacked form.

const dayText = (d) => { try { return formatDay(d) } catch { return d } }
const timeText = (t) => { try { return formatTime(t) } catch { return t } }

// "Read from the flyer: X" with a one-tap "Use this" (only when it differs from what is in the form).
export function Hint({ analysed, current, onUse, shown }) {
  const a = String(analysed ?? '').trim()
  if (!a || a === String(current ?? '').trim()) return null
  const text = shown ?? (a.length > 140 ? `${a.slice(0, 140)}…` : a)
  return (
    <button type="button" onClick={onUse} data-testid="analysed-hint" className="mt-2 flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-xs text-white/60 ring-1 ring-brand/35">
      <ZapIcon width="15" height="15" className="shrink-0 text-brand" />
      <span className="min-w-0 flex-1 break-words">Read from the flyer: <span className="text-white/90">{text}</span></span>
      <span className="shrink-0 font-semibold text-brand">Use this</span>
    </button>
  )
}

export function TitleSheet({ form, set, errors, analysed }) {
  return (
    <>
      <SheetHead icon={PencilIcon}>Title</SheetHead>
      <input value={form.title} onChange={e => set('title', e.target.value)} aria-label="Title" aria-invalid={errors.title ? 'true' : undefined} className={`${fieldCls} text-lg font-semibold ${errors.title ? bad : ''}`} />
      <ErrorText>{errors.title}</ErrorText>
      {analysed?.fields.title != null && <Hint analysed={analysed.fields.title} current={form.title} onUse={() => set('title', analysed.fields.title)} />}
    </>
  )
}

export function WhenSheet({ form, set, setForm, setDate, errors, analysed }) {
  const multi = form.dates.length >= 2
  return (
    <>
      <SheetHead icon={CalendarIcon}>Date & time</SheetHead>
      {multi ? (
        <div data-testid="dates-list">
          {form.dates.map((r, i) => (
            <div key={i} className="mb-3 rounded-3xl bg-white/[0.05] p-2.5 ring-1 ring-white/10" data-testid="date-row">
              <div className="grid grid-cols-2 gap-2">
                <PickTile wide icon={CalendarIcon} type="date" value={r.date} shown={dayText(r.date)} ariaLabel={`Date ${i + 1}`} onChange={v => setDate(i, 'date', v)} invalid={!!errors.dates} />
                <PickTile icon={ClockIcon} type="time" value={r.start_time} shown={timeText(r.start_time)} label="Starts" ariaLabel={`Date ${i + 1} starts`} onChange={v => setDate(i, 'start_time', v)} onClear={() => setDate(i, 'start_time', '')} />
                <PickTile icon={ClockIcon} type="time" value={r.end_time} shown={timeText(r.end_time)} label="Ends" ariaLabel={`Date ${i + 1} ends`} onChange={v => setDate(i, 'end_time', v)} onClear={() => setDate(i, 'end_time', '')} />
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input aria-label={`Date ${i + 1} label`} value={r.label} onChange={e => setDate(i, 'label', e.target.value)} placeholder="Label as printed (optional)" className={`${fieldCls} min-h-[44px] text-sm`} />
                <button type="button" aria-label={`Remove date ${i + 1}`} onClick={() => setForm(f => removeDateRow(f, i))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-red-300"><TrashIcon width="18" height="18" /></button>
              </div>
            </div>
          ))}
          <ErrorText>{errors.dates}</ErrorText>
          <button type="button" onClick={() => setForm(f => addDateRow(f))} aria-label="Add a date" className="mt-1 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl text-brand ring-1 ring-dashed ring-brand/40"><PlusIcon width="18" height="18" /><CalendarIcon width="20" height="20" /></button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <PickTile wide icon={CalendarIcon} type="date" value={form.event_date} shown={dayText(form.event_date)} label="Date" ariaLabel="Date" onChange={v => set('event_date', v)} invalid={!!errors.event_date} />
            <PickTile icon={ClockIcon} type="time" value={form.start_time} shown={timeText(form.start_time)} label="Starts" ariaLabel="Starts" onChange={v => set('start_time', v)} onClear={() => set('start_time', '')} invalid={!!errors.start_time} />
            <PickTile icon={ClockIcon} type="time" value={form.end_time} shown={timeText(form.end_time)} label="Ends" ariaLabel="Ends" onChange={v => set('end_time', v)} onClear={() => set('end_time', '')} invalid={!!errors.end_time} />
            {form.end_date ? <PickTile wide icon={CalendarIcon} type="date" value={form.end_date} shown={dayText(form.end_date)} label="Last date" ariaLabel="Last date" onChange={v => set('end_date', v)} onClear={() => set('end_date', '')} invalid={!!errors.end_date} /> : null}
          </div>
          <ErrorText>{errors.event_date || errors.start_time || errors.end_time || errors.end_date}</ErrorText>
          {!form.start_time && <p className="mt-2 px-1 text-xs text-white/45">No start time: the card shows the date only.</p>}
          {analysed?.fields.event_date != null && <Hint analysed={analysed.fields.event_date} current={form.event_date} shown={dayText(analysed.fields.event_date)} onUse={() => set('event_date', analysed.fields.event_date)} />}
          <button type="button" onClick={() => setForm(f => addDateRow(f))} data-testid="add-dates" aria-label="The flyer prints more than one date" className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm text-brand ring-1 ring-brand/40"><CalendarPlusIcon width="18" height="18" />More dates</button>
        </>
      )}
    </>
  )
}

const withIcon = (Icon, input) => (
  <span className="relative block"><Icon width="19" height="19" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-brand" />{input}</span>
)

export function VenueSheet({ form, set, errors, analysed }) {
  const f = (k, label, extra = '') => (
    <input aria-label={label} value={form[k]} onChange={e => set(k, e.target.value)} placeholder={label} aria-invalid={errors[k] ? 'true' : undefined} className={`${fieldCls} ${extra} ${errors[k] ? bad : ''}`} />
  )
  return (
    <>
      <SheetHead icon={MapPinIcon}>Venue</SheetHead>
      <div className="space-y-2">
        {withIcon(MapPinIcon, f('venue', 'Venue', 'pl-11 text-lg font-semibold'))}
        {f('venue_address', 'Address')}
        <div className="flex gap-2"><div className="min-w-0 flex-1">{f('city', 'City')}</div><div className="w-24 shrink-0">{f('state', 'State')}</div></div>
      </div>
      <ErrorText>{errors.venue || errors.venue_address || errors.city || errors.state}</ErrorText>
      {analysed?.fields.venue != null && <Hint analysed={analysed.fields.venue} current={form.venue} onUse={() => set('venue', analysed.fields.venue)} />}
    </>
  )
}

// One list of names as chips (tap ✕ to remove) and an add box. The form keeps the list as text, one name per line, as before.
function NameList({ icon: Icon, label, value, onChange, hint }) {
  const [draft, setDraft] = useState('')
  const names = namesFromText(value)
  const add = () => {
    const n = draft.trim()
    if (!n) return
    onChange(textFromNames(namesFromText(`${textFromNames(names)}\n${n}`)))
    setDraft('')
  }
  return (
    <div className="mb-4">
      <div className="mb-2 flex items-center gap-2 px-0.5 text-xs font-medium uppercase tracking-wide text-white/45"><Icon width="16" height="16" className="text-brand" />{label}<span className="text-white/30">{names.length || ''}</span></div>
      {names.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2" aria-label={label}>
          {names.map(n => (
            <li key={n} className="flex min-h-[40px] max-w-full items-center gap-1 rounded-full bg-white/10 pl-4 pr-1 text-sm text-white">
              <span className="min-w-0 truncate">{n}</span>
              <button type="button" onClick={() => onChange(textFromNames(names.filter(x => x !== n)))} aria-label={`Remove ${n}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/55"><CloseIcon width="15" height="15" /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} placeholder={label} aria-label={`Add to ${label}`} className={`${fieldCls} min-h-[46px]`} />
        <button type="button" onClick={add} disabled={!draft.trim()} aria-label={`Add ${label}`} className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg disabled:opacity-35"><PlusIcon width="20" height="20" /></button>
      </div>
      {hint}
    </div>
  )
}

export function LineupSheet({ form, set, analysed }) {
  const hint = analysed?.entertainers?.length ? <Hint analysed={textFromNames(analysed.entertainers)} current={form.entertainers} shown={analysed.entertainers.join(', ')} onUse={() => set('entertainers', textFromNames(analysed.entertainers))} /> : null
  return (
    <>
      <SheetHead icon={MusicIcon}>Lineup</SheetHead>
      <NameList icon={MusicIcon} label="DJs" value={form.entertainers} onChange={v => set('entertainers', v)} hint={hint} />
    </>
  )
}

export function PromoterSheet({ form, set, analysed }) {
  const hint = analysed?.promoters?.length ? <Hint analysed={textFromNames(analysed.promoters)} current={form.promoters} shown={analysed.promoters.join(', ')} onUse={() => set('promoters', textFromNames(analysed.promoters))} /> : null
  return (
    <>
      <SheetHead icon={UsersIcon}>Promoter</SheetHead>
      <NameList icon={UsersIcon} label="Promoters" value={form.promoters} onChange={v => set('promoters', v)} hint={hint} />
    </>
  )
}

export function TiersSheet({ form, setForm, setTier, errors, onDone, eventDate = '' }) {
  const { isAdmin } = useAuth()           // packages need Sell, which is admin-only today: only admins see the package switch
  const n = form.tiers.length
  const last = form.tiers[n - 1]
  // The ✓ confirms the tiers (needs one with a label or a price); + adds another once the last one is filled in.
  const ready = form.tiers.some(t => String(t.name ?? '').trim() !== '' || String(t.price ?? '').trim() !== '')
  const lastFilled = !last || String(last.name ?? '').trim() !== '' || String(last.price ?? '').trim() !== ''
  const addTier = () => setForm(f => ({ ...f, tiers: [...f.tiers, newTierRow()] }))
  const done = () => { if (ready) onDone?.() }
  return (
    <>
      <SheetHead icon={TicketIcon}>Ticket tiers</SheetHead>
      <div data-testid="tier-editor">
        {form.tiers.map((t, i) => (
          <TierSheetRow key={t.id || `row${i}`} t={t} i={i} n={n} setTier={setTier} setForm={setForm} autoFocus={i === n - 1 && !!t._new && !String(t.name ?? '').trim()} onEnter={done} canPackage={isAdmin} eventDate={eventDate} />
        ))}
        <ErrorText>{errors.tiers !== SELL_NEEDS_TIER ? errors.tiers : ''}</ErrorText>
        <div className="sticky -bottom-4 -mx-1 flex items-center gap-3 bg-gradient-to-t from-[rgb(14_11_6)] via-[rgb(14_11_6/0.92)] to-transparent px-1 pb-1 pt-4" data-testid="tier-footer">
          {n < TIER_MAX && (
            <button type="button" onClick={addTier} disabled={!lastFilled} aria-label="Add a ticket tier" data-testid="tier-add"
              className="flex h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-full text-brand ring-1 ring-dashed ring-brand/45 disabled:opacity-35"><PlusIcon width="20" height="20" /><TicketIcon width="22" height="22" /></button>
          )}
          {n >= TIER_MAX && <span className="flex-1" />}
          <button type="button" onClick={done} disabled={!ready} aria-label="Done" data-testid="tier-done"
            className="flex h-14 w-20 shrink-0 items-center justify-center gold relative rounded-full text-brand-fg disabled:text-white/30 disabled:opacity-60"><CheckIcon width="28" height="28" /></button>
        </div>
      </div>
    </>
  )
}

// One tier in the sheet: label + price + fine print; quantity, order and remove sit behind the three dots.
function TierSheetRow({ t, i, n, setTier, setForm, autoFocus, onEnter, canPackage = false, eventDate = '' }) {
  const isPkg = !!t.package
  const [more, setMore] = useState(() => (t.quantity !== '' && t.quantity !== null && t.quantity !== undefined) || !!t.package)
  const enter = (e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter?.() } }
  // The sheet takes focus itself as it opens, so the blank tier's label is focused just after that.
  const nameRef = useRef(null)
  useEffect(() => { if (!autoFocus) return undefined; const id = setTimeout(() => nameRef.current?.focus({ preventScroll: true }), 80); return () => clearTimeout(id) }, [autoFocus])
  return (
    <div className="mb-3 rounded-3xl bg-white/[0.06] p-3 ring-1 ring-white/10" data-testid="tier-row">
      <div className="flex items-center gap-2">
        <input aria-label={`Tier ${i + 1} name`} value={tierDisplayName(t.name) ?? ''} onChange={e => setTier(i, 'name', e.target.value)} maxLength={200} placeholder="Label" ref={nameRef} enterKeyHint="next" className="h-12 min-w-0 flex-1 rounded-2xl bg-transparent px-1 text-lg font-semibold text-white outline-none placeholder:text-white/30 focus:bg-white/[0.06] focus:px-3 focus:ring-1 focus:ring-brand/60" data-testid="tier-name" />
        <span className="relative w-28 shrink-0">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-brand" aria-hidden="true">$</span>
          <input aria-label={`Tier ${i + 1} price`} type="number" inputMode="decimal" min="0" step="any" value={t.price ?? ''} onChange={e => setTier(i, 'price', e.target.value)} onKeyDown={enter} enterKeyHint="done" placeholder="—" className="h-12 w-full rounded-full bg-brand/15 pl-8 pr-3 text-lg font-bold text-brand outline-none ring-1 ring-brand/30 placeholder:text-brand/40 focus:ring-brand" data-testid="tier-price" />
        </span>
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <span className="relative block min-w-0 flex-1">
          <NoteIcon width="16" height="16" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/35" />
          <input aria-label={`Tier ${i + 1} fine print`} value={t.notes || ''} onChange={e => setTier(i, 'notes', e.target.value)} onKeyDown={enter} maxLength={TIER_NOTES_MAX} placeholder="Fine print" className="h-11 w-full rounded-full bg-white/[0.06] pl-10 pr-3 text-sm text-white/85 outline-none placeholder:text-white/30 focus:ring-1 focus:ring-brand/60" data-testid="tier-notes" />
        </span>
        <button type="button" onClick={() => setMore(m => !m)} aria-expanded={more} aria-label={`More for tier ${i + 1}`} data-testid="tier-sheet-more"
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${more ? 'bg-brand/20 text-brand' : 'bg-white/10 text-white/70'}`}><MoreIcon width="20" height="20" /></button>
      </div>
      {more && (
        <>
        <div className="mt-2 flex items-center gap-2" data-testid="tier-sheet-more-row">
          {!isPkg && <input aria-label={`Tier ${i + 1} quantity available (optional)`} type="number" inputMode="numeric" min="1" step="1" value={t.quantity ?? ''} onChange={e => setTier(i, 'quantity', e.target.value)} placeholder="Qty (optional)"
            className="h-11 w-[128px] shrink-0 rounded-full bg-white/[0.06] px-4 text-sm tabular-nums text-white/85 outline-none placeholder:text-white/30 focus:ring-1 focus:ring-brand/60" data-testid="tier-sheet-quantity" />}
          <span className="flex-1" />
          <button type="button" aria-label={`Move tier ${i + 1} up`} disabled={i === 0} onClick={() => setForm(f => ({ ...f, tiers: moveTier(f.tiers, i, -1) }))} className="flex h-11 w-12 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-25"><ChevronUpIcon width="20" height="20" /></button>
          <button type="button" aria-label={`Move tier ${i + 1} down`} disabled={i === n - 1} onClick={() => setForm(f => ({ ...f, tiers: moveTier(f.tiers, i, 1) }))} className="flex h-11 w-12 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-25"><ChevronDownIcon width="20" height="20" /></button>
          <button type="button" aria-label={`Remove tier ${i + 1}`} onClick={() => setForm(f => ({ ...f, tiers: f.tiers.filter((_, j) => j !== i) }))} className="flex h-11 w-12 items-center justify-center rounded-full bg-red-400/15 text-red-300"><TrashIcon width="20" height="20" /></button>
        </div>
        {canPackage && <PackagePanel t={t} i={i} setTier={setTier} eventDate={eventDate} />}
        </>
      )}
    </div>
  )
}

export function DescriptionSheet({ form, set, analysed }) {
  return (
    <>
      <SheetHead icon={NoteIcon}>Description</SheetHead>
      <textarea value={form.description} onChange={e => set('description', e.target.value)} rows={8} aria-label="Description" className="w-full rounded-2xl bg-white/[0.07] p-4 text-base leading-relaxed text-white outline-none ring-1 ring-white/10 placeholder:text-white/30 focus:ring-brand/70" />
      {analysed?.fields.description != null && <Hint analysed={analysed.fields.description} current={form.description} onUse={() => set('description', analysed.fields.description)} />}
    </>
  )
}

const AGES = ['All ages', '18+', '21+']
export function DetailsSheet({ form, set, errors, analysed, ev }) {
  const f = (k, label, extra = '') => <input aria-label={label} value={form[k]} onChange={e => set(k, e.target.value)} placeholder={label} className={`${fieldCls} ${extra} ${errors[k] ? bad : ''}`} />
  return (
    <>
      <SheetHead icon={FilterIcon}>Details</SheetHead>
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">{AGES.map(a => <Chip key={a} active={form.age_restriction === a} onClick={() => set('age_restriction', form.age_restriction === a ? '' : a)}>{a}</Chip>)}</div>
        {f('age_restriction', 'Age')}
        {analysed?.fields.age_restriction != null && <Hint analysed={analysed.fields.age_restriction} current={form.age_restriction} onUse={() => set('age_restriction', analysed.fields.age_restriction)} />}
        {f('dress_code', 'Dress code')}
        {analysed?.fields.dress_code != null && <Hint analysed={analysed.fields.dress_code} current={form.dress_code} onUse={() => set('dress_code', analysed.fields.dress_code)} />}
        {/* the SAME picker Create uses (type, genres, holiday & theme) */}
        <div className="pt-2"><CategoryPicker category={form.category} setCategory={v => set('category', v)} cats={form.cats} setCats={v => set('cats', v)}
          source={{ title: form.title, description: form.description, special_details: ev?.special_details, event_date: form.event_date }} /></div>
      </div>
    </>
  )
}

const STATUS_ICON = { active: CheckIcon, postponed: ClockIcon, cancelled: CloseIcon }
export function StatusSheet({ form, set, errors, reasonErr, clearReasonErr, ev, onPatched }) {
  return (
    <>
      <SheetHead icon={FlagIcon}>Status</SheetHead>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Status">
        {STATUS_CHOICES.map(s => {
          const Icon = STATUS_ICON[s.value]; const on = form.status === s.value
          return (
            <button key={s.value} type="button" onClick={() => set('status', s.value)} aria-pressed={on}
              className={`flex min-h-[84px] flex-col items-center justify-center gap-1.5 rounded-2xl text-sm ${on ? (s.value === 'cancelled' ? 'bg-red-400 font-semibold text-black' : 'bg-brand font-semibold text-brand-fg') : 'bg-white/[0.07] text-white/85 ring-1 ring-white/10'}`}>
              <Icon width="24" height="24" />{s.label}
            </button>
          )
        })}
      </div>
      {(form.status === 'cancelled' || form.status === 'postponed') && (
        <label className="mt-3 block text-sm">
          <span className="mb-1.5 block px-1 text-xs text-white/50">Why is it {form.status}? * (shown with the banner and sent to people who saved it)</span>
          <textarea value={form.status_reason || ''} onChange={e => { set('status_reason', e.target.value); clearReasonErr() }} rows={3} className={`w-full rounded-2xl bg-white/[0.07] p-4 text-base text-white outline-none ring-1 ${reasonErr || errors.status_reason ? 'ring-2 ring-red-400/80' : 'ring-white/10 focus:ring-brand/70'}`} />
          <ErrorText>{reasonErr ? `Say why the event is ${form.status}.` : errors.status_reason}</ErrorText>
        </label>
      )}
      <AdminVisibility ev={ev} onChanged={onPatched} />
    </>
  )
}
