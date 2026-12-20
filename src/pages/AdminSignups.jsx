import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { currentAccessToken } from '../lib/auth'

// /admin/signups : recent user sign-ups and how they signed in (Google, email, phone, Facebook, Apple, ...).
// Data comes from GET /api/admin/ideas?action=signups (admin only), which reads Supabase Auth server-side and returns safe fields only.

const input = 'min-h-[44px] w-full rounded-control bg-raised px-3 text-base ring-1 ring-white/10 focus:outline-none focus:ring-brand/60'
const btn = 'touch rounded-control bg-raised px-3 text-sm font-semibold disabled:opacity-50'

const LABELS = { google: 'Google', email: 'Email', phone: 'Phone', facebook: 'Facebook', apple: 'Apple', twitter: 'X', x: 'X', github: 'GitHub', azure: 'Microsoft', discord: 'Discord', anonymous: 'Guest' }
export const providerLabel = (p) => LABELS[p] || (p ? p.charAt(0).toUpperCase() + p.slice(1) : 'Unknown')
const BASE = ['google', 'email', 'phone', 'facebook', 'apple']

const when = (iso) => {
  if (!iso) return '—'
  try { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Detroit', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) } catch { return iso }
}
const digits = (s) => String(s || '').replace(/\D/g, '')
const prettyPhone = (p) => {
  const d = digits(p)
  const n = d.length === 11 && d[0] === '1' ? d.slice(1) : d
  return n.length === 10 ? '(' + n.slice(0, 3) + ') ' + n.slice(3, 6) + '-' + n.slice(6) : (p ? (String(p).startsWith('+') ? p : '+' + p) : '')
}

async function loadSignups() {
  const token = await currentAccessToken()
  const res = await fetch('/api/admin/ideas?action=signups', { method: 'GET', credentials: 'same-origin', headers: { authorization: 'Bearer ' + (token || '') } })
  const j = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('Admins only.')
    throw new Error(j?.message || 'Could not load sign-ups (' + res.status + ')')
  }
  return j || { users: [], provider_counts: {}, total: 0 }
}

function Badge({ p }) {
  const google = p === 'google'
  return (
    <span className={'inline-flex items-center rounded-full px-2 text-[11px] font-bold leading-5 ' + (google ? 'bg-white text-black' : 'bg-brand/20 text-brand')} data-testid={'provider-badge-' + p}>
      {providerLabel(p)}
    </span>
  )
}

export default function AdminSignups() {
  const auth = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [provider, setProvider] = useState('all')
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try { setData(await loadSignups()) } catch (e) { setError(e?.message || 'Could not load sign-ups') }
    setLoading(false)
  }, [])
  useEffect(() => { if (auth.isAdmin) load() }, [auth.isAdmin, load])

  const users = useMemo(() => (Array.isArray(data?.users) ? data.users : []), [data])
  const searched = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return users
    const d = digits(t)
    return users.filter((u) => [u.name, u.email, u.phone].some((v) => String(v || '').toLowerCase().includes(t)) || (d.length >= 3 && digits(u.phone).includes(d)))
  }, [users, q])
  const counts = useMemo(() => {
    const c = {}
    for (const p of BASE) c[p] = 0
    for (const u of searched) for (const p of u.providers || []) c[p] = (c[p] || 0) + 1
    return c
  }, [searched])
  const pills = useMemo(() => {
    const extra = Object.keys(counts).filter((p) => !BASE.includes(p)).sort()
    return [...BASE, ...extra]
  }, [counts])
  const shown = useMemo(() => (provider === 'all' ? searched : searched.filter((u) => (u.providers || []).includes(provider))), [searched, provider])

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.isAdmin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>

  const pill = (on) => 'touch rounded-full px-3 text-sm ' + (on ? 'bg-brand font-bold text-brand-fg' : 'bg-raised')

  return (
    <div className="page-content mx-auto space-y-4 pb-10" data-testid="admin-signups">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Sign-ups</h1>
          <p className="mt-1 text-sm text-gray-400">
            {data ? <><span className="font-semibold text-brand" data-testid="signups-total">{data.total}</span> user{data.total === 1 ? '' : 's'} signed up. Newest first.</> : 'Who signed up, and how they signed in.'}
          </p>
        </div>
        <button type="button" onClick={load} disabled={loading} className={btn} data-testid="signups-refresh">{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>

      {error && <p className="card p-3 text-sm text-red-400" role="alert" data-testid="signups-error">{error}</p>}
      {data?.truncated && <p className="card p-3 text-sm text-amber-300" role="status">Showing the {data.loaded} most recently loaded users.</p>}

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by sign-in provider" data-testid="signups-pills">
        <button type="button" role="tab" aria-selected={provider === 'all'} onClick={() => setProvider('all')} className={pill(provider === 'all')} data-testid="signups-pill-all">
          All <span className="opacity-70">{searched.length}</span>
        </button>
        {pills.map((p) => (
          <button key={p} type="button" role="tab" aria-selected={provider === p} onClick={() => setProvider(provider === p ? 'all' : p)} className={pill(provider === p)} data-testid={'signups-pill-' + p}>
            {providerLabel(p)} <span className="opacity-70">{counts[p] || 0}</span>
          </button>
        ))}
      </div>

      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email or phone" aria-label="Search sign-ups" className={input} data-testid="signups-search" />

      {data === null && !error ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : shown.length === 0 ? (data || !error) && <p className="card p-4 text-sm text-gray-400" data-testid="signups-empty">{users.length === 0 ? 'No sign-ups yet.' : 'No sign-ups match.'}</p>
        : (
          <ul className="space-y-2" data-testid="signups-list">
            {shown.map((u) => {
              const contact = [u.email, prettyPhone(u.phone)].filter(Boolean).join(' · ')
              const title = u.name || u.email || prettyPhone(u.phone) || 'Unnamed user'
              return (
                <li key={u.id} className="card flex items-start gap-3 p-3" data-testid="signup-row">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate font-semibold">{title}</p>
                      {(u.providers || []).map((p) => <Badge key={p} p={p} />)}
                      {!u.confirmed && <span className="rounded-full bg-white/10 px-2 text-[11px] leading-5 text-gray-300">Unconfirmed</span>}
                    </div>
                    {contact && contact !== title && <p className="truncate text-sm text-gray-300">{contact}</p>}
                    <p className="mt-0.5 text-xs text-gray-400">Signed up {when(u.created_at)} · Last sign-in {when(u.last_sign_in_at)}</p>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      <p className="text-xs text-gray-500">Times are Detroit time.</p>
    </div>
  )
}
