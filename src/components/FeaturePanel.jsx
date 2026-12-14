import { useEffect, useMemo, useState } from 'react'
import { addDays, firstDay, lastDay, formatDay } from '../lib/eventTime'
import { featureQuote, rangeProblem, defaultRange, detroitToday, formatMoney, MAX_DAYS } from '../lib/featured'
import { loadFeatured, forgetFeatured, startFeature, myFeatures } from '../lib/featuredApi'

// Can this event be featured from My events? (The database checks again: owner / admin, account standing, approved, public, not over.)
export function canFeature(ev, today = detroitToday()) {
  if (!ev || ev.removed_at || ev.status === 'removed') return false
  if (ev.status && ev.status !== 'active') return false
  if (ev.is_hidden === true || ev.is_discontinued === true) return false
  if (ev.moderation_status && ev.moderation_status !== 'approved') return false
  if (ev.main_page_status && ev.main_page_status !== 'approved') return false
  const last = lastDay(ev)
  return !!last && last >= today
}

const dayLabel = (k) => formatDay(k)
const rangeLabel = (a, b) => (a === b ? dayLabel(a) : `${dayLabel(a)} – ${dayLabel(b)}`)

// "Feature this event": pick whole days (America/Detroit), see the total (or Free), confirm. Swiper pin + calendar highlight together.
export default function FeaturePanel({ ev, onClose }) {
  const today = useMemo(() => detroitToday(), [])
  const evFirst = firstDay(ev), evLast = lastDay(ev)
  const init = useMemo(() => defaultRange(today, evFirst, evLast), [today, evFirst, evLast])
  const [first, setFirst] = useState(init.first)
  const [last, setLast] = useState(init.last)
  const [price, setPrice] = useState(null)        // { pricePerDayCents, currency } once loaded
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(null)
  const [mine, setMine] = useState([])
  useEffect(() => {
    let live = true
    loadFeatured({ fresh: true }).then(f => { if (live) setPrice({ pricePerDayCents: f.pricePerDayCents, currency: f.currency }) })
    myFeatures().then(r => { if (live) setMine((r?.purchases || []).filter(p => p.event_id === ev.id && (p.status === 'active' || p.status === 'pending') && p.end_day >= today)) }, () => {})
    return () => { live = false }
  }, [ev.id, today])
  const q = featureQuote(first, last, price?.pricePerDayCents || 0)
  const problem = rangeProblem(first, last, { today, eventLastDay: evLast })
  const maxLast = evLast && evLast < addDays(first || today, MAX_DAYS - 1) ? evLast : addDays(first || today, MAX_DAYS - 1)

  async function submit() {
    if (problem || busy || !price) return
    setBusy(true); setError('')
    try {
      const r = await startFeature(ev.id, first, last)
      if (r?.free) { forgetFeatured(); setDone({ first, last }); setBusy(false); return }
      if (r?.url) { window.location.assign(r.url); return }
      setError('Something went wrong'); setBusy(false)
    } catch (e) { setError(e?.message || 'Something went wrong'); setBusy(false) }
  }

  const input = 'mt-1 block min-h-[44px] w-full rounded-control bg-raised px-3 text-base text-white ring-1 ring-white/10 [color-scheme:dark]'
  return (
    <div className="border-t border-white/10 p-3" data-testid="feature-panel">
      <p className="flex items-center gap-1.5 font-semibold"><span className="text-primary" aria-hidden="true">★</span> Feature this event</p>
      <p className="mt-0.5 text-xs text-gray-400">Pinned near the top of the swiper and highlighted on the calendar, labelled “Featured”. Whole days, Detroit time.</p>
      {mine.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-primary" data-testid="feature-current">
          {mine.map(p => <li key={p.id}>{p.status === 'pending' ? 'Waiting for payment: ' : 'Featured: '}{rangeLabel(p.start_day, p.end_day)}</li>)}
        </ul>
      )}
      {done ? (
        <div className="mt-3 rounded-control border border-primary/40 bg-primary/10 p-3 text-sm" role="status" data-testid="feature-done">
          <p className="font-semibold text-primary">Featured {rangeLabel(done.first, done.last)}</p>
          <p className="mt-0.5 text-gray-300">It shows with a Featured label in the swiper and on the calendar on those days.</p>
          <button type="button" onClick={onClose} className="touch mt-2 rounded-control bg-raised px-3 text-sm">Done</button>
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="text-xs text-gray-400">First day
              <input type="date" className={input} value={first} min={today} max={evLast || undefined} onChange={(e) => { setFirst(e.target.value); if (e.target.value > last) setLast(e.target.value) }} data-testid="feature-first" />
            </label>
            <label className="text-xs text-gray-400">Last day
              <input type="date" className={input} value={last} min={first || today} max={maxLast || undefined} onChange={(e) => setLast(e.target.value)} data-testid="feature-last" />
            </label>
          </div>
          <p className="mt-2 text-sm" data-testid="feature-total">
            {problem ? <span className="text-amber-300">{problem}</span>
              : !price ? <span className="text-gray-400">Checking the price…</span>
              : <>{q.days} day{q.days === 1 ? '' : 's'} · <span className="font-semibold text-primary">{q.free ? 'Free' : (q.days > 1 ? `${formatMoney(q.pricePerDayCents, price.currency)} × ${q.days} = ${formatMoney(q.totalCents, price.currency)}` : formatMoney(q.totalCents, price.currency))}</span></>}
          </p>
          {!q.free && price && !problem && <p className="mt-0.5 text-xs text-gray-400">You pay on Stripe’s secure page. No refunds if the event is cancelled.</p>}
          {error && <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={submit} disabled={!!problem || busy || !price} className="touch rounded-control bg-brand px-4 text-sm font-bold text-brand-fg disabled:opacity-50" data-testid="feature-submit">
              {busy ? 'Working…' : q.free ? 'Feature it' : price ? `Pay ${formatMoney(q.totalCents, price.currency)}` : 'Feature it'}
            </button>
            <button type="button" onClick={onClose} className="touch rounded-control bg-raised px-3 text-sm">Cancel</button>
          </div>
        </>
      )}
    </div>
  )
}
