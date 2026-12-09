import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { listEventIdeas, updateEventIdea, eventIdeaOptions } from '../lib/eventIdeasApi'
import { IDEA_TABS, SOURCE_LABEL, ideaDateLabel, ideaErrorText, ideaPatch, searchPeople } from '../lib/eventIdeas'
import { flyerSrc } from '../lib/flyer'
import { eventTitle } from '../lib/text'
import { CheckIcon, CloseIcon, PencilIcon } from '../components/Icons'

// Admin "Ideas": concept events suggested from the event history (lineups, venues, recurring nights, seasons), each with real
// style-reference flyers. A pitch tool only: nothing here is published. Admins only (the database refuses everyone else).
// New ideas come from scripts/generate_event_ideas.mjs (docs/event-generation/README.md).
export default function AdminIdeas() {
  const auth = useAuth()
  const [tab, setTab] = useState('new')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [options, setOptions] = useState(null)
  const load = useCallback(async () => {
    setError('')
    try { setRows(await listEventIdeas(tab, 100)) } catch (e) { setError(ideaErrorText(e)); setRows([]) }
  }, [tab])
  useEffect(() => { if (auth.isAdmin) { setRows(null); load() } }, [load, auth.isAdmin])
  const needOptions = useCallback(() => { if (!options) eventIdeaOptions().then(setOptions, () => setOptions({ venues: [], people: [] })) }, [options])

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.isAdmin) return <div className="mx-auto max-w-xl card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>

  return (
    <div className="mx-auto max-w-xl space-y-4" data-testid="admin-ideas">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Event ideas</h1>
        <p className="text-sm text-gray-400">Concept events built from your lineups, venues, recurring nights and seasons. Only admins see these; nothing is posted.</p>
      </div>
      <div className="flex gap-1 rounded-full bg-raised p-1" role="tablist">
        {IDEA_TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`flex min-h-[40px] flex-1 items-center justify-center rounded-full text-sm font-semibold transition-colors ${tab === k ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}>{label}</button>
        ))}
      </div>
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {rows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : rows.length === 0 ? <div className="card p-5 text-center text-sm text-gray-400">{tab === 'new' ? 'No new ideas. Run the idea generator to get a fresh batch.' : tab === 'saved' ? 'Nothing saved yet.' : 'Nothing dismissed.'}</div>
        : <ul className="space-y-3">{rows.map(r => <IdeaCard key={r.id} idea={r} onChanged={load} options={options} needOptions={needOptions} />)}</ul>}
    </div>
  )
}

function IdeaCard({ idea, onChanged, options, needOptions }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  async function setStatus(status) {
    setBusy(status); setError('')
    try { await updateEventIdea(idea.id, status, null); onChanged() } catch (e) { setError(ideaErrorText(e)) } finally { setBusy('') }
  }
  return (
    <li className="card p-4" data-testid="idea-card">
      <div className="flex items-start justify-between gap-2">
        <p className="font-display text-base font-bold leading-snug">{idea.title}</p>
        <span className="shrink-0 rounded-full bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary">{SOURCE_LABEL[idea.pattern_source] || 'Idea'}</span>
      </div>
      <p className="text-[13px] text-gray-400">{[ideaDateLabel(idea), idea.venue].filter(Boolean).join(' · ')}{idea.edited ? ' · edited' : ''}</p>
      {idea.lineup?.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">{idea.lineup.map(p => <span key={p.id} className="rounded-full bg-raised px-2.5 py-1 text-[12px]">{p.name}</span>)}</div>
      )}
      {(idea.themes?.length > 0 || idea.vibe?.length > 0) && (
        <p className="mt-2 text-[12px] text-gray-400">{[...(idea.themes || []), ...(idea.vibe || [])].map(t => `#${t.replace(/\s+/g, '')}`).join('  ')}</p>
      )}
      {idea.why && <p className="mt-2 text-[13px] text-foreground/85">{idea.why}</p>}
      {idea.style_refs?.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-[11px] uppercase tracking-wide text-gray-500">Style references</p>
          <div className="flex gap-2 overflow-x-auto">
            {idea.style_refs.map(s => (
              <Link key={s.event_id} to={`/?focus=${encodeURIComponent(s.event_id)}`} title={eventTitle({ title: s.title })} className="shrink-0">
                <img src={flyerSrc(s.flyer_url, { w: 320 })} alt={eventTitle({ title: s.title })} className="h-28 w-20 rounded-md object-cover" loading="lazy" />
              </Link>
            ))}
          </div>
        </div>
      )}
      {editing ? <EditIdea idea={idea} options={options} onDone={(changed) => { setEditing(false); if (changed) onChanged() }} />
        : (
          <div className="mt-3 flex gap-2">
            {idea.status !== 'dismissed' && (
              <button type="button" onClick={() => setStatus('dismissed')} disabled={!!busy} className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-control bg-raised text-sm font-semibold disabled:opacity-50" data-testid="idea-dismiss">
                <CloseIcon width="16" height="16" /> {busy === 'dismissed' ? 'Dismissing…' : 'Dismiss'}
              </button>
            )}
            <button type="button" onClick={() => { needOptions(); setEditing(true) }} className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-control bg-raised text-sm font-semibold" data-testid="idea-edit">
              <PencilIcon width="16" height="16" /> Edit
            </button>
            {idea.status === 'saved' ? (
              <button type="button" onClick={() => setStatus('new')} disabled={!!busy} className="flex min-h-[44px] flex-[1.3] items-center justify-center gap-1.5 rounded-control bg-raised text-sm font-semibold disabled:opacity-50">Unsave</button>
            ) : (
              <button type="button" onClick={() => setStatus('saved')} disabled={!!busy} className="flex min-h-[44px] flex-[1.3] items-center justify-center gap-1.5 rounded-control bg-brand text-sm font-bold text-brand-fg disabled:opacity-50" data-testid="idea-save">
                <CheckIcon width="16" height="16" /> {busy === 'saved' ? 'Saving…' : idea.status === 'dismissed' ? 'Restore & save' : 'Save'}
              </button>
            )}
          </div>
        )}
      {error && <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>}
    </li>
  )
}

