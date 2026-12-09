import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { ADMIN_FILTERS, ADMIN_PAGE_SIZE, adminSearchArgs, pageInfo } from '../lib/adminEvents'

// Admin "All events": search (title, venue, address, or a date like 2026-12-19 / 12/19/2026), a filter and paging.
// Rows come from admin_list_events (app_admins only, checked in the database). renderRow draws each event.
export default function AdminEventsPanel({ renderRow }) {
  const [text, setText] = useState('')
  const [applied, setApplied] = useState('')
  const [filter, setFilter] = useState('all')
  const [page, setPage] = useState(0)
  const [res, setRes] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setError('')
    const { data, error: err } = await supabase.rpc('admin_list_events', adminSearchArgs(applied, filter, page))
    if (err) { setError(err.message); setRes({ total: 0, rows: [] }) } else setRes(data)
  }, [applied, filter, page])
  useEffect(() => { load() }, [load])
  const info = pageInfo(res?.total || 0, page, ADMIN_PAGE_SIZE)
  return (
    <div className="space-y-3">
      <form className="flex gap-2" role="search" onSubmit={e => { e.preventDefault(); setPage(0); setApplied(text) }}>
        <input value={text} onChange={e => setText(e.target.value)} placeholder="Title, venue or date" aria-label="Search events"
          className="min-h-[44px] min-w-0 flex-1 rounded-control bg-raised px-3 text-base" />
        <button type="submit" className="touch rounded-control bg-brand px-4 text-sm font-semibold text-brand-fg">Search</button>
      </form>
      <div className="flex items-center justify-between gap-2 text-sm">
        <select value={filter} onChange={e => { setPage(0); setFilter(e.target.value) }} aria-label="Filter" className="min-h-[44px] rounded-control bg-raised px-2">
          {ADMIN_FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
        <span className="text-gray-400" aria-live="polite">{res ? info.label : ''}</span>
      </div>
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {res === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : res.rows.length === 0 ? <div className="card p-5 text-sm text-gray-400">No events match.</div>
        : <ul className="space-y-3">{res.rows.map(ev => renderRow(ev, load))}</ul>}
      {info.pages > 1 && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <button type="button" disabled={!info.hasPrev} onClick={() => setPage(p => p - 1)} className="touch rounded-control bg-raised px-4 disabled:opacity-40">Previous</button>
          <span className="text-gray-400">Page {info.page + 1} of {info.pages}</span>
          <button type="button" disabled={!info.hasNext} onClick={() => setPage(p => p + 1)} className="touch rounded-control bg-raised px-4 disabled:opacity-40">Next</button>
        </div>
      )}
    </div>
  )
}

// Hide / archive toggles ("archived" is the events.is_discontinued flag) for one event (admin_set_event_visibility; every change lands in admin_audit_log).
export function VisibilityControls({ ev, onChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function set(args, ask) {
    let reason = null
    if (ask) { reason = window.prompt(ask, ''); if (reason === null) return }
    setBusy(true); setError('')
    const { error: err } = await supabase.rpc('admin_set_event_visibility', { p_event_id: ev.id, p_hidden: null, p_discontinued: null, p_reason: reason || null, ...args })
    setBusy(false)
    if (err) return setError(err.message || 'Could not change it')
    onChange()
  }
  if (ev.removed_at) return null
  return (
    <>
      <button type="button" disabled={busy} onClick={() => (ev.is_hidden ? set({ p_hidden: false }) : set({ p_hidden: true }, 'Hide from the feed. Note why (optional):'))}
        className="touch rounded-control bg-raised px-3 text-sm">{ev.is_hidden ? 'Unhide' : 'Hide'}</button>
      <button type="button" disabled={busy} onClick={() => set({ p_discontinued: !ev.is_discontinued }, ev.is_discontinued ? null : 'Archive (off the public listings; its link still works). Note why (optional):')}
        className="touch rounded-control bg-raised px-3 text-sm">{ev.is_discontinued ? 'Unarchive' : 'Archive'}</button>
      {error && <p className="w-full text-sm text-red-400" role="alert">{error}</p>}
    </>
  )
}

// Reassign the owner: search users by email or linked name, pick one (admin_set_event_owner; audited).
export function OwnerPicker({ ev, onDone }) {
  const [text, setText] = useState('')
  const [users, setUsers] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const q = text.trim()
    if (q.length < 2) { setUsers([]); return }
    let live = true
    const t = setTimeout(async () => {
      const { data, error: err } = await supabase.rpc('admin_find_users', { p_query: q })
      if (!live) return
      if (err) setError(err.message); else { setError(''); setUsers(data || []) }
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [text])
  async function pick(u) {
    if (!window.confirm(`Make ${u.name || u.email} the owner of this event?`)) return
    setBusy(true); setError('')
    const { error: err } = await supabase.rpc('admin_set_event_owner', { p_event_id: ev.id, p_user_id: u.user_id, p_reason: null })
    setBusy(false)
    if (err) return setError(err.message || 'Could not change the owner')
    onDone()
  }
  return (
    <div className="space-y-2 border-t border-white/10 p-4" aria-label="Change owner">
      <p className="text-sm text-gray-400">Owner: {ev.owner_email || (ev.owner_id ? ev.owner_id : 'nobody')}</p>
      <input value={text} onChange={e => setText(e.target.value)} placeholder="Search by name or email" aria-label="Find a user"
        className="min-h-[44px] w-full rounded-control bg-raised px-3 text-base" />
      <ul className="space-y-1 text-sm">
        {users.map(u => (
          <li key={u.user_id}>
            <button type="button" disabled={busy || u.user_id === ev.owner_id} onClick={() => pick(u)} className="touch w-full rounded-control bg-raised px-3 text-left disabled:opacity-50">
              {u.name ? `${u.name} · ` : ''}{u.email}{u.is_admin ? ' · admin' : ''}{u.user_id === ev.owner_id ? ' · current owner' : ''}
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </div>
  )
}
