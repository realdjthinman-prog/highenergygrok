import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { LINEUP_ROLES, groupLineup, moveItem } from '../lib/adminEvents'

// Owner / admin: add, remove, reorder and re-role the people on an event (event_people). Everything goes through the
// lineup_* RPCs, which check ownership in the database. A listed person who is not the owner only gets "Remove me".
export default function LineupEditor({ eventId, onChange }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('list_event_lineup', { p_event_id: eventId })
    if (err) { setError(err.message); setRows([]) } else setRows(data || [])
  }, [eventId])
  useEffect(() => { load() }, [load])
  async function run(fn, args, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(true); setError('')
    const { error: err } = await supabase.rpc(fn, args)
    setBusy(false)
    if (err) return setError(err.message || 'Something went wrong')
    await load(); onChange?.()
  }
  if (rows === null) return <p className="border-t border-white/10 p-4 text-sm text-gray-400" role="status">Loading lineup…</p>
  const canEdit = rows.length ? rows[0].can_edit : true
  const groups = groupLineup(rows)
  const name = (r) => r.raw_name || r.name
  return (
    <div className="space-y-3 border-t border-white/10 p-4" aria-label="Lineup">
      {groups.length === 0 && <p className="text-sm text-gray-400">No one is listed yet.</p>}
      {groups.map(({ role, label, list }) => (
        <div key={role}>
          <p className="text-xs uppercase tracking-wide text-gray-400">{label}</p>
          <ul className="mt-1 space-y-1">
            {list.map((r, i) => (
              <li key={r.id} className="flex items-center gap-2 rounded-control bg-raised px-3 py-2 text-sm" data-testid="lineup-row">
                <span className="min-w-0 flex-1 truncate">{name(r)}{r.is_me && <span className="ml-2 text-xs text-brand">you</span>}{r.status && r.status !== 'confirmed' && <span className="ml-2 text-xs text-amber-300">{r.status}</span>}</span>
                {canEdit && <>
                  <button type="button" disabled={busy || i === 0} aria-label={`Move ${name(r)} up`} className="touch px-2 disabled:opacity-30"
                    onClick={() => run('lineup_reorder', { p_event_id: eventId, p_ids: moveItem(list, i, i - 1).map(x => x.id) })}>↑</button>
                  <button type="button" disabled={busy || i === list.length - 1} aria-label={`Move ${name(r)} down`} className="touch px-2 disabled:opacity-30"
                    onClick={() => run('lineup_reorder', { p_event_id: eventId, p_ids: moveItem(list, i, i + 1).map(x => x.id) })}>↓</button>
                  <select value={r.role} disabled={busy} aria-label={`Role for ${name(r)}`} className="rounded-control bg-surface px-1 py-1 text-xs"
                    onChange={e => run('lineup_update', { p_id: r.id, p_role: e.target.value })}>
                    {LINEUP_ROLES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
                  </select>
                </>}
                {(canEdit || r.is_me) && (
                  <button type="button" disabled={busy} className="touch px-2 text-red-300"
                    onClick={() => run('lineup_remove', { p_id: r.id }, r.is_me && !canEdit ? 'Take your name off this event?' : `Remove ${name(r)} from the lineup?`)}>
                    {r.is_me && !canEdit ? 'Remove me' : 'Remove'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {canEdit && <AddPerson eventId={eventId} busy={busy} onAdd={(args) => run('lineup_add', args)} />}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </div>
  )
}

function AddPerson({ eventId, busy, onAdd }) {
  const [role, setRole] = useState('entertainer')
  const [text, setText] = useState('')
  const [matches, setMatches] = useState([])
  useEffect(() => {
    const q = text.trim()
    if (q.length < 2) { setMatches([]); return }
    let live = true
    const t = setTimeout(async () => {
      const pat = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`
      const { data } = await supabase.from('people').select('id, name').ilike('name', pat).order('name').limit(8)
      if (live) setMatches(data || [])
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [text])
  const add = (args) => { onAdd({ p_event_id: eventId, p_role: role, ...args }); setText(''); setMatches([]) }
  const exact = matches.some(m => m.name.trim().toLowerCase() === text.trim().toLowerCase())
  return (
    <div className="space-y-2 rounded-control border border-white/10 p-3">
      <p className="text-sm font-semibold">Add someone</p>
      <div className="flex gap-2">
        <select value={role} onChange={e => setRole(e.target.value)} aria-label="Role" className="min-h-[44px] rounded-control bg-raised px-2 text-sm">
          {LINEUP_ROLES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
        <input value={text} onChange={e => setText(e.target.value)} placeholder="Name as on the flyer" aria-label="Name"
          className="min-h-[44px] min-w-0 flex-1 rounded-control bg-raised px-3 text-base" />
      </div>
      {(matches.length > 0 || text.trim().length >= 2) && (
        <ul className="space-y-1 text-sm">
          {matches.map(m => (
            <li key={m.id}><button type="button" disabled={busy} onClick={() => add({ p_person_id: m.id })} className="touch w-full rounded-control bg-raised px-3 text-left">{m.name}</button></li>
          ))}
          {!exact && text.trim().length >= 2 && (
            <li><button type="button" disabled={busy} onClick={() => add({ p_name: text.trim() })} className="touch w-full rounded-control bg-raised px-3 text-left text-brand">Add “{text.trim()}” as a new person</button></li>
          )}
        </ul>
      )}
    </div>
  )
}

// "Listed on": events where the signed-in user is in the lineup (through their linked person), with "Remove me".
export function ListedOn() {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('my_lineup_events')
    if (err) { setError(err.message); setRows([]) } else setRows(data || [])
  }, [])
  useEffect(() => { load() }, [load])
  if (rows === null) return <p className="text-sm text-gray-400" role="status">Loading…</p>
  const events = [...new Map(rows.map(r => [r.event_id, r])).values()]
  return (
    <div className="space-y-3">
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {events.length === 0
        ? <div className="card p-5 text-sm text-gray-400">You are not listed on any event. When an event lists you (through your linked profile), it shows up here and you can take your name off it.</div>
        : <ul className="space-y-3">{events.map(r => (
            <li key={r.event_id} className="card overflow-hidden" data-testid="listed-event">
              <div className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{r.title}</p>
                  <p className="truncate text-sm text-gray-400">{[String(r.event_date || '').slice(0, 10), r.venue].filter(Boolean).join(' · ')}</p>
                  <p className="text-xs text-gray-400">{rows.filter(x => x.event_id === r.event_id).map(x => `${x.name} (${x.role})`).join(', ')}</p>
                </div>
                <button type="button" onClick={() => setOpen(v => (v === r.event_id ? null : r.event_id))} aria-expanded={open === r.event_id} className="touch rounded-control bg-raised px-3 text-sm">Lineup</button>
              </div>
              {open === r.event_id && <LineupEditor eventId={r.event_id} onChange={load} />}
            </li>
          ))}</ul>}
    </div>
  )
}
