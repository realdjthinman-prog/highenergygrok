import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { formatDay } from '../lib/eventTime'
import { formatMoney } from '../lib/featured'
import { adminFeatured, adminSetFeaturedPrice, adminStopFeature } from '../lib/featuredApi'

const STATUS = { active: 'Active', pending: 'Waiting for payment', expired: 'Ended', stopped: 'Stopped', refunded: 'Refunded' }
const range = (a, b) => (a === b ? formatDay(a) : `${formatDay(a)} – ${formatDay(b)}`)

// /admin/featured : the price per day for "Feature this event" (0 = free), and every feature with a Stop button (no refund).
export default function AdminFeatured() {
  const auth = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [notReady, setNotReady] = useState(false)
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState('')
  const [saved, setSaved] = useState('')
  const load = useCallback(async () => {
    setError('')
    try {
      const d = await adminFeatured()
      setData(d); setPrice(((d?.price?.price_per_day_cents || 0) / 100).toFixed(2))
    } catch (e) {
      if (e?.code === 'not_ready') { setNotReady(true); setData({ purchases: [] }) } else { setError(e?.message || 'Could not load'); setData({ purchases: [] }) }
    }
  }, [])
  useEffect(() => { if (auth.isAdmin) load() }, [auth.isAdmin, load])

  async function savePrice(e) {
    e.preventDefault()
    const cents = Math.round(Number(price) * 100)
    if (!Number.isFinite(cents) || cents < 0) return setError('Enter a price, e.g. 0 or 10.00')
    setBusy('price'); setError(''); setSaved('')
    try { await adminSetFeaturedPrice(cents); setSaved(cents === 0 ? 'Saved. Featuring is free.' : `Saved. ${formatMoney(cents)} a day.`); await load() } catch (err) { setError(err?.message || 'Could not save') }
    setBusy('')
  }
  async function stop(p) {
    if (!window.confirm(`Stop featuring “${p.event_title || 'this event'}” now? There is no refund.`)) return
    setBusy(p.id); setError('')
    try { await adminStopFeature(p.id); await load() } catch (err) { setError(err?.message || 'Could not stop it') }
    setBusy('')
  }

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.isAdmin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>
  const list = data?.purchases || []
  const cents = Math.round(Number(price) * 100) || 0

  return (
    <div className="page-content mx-auto space-y-4" data-testid="admin-featured">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Featured events</h1>
        <p className="mt-1 text-sm text-gray-400">Promoters feature an event from My events, for whole days (Detroit time). It goes live straight away: pinned in the swiper (2 at a time) and highlighted on the calendar (3 a day), rotating when there are more.</p>
      </div>
      {notReady && <p className="card p-3 text-sm text-amber-300" role="status">Featured events are not switched on yet: the database update has not been applied.</p>}
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      <form onSubmit={savePrice} className="card space-y-2 p-4">
        <label className="block text-sm font-medium" htmlFor="featured-price">Price per day (USD)</label>
        <div className="flex gap-2">
          <input id="featured-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} disabled={notReady}
            className="min-h-[44px] w-32 rounded-control bg-raised px-3 text-base ring-1 ring-white/10" data-testid="featured-price" />
          <button type="submit" disabled={busy === 'price' || notReady} className="touch rounded-control bg-brand px-4 text-sm font-bold text-brand-fg disabled:opacity-50">Save</button>
        </div>
        <p className="text-xs text-gray-400">{cents === 0 ? '0 = free: “Feature this event” goes live with no payment.' : 'Above 0, promoters pay on Stripe’s page before it goes live.'}</p>
        {cents > 0 && data && !data.paid_ok && <p className="text-xs text-amber-300" data-testid="featured-paid-off">Card payments for featuring are not switched on for this deployment{data.mode === 'live' ? ' (live Stripe needs FEATURED_LIVE_PAYMENTS=on)' : ''}, so paid features will be refused.</p>}
        {data?.mode === 'test' && <p className="text-xs text-gray-400">Stripe is in test mode here.</p>}
        {saved && <p className="text-xs text-primary" role="status">{saved}</p>}
      </form>
      <section className="space-y-2">
        <h2 className="font-semibold">Features</h2>
        {data === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
          : list.length === 0 ? <p className="card p-4 text-sm text-gray-400">No features yet.</p>
          : <ul className="space-y-2">{list.map(p => (
            <li key={p.id} className={`card flex items-center gap-3 p-3 ${p.live_now ? 'ring-1 ring-primary/50' : ''}`} data-testid="featured-row">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{p.event_title || 'Event'}</p>
                <p className="text-xs text-gray-400">{range(p.start_day, p.end_day)} · {p.days} day{p.days === 1 ? '' : 's'} · {p.amount_cents ? formatMoney(p.amount_cents, p.currency) : 'Free'}{p.livemode === false ? ' · test' : ''}</p>
                <p className={`text-xs ${p.live_now ? 'text-primary' : 'text-gray-400'}`}>{p.live_now ? 'Showing now' : STATUS[p.status] || p.status}</p>
              </div>
              {(p.status === 'active' || p.status === 'pending') && <button type="button" onClick={() => stop(p)} disabled={busy === p.id} className="touch shrink-0 rounded-control bg-raised px-3 text-sm text-red-300">Stop</button>}
            </li>
          ))}</ul>}
      </section>
    </div>
  )
}
