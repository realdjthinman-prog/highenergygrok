import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { flyerSrc } from '../lib/flyer'

const TABS = [
  ['published', 'Auto-published'],
  ['review', 'Review queue'],
  ['reported', 'Reported'],
  ['sources', 'Sources'],
]

const REASON_LABEL = {
  wrong_date: 'Wrong date',
  cancelled: 'Cancelled',
  not_afro_caribbean: 'Not Afro-Caribbean',
  duplicate: 'Duplicate',
  other: 'Other',
}

async function apiCall(method, url, body) {
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token
  if (!token) throw new Error('Sign in required')
  const r = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data?.error || `Request failed (${r.status})`)
  return data
}

function fmtDate(d) {
  if (!d) return '—'
  return String(d).slice(0, 10)
}

export default function AdminDiscovery() {
  const auth = useAuth()
  const [tab, setTab] = useState('published')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const res = await apiCall('GET', '/api/social/sweep-admin?tab=all')
      setData(res)
    } catch (e) {
      setError(e?.message || 'Could not load discovery data')
      setData({ published: [], review: [], reported: [], sources: [] })
    }
  }, [])

  const admin = auth.isAdmin
  useEffect(() => { if (admin) load() }, [admin, load])

  if (!auth.ready || (auth.user && !auth.accessReady)) {
    return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  }
  if (!admin) {
    return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>
  }

  const published = data?.published || []
  const review = data?.review || []
  const reported = data?.reported || []
  const sources = data?.sources || []

  const counts = {
    published: published.filter(e => !e.is_hidden).length,
    review: review.length,
    reported: reported.length,
    sources: sources.filter(s => s.status === 'active').length,
  }

  async function runAction(key, payload) {
    setBusy(key)
    setError('')
    try {
      await apiCall('POST', '/api/social/sweep-admin', payload)
      await load()
    } catch (e) {
      setError(e?.message || 'Action failed')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="page-content mx-auto space-y-4" data-testid="admin-discovery">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <div className="mt-1 flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Event discovery</h1>
          <button type="button" onClick={load} className="touch rounded-control bg-raised px-3 text-sm">Refresh</button>
        </div>
        <p className="text-sm text-gray-400">Auto-published sweep events, held review queue, user reports, and growing source accounts.</p>
      </div>

      <div className="flex gap-1 overflow-x-auto rounded-full bg-raised p-1" role="tablist">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-semibold ${tab === k ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}
          >
            <span>{label}</span>
            {counts[k] > 0 && (
              <span className="min-w-[20px] rounded-full bg-black/20 px-1.5 text-[11px] leading-5">{counts[k]}</span>
            )}
          </button>
        ))}
      </div>

      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}

      {!data ? (
        <p className="p-4 text-sm text-gray-400">Loading…</p>
      ) : tab === 'published' ? (
        <PublishedTab items={published} busy={busy} onUnpublish={id => runAction(`unpub:${id}`, { action: 'unpublish', event_id: id })} />
      ) : tab === 'review' ? (
        <ReviewTab
          items={review}
          busy={busy}
          onPublish={(id, edits) => runAction(`pub:${id}`, { action: 'publish_queue', id, edits })}
          onDiscard={id => runAction(`disc:${id}`, { action: 'discard_queue', id })}
        />
      ) : tab === 'reported' ? (
        <ReportedTab
          items={reported}
          busy={busy}
          onResolve={(eventId, resolution) => runAction(`rep:${eventId}:${resolution}`, { action: 'resolve_reports', event_id: eventId, resolution })}
        />
      ) : (
        <SourcesTab
          items={sources}
          busy={busy}
          onUpsert={source => runAction('src:save', { action: 'upsert_source', source })}
          onDelete={id => runAction(`src:del:${id}`, { action: 'delete_source', id })}
        />
      )}
    </div>
  )
}

