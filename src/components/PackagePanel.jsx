import { GiftIcon, MinusIcon, PlusIcon } from './Icons'
import { NOTE_LABEL_DEFAULT, NOTE_LABEL_MAX, NOTE_MAX, PACKAGE_SEATS_MAX, PACKAGE_TYPES, PROCESS_DAYS, dayLabel, packageCutoff, packageOf, perNightOf } from '../lib/partyPackage'
import { priceOf } from '../lib/tiers'

// The "This is a package" panel inside a ticket tier (the one shared tier editor: Create and Edit both render it through TiersSheet, so
// they always write the same tier JSON). A package is a tier with seats, a link slug and the fields its form asks for. "Packages per night"
// is stored as the tier quantity (packages x people), because the database counts people. Admins only for now (packages need Sell).
const NEEDS = [
  { k: 'honoree', label: 'Who is celebrating', locked: true },
  { k: 'birthday', label: 'Birthday date' },
  { k: 'photo', label: 'Photo for the flyer' },
  { k: 'names', label: 'Guest names' },
]
const SEED = { type: 'birthday', slug: 'birthday', seats: 4, needs: { honoree: true, birthday: false, photo: true, names: false }, note: { on: true, label: NOTE_LABEL_DEFAULT } }

const money = (n) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`)

export default function PackagePanel({ t, i, setTier, eventDate = '' }) {
  const p = packageOf(t)
  const on = !!t.package
  const perNight = p ? perNightOf(t) : null
  const price = priceOf(t)
  const toggle = () => {
    if (on) { setTier(i, 'package', null); setTier(i, 'max_per_person', ''); return }
    setTier(i, 'package', { ...SEED })
    setTier(i, 'max_per_person', 1)
    if (!String(t.name ?? '').trim()) setTier(i, 'name', 'Birthday Package')
  }
  // birthday <-> celebration: the type decides the word on the host's links, headings and previews. A default slug / tier name of the
  // other type follows along; a slug or name the host chose stays.
  const setType = (k) => {
    const cur = t.package || SEED
    const next = { ...cur, type: k }
    if (!cur.slug || Object.values(PACKAGE_TYPES).some((v) => v.slug === cur.slug)) next.slug = PACKAGE_TYPES[k].slug
    setTier(i, 'package', next)
    if (!String(t.name ?? '').trim() || Object.values(PACKAGE_TYPES).some((v) => v.label === String(t.name).trim())) setTier(i, 'name', PACKAGE_TYPES[k].label)
  }
  const setSeats = (n) => {
    const seats = Math.min(PACKAGE_SEATS_MAX, Math.max(1, n))
    setTier(i, 'package', { ...(t.package || SEED), seats })
    if (perNight) setTier(i, 'quantity', perNight * seats)
  }
  const setNeed = (k, v) => setTier(i, 'package', { ...(t.package || SEED), needs: { ...(p?.needs || SEED.needs), [k]: v } })
  // the guest's note: on/off and the question the form asks. The label is kept as typed here (packageOf cleans it when the tier is saved).
  const rawNote = t.package?.note && typeof t.package.note === 'object' ? t.package.note : {}
  const setNote = (patch) => setTier(i, 'package', { ...(t.package || SEED), note: { on: p?.note.on !== false, label: typeof rawNote.label === 'string' ? rawNote.label : (p?.note.label || NOTE_LABEL_DEFAULT), ...patch } })
  const setPerNight = (raw) => {
    const n = Math.floor(Number(raw))
    setTier(i, 'quantity', raw === '' || !(n > 0) ? '' : n * (p?.seats || 1))
  }
  const cutoff = eventDate ? packageCutoff(eventDate) : ''
  return (
    <div className="mt-2 rounded-2xl bg-white/[0.05] p-3 ring-1 ring-white/10" data-testid="package-panel">
      <button type="button" onClick={toggle} aria-pressed={on} data-testid="package-toggle"
        className={`flex min-h-11 w-full items-center gap-2.5 rounded-full px-3 text-left text-sm font-semibold ${on ? 'bg-brand/20 text-brand' : 'bg-white/[0.06] text-white/70'}`}>
        <GiftIcon width="20" height="20" className="shrink-0" />
        <span className="flex-1">This is a package</span>
        <span className="text-xs font-medium opacity-70">{on ? 'On' : 'Off'}</span>
      </button>
      {on && p && (
        <div className="mt-3 space-y-3 text-sm" data-testid="package-fields">
          <div data-testid="package-type">
            <span className="mb-1.5 block text-white/70">Package type</span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Package type">
              {Object.entries(PACKAGE_TYPES).map(([k, v]) => (
                <button key={k} type="button" aria-pressed={p.type === k} onClick={() => setType(k)} data-testid={`package-type-${k}`} 
                  className={'min-h-9 rounded-full px-3.5 text-[13px] ' + (p.type === k ? 'bg-brand text-brand-fg font-semibold' : 'bg-white/10 text-white/70')}>{v.label}</button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="flex-1 text-white/70">People included</span>
            <button type="button" aria-label="Fewer people" onClick={() => setSeats(p.seats - 1)} disabled={p.seats <= 1} className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-30"><MinusIcon width="18" height="18" /></button>
            <span className="w-6 text-center text-lg font-semibold tabular-nums" data-testid="package-seats">{p.seats}</span>
            <button type="button" aria-label="More people" onClick={() => setSeats(p.seats + 1)} disabled={p.seats >= PACKAGE_SEATS_MAX} className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-30"><PlusIcon width="18" height="18" /></button>
          </div>
          {price !== null && price > 0 && <p className="-mt-1 text-right text-xs text-white/40" data-testid="package-each">{money(price / p.seats)} each · one QR per person</p>}
          <label className="flex items-center gap-3">
            <span className="flex-1 text-white/70">Packages per night</span>
            <input aria-label="Packages per night" type="number" inputMode="numeric" min="1" step="1" value={perNight ?? ''} onChange={e => setPerNight(e.target.value)} placeholder="No limit" data-testid="package-per-night"
              className="h-10 w-28 rounded-full bg-white/[0.07] px-4 text-right tabular-nums text-white outline-none placeholder:text-white/30 focus:ring-1 focus:ring-brand/60" />
          </label>
          <div>
            <span className="mb-1.5 block text-white/70">The form asks for</span>
            <div className="flex flex-wrap gap-2">
              {NEEDS.map(({ k, label, locked }) => {
                const v = p.needs[k] === true
                return (
                  <button key={k} type="button" disabled={locked} aria-pressed={v} onClick={() => setNeed(k, !v)} data-testid={`package-need-${k}`}
                    className={`min-h-9 rounded-full px-3.5 text-[13px] ${v ? 'bg-brand text-brand-fg font-semibold' : 'bg-white/10 text-white/70'} ${locked ? 'opacity-80' : ''}`}>{label}</button>
                )
              })}
            </div>
          </div>
          <div data-testid="package-note-settings">
            <div className="flex items-center gap-3">
              <span className="flex-1 text-white/70">Guest note <span className="text-white/40">(optional, {NOTE_MAX} characters)</span></span>
              <button type="button" aria-pressed={p.note.on} onClick={() => setNote({ on: !p.note.on })} data-testid="package-note-toggle"
                className={`min-h-9 rounded-full px-3.5 text-[13px] ${p.note.on ? 'bg-brand text-brand-fg font-semibold' : 'bg-white/10 text-white/70'}`}>{p.note.on ? 'On' : 'Off'}</button>
            </div>
            {p.note.on && (
              <input aria-label="Question the guest sees" value={typeof rawNote.label === 'string' ? rawNote.label : p.note.label} maxLength={NOTE_LABEL_MAX}
                onChange={(e) => setNote({ label: e.target.value.slice(0, NOTE_LABEL_MAX) })} placeholder={NOTE_LABEL_DEFAULT} data-testid="package-note-label"
                className="mt-2 h-10 w-full rounded-full bg-white/[0.07] px-4 text-[14px] text-white outline-none placeholder:text-white/30 focus:ring-1 focus:ring-brand/60" />
            )}
          </div>
          <p className="text-xs leading-relaxed text-white/45" data-testid="package-cutoff">
            {cutoff ? `Bookings close ${dayLabel(cutoff)} (${PROCESS_DAYS} business days before). ` : `Bookings close ${PROCESS_DAYS} business days before the night. `}
            Link: highenergy.app/e/…/{p.slug}
          </p>
        </div>
      )}
    </div>
  )
}
