import { NEW, nameOf, reasonLabel } from '../lib/matching'

const ROLE_LABEL = { entertainer: 'Entertainer', host: 'Host', promoter: 'Promoter', venue: 'Venue' }

function where(c) {
  return [c.address, c.city].filter(Boolean).join(', ')
}

// One venue or person from the flyer: a "Matched to X" chip, a picker for 'choose' results, or "New".
// The select always lets the user override (pick another saved record, or create a new one).
export function EntityMatch({ kind, label, sel, onChange }) {
  const isVenue = kind === 'venue'
  const picked = sel.choice && sel.choice !== NEW ? sel.choice : null
  const pickedName = picked ? nameOf(sel, picked) : null
  const needsPick = sel.choice === ''
  const id = `match-${kind}-${label}`.replace(/[^a-z0-9-]/gi, '_')

  return (
    <div className="flex flex-col gap-1.5 py-2 border-b border-white/5 last:border-0" data-testid={`match-${kind}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-gray-400 text-xs w-24 shrink-0">{ROLE_LABEL[kind] || kind}</span>
        <span className="font-medium text-white">{label}</span>
        {picked && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40 px-2.5 py-0.5 text-xs" data-testid="chip-matched">
            ✓ Matched to {pickedName}
          </span>
        )}
        {sel.choice === NEW && (
          <span className="inline-flex items-center rounded-full bg-white/[0.07] text-gray-200 ring-1 ring-white/15 px-2.5 py-0.5 text-xs" data-testid="chip-new">
            New
          </span>
        )}
        {needsPick && (
          <span className="inline-flex items-center rounded-full bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40 px-2.5 py-0.5 text-xs" data-testid="chip-choose">
            Pick a match
          </span>
        )}
        {sel.reason && sel.reason !== 'not_matched' && <span className="text-[11px] text-gray-500">{reasonLabel(sel.reason)}</span>}
      </div>

      {sel.choices.length > 0 && (
        <div className="flex flex-col gap-1.5 sm:ml-[6.5rem]">
          <label htmlFor={id} className="sr-only">{`Match for ${label}`}</label>
          <select
            id={id}
            value={sel.choice}
            onChange={e => onChange({ ...sel, choice: e.target.value, useFlyerAddress: false })}
            className={`w-full bg-raised rounded-lg px-3 py-2 text-sm text-white [color-scheme:dark] ${needsPick ? 'ring-2 ring-amber-400' : ''}`}
          >
            {needsPick && <option value="">Pick one…</option>}
            {sel.choices.map(c => (
              <option key={c.id} value={c.id}>
                {c.name}{isVenue && where(c) ? ` — ${where(c)}` : ''}{typeof c.score === 'number' ? ` (${Math.round(c.score * 100)}%)` : ''}
              </option>
            ))}
            <option value={NEW}>{isVenue ? 'New venue' : 'New person'} — “{label}”</option>
          </select>
          {isVenue && sel.confirm && sel.choice === NEW && (
            <p className="text-xs text-amber-300">A venue with this name is saved at a different address. Pick it above if it is the same place.</p>
          )}
          {isVenue && picked && sel.addressConflict && picked === sel.auto && (
            <label className="flex items-start gap-2 text-xs text-gray-300">
              <input type="checkbox" checked={!!sel.useFlyerAddress} onChange={e => onChange({ ...sel, useFlyerAddress: e.target.checked })} className="mt-0.5" />
              <span>Saved address is “{sel.addressConflict.saved}”, the flyer says “{sel.addressConflict.flyer}”. Update the saved address to the flyer&apos;s.</span>
            </label>
          )}
        </div>
      )}
    </div>
  )
}

// Venue + people matches for the whole flyer.
export default function MatchPanel({ status, selections, venueLabel, onVenue, onPerson }) {
  const { venue, people } = selections || {}
  if (!venue && !(people || []).length && status !== 'loading') return null
  return (
    <div className="border border-white/10 rounded-card p-4 text-sm" data-testid="match-panel">
      <div className="flex items-center justify-between mb-1">
        <span className="font-medium">Venue &amp; people</span>
        {status === 'loading' && <span className="text-xs text-gray-400 animate-pulse">Checking saved venues and people…</span>}
        {status === 'unavailable' && <span className="text-xs text-amber-300">Matching unavailable — everything will be saved as new</span>}
      </div>
      <p className="text-xs text-gray-500 mb-2">Matched records are linked to this event instead of creating duplicates. Use the menu to change a match.</p>
      {venue && <EntityMatch kind="venue" label={venueLabel || 'Venue'} sel={venue} onChange={onVenue} />}
      {(people || []).map((p, i) => (
        <EntityMatch key={`${p.role}-${i}-${p.name}`} kind={p.role} label={p.name} sel={p} onChange={next => onPerson(i, next)} />
      ))}
    </div>
  )
}
