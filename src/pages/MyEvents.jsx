import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { EDIT_FIELDS, STATUS_CHOICES, editPatch, formFromEvent, ownerState } from '../lib/myEvents'
import { formatDay } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { PendingQueue, PromoFlyersEditor, RereadPanel, useNotifications } from '../components/OwnerMedia'

const BADGE = { removed: 'bg-red-500/15 text-red-300', cancelled: 'bg-amber-500/15 text-amber-300', postponed: 'bg-amber-500/15 text-amber-300', live: 'bg-brand/15 text-brand' }
const BADGE_LABEL = { removed: 'Removed', cancelled: 'Cancelled', postponed: 'Postponed', live: 'Live' }

function EditForm({ ev, onSaved, onCancel }) {
  const [form, setForm] = useState(() => formFromEvent(ev))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    const patch = editPatch(ev, form)
    if (!Object.keys(patch).length) return onCancel()
    setBusy(true); setError('')
    const { data, error: err } = await supabase.rpc('update_event', { p_event_id: ev.id, p_patch: patch })
    setBusy(false)
    if (err) return setError(err.message || 'Could not save')
    onSaved(data)
  }
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  return (
    <form onSubmit={save} className="space-y-3 border-t border-white/10 p-4" aria-label={`Edit ${eventTitle(ev)}`}>
      {EDIT_FIELDS.map(({ key, label, type }) => (
        <label key={key} className="block text-sm">
          <span className="text-gray-400">{label}</span>
          {type === 'textarea'
            ? <textarea value={form[key]} onChange={e => set(key, e.target.value)} rows={3} className="mt-1 w-full rounded-control bg-raised p-2 text-base" />
            : <input type={type || 'text'} value={form[key]} onChange={e => set(key, e.target.value)} className="mt-1 w-full min-h-[44px] rounded-control bg-raised px-3 text-base" />}
        </label>
      ))}
      <fieldset className="text-sm">
        <legend className="text-gray-400">Status</legend>
        <div className="mt-1 flex gap-2">
          {STATUS_CHOICES.map(s => (
            <button key={s.value} type="button" onClick={() => set('status', s.value)} aria-pressed={form.status === s.value}
              className={`touch flex-1 rounded-control px-3 ${form.status === s.value ? 'bg-brand text-brand-fg font-semibold' : 'bg-raised'}`}>{s.label}</button>
          ))}
        </div>
      </fieldset>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="flex-1 min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60">{busy ? 'Saving…' : 'Save changes'}</button>
        <button type="button" onClick={onCancel} className="min-h-[48px] rounded-control bg-raised px-4">Cancel</button>
      </div>
    </form>
  )
}

