// Create > Review > Entertainers sheet: who is on the flyer (entertainers, hosts, sponsors) as chips with ✕, an add box, the names the
// reading was not sure enough to fill in (one tap to add), and the saved-record matching (MatchPanel). State stays in CreateEvent.
import { useState } from 'react'
import { CloseIcon, PlusIcon } from './Icons'
import { reviewInput, round } from './ReviewParts'

export const personName = (p) => String((p && typeof p === 'object' ? p.name : p) ?? '').trim()

const ROLES = [['entertainers', 'Entertainers'], ['hosts', 'Hosts'], ['sponsors', 'Sponsors']]
const SUGGEST_LABEL = { promoters: 'Organizer?', entertainers: 'Entertainer?', hosts: 'Host?', sponsors: 'Sponsor?' }

function Chips({ list, onRemove }) {
  return (
    <div className="flex flex-wrap gap-2">
      {list.map((p, i) => (
        <span key={`${personName(p)}-${i}`} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-white/10 pl-3.5 pr-1.5 text-[15px] text-white" data-testid="person-chip">
          {personName(p)}
          <button type="button" onClick={() => onRemove(i)} aria-label={`Remove ${personName(p)}`} className={`${round} h-8 w-8 bg-white/10 text-white/70`}><CloseIcon width="14" height="14" /></button>
        </span>
      ))}
    </div>
  )
}

// lists: { entertainers, hosts, sponsors }; onAdd(field, name); onRemove(field, index); suggestions: { field: [{ name, source, evidence }] }
export default function ReviewPeople({ lists, onAdd, onRemove, suggestions = {}, matchPanel, igTags = [], genreTags = [] }) {
  const [role, setRole] = useState('entertainers')
  const [name, setName] = useState('')
  const add = () => { const n = name.trim(); if (!n) return; onAdd(role, n); setName('') }
  const sugg = Object.entries(SUGGEST_LABEL).flatMap(([field, label]) => (suggestions[field] || []).map(sg => ({ field, label, sg })))
  return (
    <div className="space-y-4" data-testid="review-people">
      {ROLES.map(([field, label]) => (lists[field]?.length ? (
        <div key={field}>
          {field !== 'entertainers' && <p className="mb-1.5 text-xs text-gray-400">{label}</p>}
          <Chips list={lists[field]} onRemove={(i) => onRemove(field, i)} />
        </div>
      ) : null))}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
            placeholder={role === 'entertainers' ? 'Add entertainer' : role === 'hosts' ? 'Add host' : 'Add sponsor'} aria-label="Add a name" className={reviewInput} data-testid="person-add-input" />
          <button type="button" onClick={add} aria-label="Add" className={`${round} h-12 w-12 bg-brand text-brand-fg`} data-testid="person-add"><PlusIcon width="20" height="20" /></button>
        </div>
        <div className="flex gap-1.5" role="radiogroup" aria-label="Add as">
          {ROLES.map(([field, label]) => (
            <button key={field} type="button" role="radio" aria-checked={role === field} onClick={() => setRole(field)}
              className={`h-9 rounded-full px-3 text-[13px] ${role === field ? 'bg-brand/20 text-brand ring-1 ring-brand/50' : 'bg-white/[0.05] text-white/60'}`}>{label}</button>
          ))}
        </div>
      </div>
      {sugg.length > 0 && (
        <div data-testid="people-suggestions">
          <p className="mb-1.5 text-xs text-gray-400">Spotted on the flyer, not sure enough to fill in:</p>
          <div className="flex flex-wrap gap-2">
            {sugg.map(({ field, label, sg }) => (
              <button key={`${field}:${sg.name}`} type="button" onClick={() => onAdd(field, sg.name, true)} title={sg.evidence || ''} className="min-h-[44px] rounded-control bg-raised px-3 text-left text-sm">
                <span className="text-gray-400">{label} </span>{sg.name}<span className="text-gray-500"> · {sg.source === 'logo' ? 'logo' : sg.source === 'both' ? 'text + logo' : 'text'} · + Add</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {matchPanel}
      {igTags.length > 0 && <div className="text-sm"><span className="text-gray-400">IG: </span>{igTags.map(t => '@' + t).join(' ')}</div>}
      {genreTags.length > 0 && <div className="text-sm"><span className="text-gray-400">Genres: </span>{genreTags.join(', ')}</div>}
    </div>
  )
}