const input = 'min-h-[44px] w-full rounded-control bg-raised px-3 text-base outline-none ring-1 ring-transparent focus:ring-primary/60'

function EditIdea({ idea, options, onDone }) {
  const [form, setForm] = useState({ title: idea.title, idea_date: idea.idea_date || '', venue_id: idea.venue_id || '', lineup: idea.lineup || [], themes: (idea.themes || []).join(', ') })
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const matches = searchPeople(options?.people, q, form.lineup.map(p => p.id))
  async function save() {
    const patch = ideaPatch(idea, form)
    if (!Object.keys(patch).length) { onDone(false); return }
    setBusy(true); setError('')
    try { await updateEventIdea(idea.id, null, patch); onDone(true) } catch (e) { setError(ideaErrorText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mt-3 space-y-2" data-testid="idea-edit-form">
      <input value={form.title} onChange={e => set('title', e.target.value.slice(0, 140))} aria-label="Title" className={input} />
      <div className="flex gap-2">
        <input type="date" value={form.idea_date} onChange={e => set('idea_date', e.target.value)} aria-label="Date" className={input} />
        <select value={form.venue_id} onChange={e => set('venue_id', e.target.value)} aria-label="Venue" className={input}>
          <option value="">{options ? 'No venue' : 'Loading venues…'}</option>
          {idea.venue_id && !options && <option value={idea.venue_id}>{idea.venue}</option>}
          {(options?.venues || []).map(v => <option key={v.id} value={v.id}>{v.name}{v.city ? ` (${v.city})` : ''}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {form.lineup.map(p => (
          <button key={p.id} type="button" onClick={() => set('lineup', form.lineup.filter(x => x.id !== p.id))} className="flex items-center gap-1 rounded-full bg-raised px-2.5 py-1 text-[12px]" aria-label={`Remove ${p.name}`}>
            {p.name} <CloseIcon width="12" height="12" />
          </button>
        ))}
      </div>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder={options ? 'Add a DJ or entertainer' : 'Loading people…'} aria-label="Add to lineup" className={input} />
      {matches.length > 0 && (
        <ul className="rounded-control bg-raised p-1">
          {matches.map(p => (
            <li key={p.id}><button type="button" onClick={() => { set('lineup', [...form.lineup, { id: p.id, name: p.name }].slice(0, 12)); setQ('') }} className="w-full rounded px-2 py-2 text-left text-sm hover:bg-black/20">
              {p.name} <span className="text-[11px] text-gray-500">{p.type} · {p.events} events</span></button></li>
          ))}
        </ul>
      )}
      <input value={form.themes} onChange={e => set('themes', e.target.value)} placeholder="Themes, comma separated" aria-label="Themes" className={input} />
      <div className="flex gap-2">
        <button type="button" onClick={() => onDone(false)} disabled={busy} className="min-h-[44px] flex-1 rounded-control bg-raised font-semibold disabled:opacity-50">Cancel</button>
        <button type="button" onClick={save} disabled={busy} className="min-h-[44px] flex-[1.4] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-50" data-testid="idea-edit-save">{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </div>
  )
}