function EventRow({ ev, onChange, rereadOpen = false }) {
  const [editing, setEditing] = useState(false)
  const [panel, setPanel] = useState(rereadOpen ? 'reread' : null)
  const toggle = (p) => setPanel(v => (v === p ? null : p))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const state = ownerState(ev)
  async function call(fn) {
    if (fn === 'remove_event' && !window.confirm(`Remove “${eventTitle(ev)}”? It leaves the feed; you can restore it here.`)) return
    setBusy(true); setError('')
    const { error: err } = await supabase.rpc(fn, { p_event_id: ev.id })
    setBusy(false)
    if (err) return setError(err.message || 'Something went wrong')
    onChange()
  }
  return (
    <li className="card overflow-hidden" data-testid="my-event">
      <div className="flex gap-3 p-3">
        {ev.flyer_url && <img src={flyerSrc(ev.flyer_url, { w: 320 })} alt="" className="h-20 w-16 shrink-0 rounded-md object-cover" loading="lazy" />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{eventTitle(ev)}</p>
          <p className="truncate text-sm text-gray-400">{[formatDay(ev.event_date), ev.venue].filter(Boolean).join(' · ')}</p>
          <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs ${BADGE[state]}`}>{BADGE_LABEL[state]}</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 px-3 pb-3">
        {state !== 'removed' && <Link to={`/?focus=${encodeURIComponent(ev.id)}`} className="touch rounded-control bg-raised px-3 text-sm">View</Link>}
        {state !== 'removed' && <button type="button" onClick={() => setEditing(v => !v)} className="touch rounded-control bg-raised px-3 text-sm">{editing ? 'Close' : 'Edit'}</button>}
        {state !== 'removed' && <Link to={`/create?event=${encodeURIComponent(ev.id)}`} className="touch rounded-control bg-raised px-3 text-sm">Add or replace flyer</Link>}
        {state !== 'removed' && <button type="button" onClick={() => toggle('flyers')} aria-expanded={panel === 'flyers'} className="touch rounded-control bg-raised px-3 text-sm">Flyers{ev.media_count > 0 ? ` (${ev.media_count + 1})` : ''}</button>}
        {state !== 'removed' && ev.flyer_url && <button type="button" onClick={() => toggle('reread')} aria-expanded={panel === 'reread'} className="touch rounded-control bg-raised px-3 text-sm">Re-read flyer</button>}
        {state === 'removed'
          ? <button type="button" disabled={busy} onClick={() => call('restore_event')} className="touch rounded-control bg-brand px-3 text-sm font-semibold text-brand-fg">Restore</button>
          : <button type="button" disabled={busy} onClick={() => call('remove_event')} className="touch rounded-control bg-raised px-3 text-sm text-red-300">Remove</button>}
      </div>
      {error && <p className="px-3 pb-3 text-sm text-red-400" role="alert">{error}</p>}
      {panel === 'flyers' && <PromoFlyersEditor ev={ev} />}
      {panel === 'reread' && <RereadPanel ev={ev} onClose={() => setPanel(null)} onApplied={() => { setPanel(null); onChange() }} />}
      {editing && <EditForm ev={ev} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); onChange() }} />}
    </li>
  )
}

// /me/events : the signed-in user's own events (admins can switch to every event, including legacy ones with no owner).
export default function MyEvents() {
  const { user, isAdmin } = useAuth()
  const [params] = useSearchParams()
  const reread = params.get('reread')
  const [scope, setScope] = useState(params.get('tab') === 'pending' ? 'pending' : 'mine')
  const { unread, markRead, reload: reloadNotes } = useNotifications(user.id)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setError('')
    if (scope === 'pending' || scope === 'queue') return
    let q = supabase.from('events').select('*').order('event_date', { ascending: false }).limit(200)
    if (scope === 'mine' || !isAdmin) q = q.eq('owner_id', user.id)
    const { data, error: err } = await q
    if (err) { setError(err.message); setRows([]) } else setRows(data || [])
  }, [scope, isAdmin, user.id])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (scope === 'pending' && unread.length) markRead() }, [scope, unread.length, markRead])
  const tabs = [['mine', 'Mine'], ['pending', `Waiting for you${unread.length ? ` (${unread.length})` : ''}`], ...(isAdmin ? [['all', 'All events'], ['queue', 'All waiting']] : [])]

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">My events</h1>
        <Link to="/create" className="touch rounded-control bg-brand px-4 text-sm font-bold text-brand-fg">Post an event</Link>
      </div>
      <div className="flex flex-wrap gap-2 text-sm" role="tablist" aria-label="Which events">
        {tabs.map(([v, l]) => (
          <button key={v} type="button" role="tab" aria-selected={scope === v} onClick={() => setScope(v)}
            className={`touch flex-1 rounded-control px-3 ${scope === v ? 'bg-brand text-brand-fg font-semibold' : 'bg-raised'}`}>{l}</button>
        ))}
      </div>
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {scope === 'pending' || scope === 'queue' ? <PendingQueue key={scope} all={scope === 'queue'} onChange={reloadNotes} />
        : rows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : rows.length === 0 ? <div className="card p-5 text-sm text-gray-400">Nothing posted yet. Events you post show up here so you can edit or remove them.</div>
        : <ul className="space-y-3">{rows.map(ev => <EventRow key={ev.id} ev={ev} onChange={load} rereadOpen={ev.id === reread} />)}</ul>}
    </div>
  )
}