function PublishedTab({ items, busy, onUnpublish }) {
  if (!items.length) return <div className="card p-5 text-center text-sm text-gray-400">No auto-published events yet.</div>
  return (
    <div className="space-y-3">
      {items.map(ev => (
        <div key={ev.id} className="card flex items-start gap-3 p-3.5">
          {ev.flyer_url && (
            <img src={flyerSrc(ev.flyer_url, { w: 160 })} alt="" className="h-20 w-16 shrink-0 rounded-lg object-cover bg-white/5" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <Link to={`/e/${ev.id}`} className="truncate font-semibold text-foreground hover:text-primary">{ev.title || 'Untitled'}</Link>
              {ev.is_hidden && <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-gray-300">Hidden</span>}
            </div>
            <p className="text-xs text-gray-400">{fmtDate(ev.event_date)} · {ev.venue || ev.venue_address || 'No venue'}</p>
            {ev.source_url && (
              <a href={ev.source_url} target="_blank" rel="noreferrer" className="inline-block text-xs text-primary underline">Source post</a>
            )}
          </div>
          {!ev.is_hidden && (
            <button
              type="button"
              disabled={busy === `unpub:${ev.id}`}
              onClick={() => onUnpublish(ev.id)}
              className="touch shrink-0 rounded-control bg-red-500/20 px-3 text-xs font-semibold text-red-300 hover:bg-red-500/30 disabled:opacity-50"
            >
              {busy === `unpub:${ev.id}` ? '…' : 'Unpublish'}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

function ReviewTab({ items, busy, onPublish, onDiscard }) {
  if (!items.length) return <div className="card p-5 text-center text-sm text-gray-400">Review queue is empty.</div>
  return (
    <div className="space-y-3">
      {items.map(item => <ReviewCard key={item.id} item={item} busy={busy} onPublish={onPublish} onDiscard={onDiscard} />)}
    </div>
  )
}

function ReviewCard({ item, busy, onPublish, onDiscard }) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(item.title || '')
  const [date, setDate] = useState(fmtDate(item.event_date) === '—' ? '' : fmtDate(item.event_date))
  const [venueName, setVenueName] = useState(item.venue_name || '')
  const [address, setAddress] = useState(item.venue_address || '')
  const [city, setCity] = useState(item.city || '')

  return (
    <div className="card space-y-3 p-3.5">
      <div className="flex items-start gap-3">
        {item.flyer_url && (
          <img src={flyerSrc(item.flyer_url, { w: 160 })} alt="" className="h-24 w-20 shrink-0 rounded-lg object-cover bg-white/5" />
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{title || 'Untitled'}</span>
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] text-amber-300">{item.reason}</span>
          </div>
          <p className="text-xs text-gray-400">{date || 'No date'} · {venueName || address || 'No venue'}{city ? ` (${city})` : ''}</p>
          {item.source_handle && <p className="text-xs text-gray-400">From @{item.source_handle}</p>}
          {item.source_permalink && (
            <a href={item.source_permalink} target="_blank" rel="noreferrer" className="inline-block text-xs text-primary underline">Source post</a>
          )}
        </div>
      </div>

      {editing && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Title" className="rounded-lg bg-white/5 px-3 py-2 text-sm ring-1 ring-white/10" />
          <input value={date} onChange={e => setDate(e.target.value)} placeholder="YYYY-MM-DD" className="rounded-lg bg-white/5 px-3 py-2 text-sm ring-1 ring-white/10" />
          <input value={venueName} onChange={e => setVenueName(e.target.value)} placeholder="Venue name" className="rounded-lg bg-white/5 px-3 py-2 text-sm ring-1 ring-white/10" />
          <input value={address} onChange={e => setAddress(e.target.value)} placeholder="Venue address" className="rounded-lg bg-white/5 px-3 py-2 text-sm ring-1 ring-white/10" />
          <input value={city} onChange={e => setCity(e.target.value)} placeholder="City" className="rounded-lg bg-white/5 px-3 py-2 text-sm ring-1 ring-white/10" />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy === `pub:${item.id}`}
          onClick={() => onPublish(item.id, { title, event_date: date, venue_name: venueName, venue_address: address, city })}
          className="touch rounded-control bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy === `pub:${item.id}` ? '…' : 'Publish'}
        </button>
        <button
          type="button"
          onClick={() => setEditing(v => !v)}
          className="touch rounded-control bg-raised px-3 text-xs text-gray-200"
        >
          {editing ? 'Hide edits' : 'Edit basics'}
        </button>
        <button
          type="button"
          disabled={busy === `disc:${item.id}`}
          onClick={() => onDiscard(item.id)}
          className="touch rounded-control bg-white/5 px-3 text-xs text-gray-400 hover:text-red-300 disabled:opacity-50"
        >
          Discard
        </button>
      </div>
    </div>
  )
}

function ReportedTab({ items, busy, onResolve }) {
  if (!items.length) return <div className="card p-5 text-center text-sm text-gray-400">No open event reports.</div>
  return (
    <div className="space-y-3">
      {items.map(g => (
        <div key={g.event_id} className="card space-y-3 p-3.5">
          <div className="flex items-start gap-3">
            {g.event?.flyer_url && (
              <img src={flyerSrc(g.event.flyer_url, { w: 160 })} alt="" className="h-20 w-16 shrink-0 rounded-lg object-cover bg-white/5" />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/e/${g.event_id}`} className="font-semibold hover:text-primary">{g.event?.title || g.event_id}</Link>
                <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[11px] text-red-300">{g.report_count} {g.report_count === 1 ? 'report' : 'reports'}</span>
                {g.event?.hidden_by_reports && <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] text-amber-300">Auto-hidden</span>}
              </div>
              <p className="text-xs text-gray-400">{fmtDate(g.event?.event_date)} · {g.event?.venue || g.event?.venue_address || 'No venue'}</p>
            </div>
          </div>
          <ul className="space-y-1 text-xs text-gray-300">
            {g.reports.map(r => (
              <li key={r.id} className="rounded-lg bg-white/[0.04] px-2.5 py-1.5">
                <span className="font-semibold text-primary">{REASON_LABEL[r.reason] || r.reason}</span>
                {r.note ? <span className="text-gray-300"> — {r.note}</span> : null}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy === `rep:${g.event_id}:clear`}
              onClick={() => onResolve(g.event_id, 'clear')}
              className="touch rounded-control bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            >
              Clear &amp; restore
            </button>
            <button
              type="button"
              disabled={busy === `rep:${g.event_id}:unpublish`}
              onClick={() => onResolve(g.event_id, 'unpublish')}
              className="touch rounded-control bg-red-500/20 px-3 text-xs font-semibold text-red-300 disabled:opacity-50"
            >
              Unpublish
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

function SourcesTab({ items, busy, onUpsert, onDelete }) {
  const [filter, setFilter] = useState('')
  const [handle, setHandle] = useState('')
  const [kind, setKind] = useState('promoter')
  const [city, setCity] = useState('Detroit')
  const [platform, setPlatform] = useState('instagram')

  const filtered = items.filter(s => {
    if (!filter.trim()) return true
    const q = filter.toLowerCase()
    return s.handle.toLowerCase().includes(q) || (s.city || '').toLowerCase().includes(q) || (s.kind || '').toLowerCase().includes(q)
  })

  function submitAdd(e) {
    e.preventDefault()
    if (!handle.trim()) return
    onUpsert({ handle: handle.trim(), platform, kind, city: city.trim(), status: 'active' })
    setHandle('')
  }

  return (
    <div className="space-y-3">
      <form onSubmit={submitAdd} className="card grid grid-cols-1 gap-2 p-3.5 sm:grid-cols-5">
        <input value={handle} onChange={e => setHandle(e.target.value)} placeholder="@handle" className="rounded-lg bg-white/5 px-3 py-2 text-sm ring-1 ring-white/10 sm:col-span-2" />
        <select value={kind} onChange={e => setKind(e.target.value)} className="rounded-lg bg-white/5 px-2.5 py-2 text-sm ring-1 ring-white/10">
          <option value="dj">DJ</option>
          <option value="promoter">Promoter</option>
          <option value="venue">Venue</option>
          <option value="sound">Sound</option>
          <option value="listing">Listing</option>
        </select>
        <input value={city} onChange={e => setCity(e.target.value)} placeholder="City" className="rounded-lg bg-white/5 px-3 py-2 text-sm ring-1 ring-white/10" />
        <button type="submit" disabled={busy === 'src:save' || !handle.trim()} className="touch rounded-control bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          Add source
        </button>
        <input type="hidden" value={platform} onChange={e => setPlatform(e.target.value)} />
      </form>

      <input
        value={filter}
        onChange={e => setFilter(e.target.value)}
        placeholder={`Filter ${items.length} sources by handle, city, or kind…`}
        className="w-full rounded-xl bg-raised px-3.5 py-2.5 text-sm ring-1 ring-white/10"
      />

      <div className="space-y-2">
        {filtered.map(s => (
          <div key={s.id} className="card flex items-center justify-between gap-3 p-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">@{s.handle}</span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-gray-300">{s.kind}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${s.status === 'active' ? 'bg-emerald-500/20 text-emerald-300' : s.status === 'dormant' ? 'bg-amber-500/20 text-amber-300' : 'bg-white/10 text-gray-400'}`}>{s.status}</span>
              </div>
              <p className="text-xs text-gray-400">
                {s.city || 'No city'} · {s.platform} · Last event: {fmtDate(s.last_event_at)} · Added: {s.added_by}
              </p>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <button
                type="button"
                onClick={() => onUpsert({ ...s, status: s.status === 'active' ? 'disabled' : 'active' })}
                className="touch rounded-control bg-raised px-2.5 text-xs text-gray-200"
              >
                {s.status === 'active' ? 'Pause' : 'Activate'}
              </button>
              <button
                type="button"
                disabled={busy === `src:del:${s.id}`}
                onClick={() => onDelete(s.id)}
                className="touch rounded-control bg-white/5 px-2.5 text-xs text-gray-400 hover:text-red-300"
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
