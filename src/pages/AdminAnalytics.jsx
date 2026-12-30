import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { todayKey, formatDay } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { ACTIONS, RANGES, TRACKING_STARTED, VERCEL_ANALYTICS_URL, SEARCH_CONSOLE_URL, buildAnalytics, buildSales, buildFunnel, channelLabel, money } from '../lib/adminAnalytics'
import ShareResults from '../components/ShareResults'
import { loadSummary, loadTopEvents, loadSales, loadSalesTop, loadCheckoutConversion, isMissingRpc } from '../lib/adminAnalyticsApi'
import { buildConversionRows } from '../lib/funnelConversion'

// Admin "Analytics": what people DO on the site, from our own database (shares, link opens, ticket / reserve taps, calendar saves;
// tracking started Dec 14, 2026). Page views, visitors and search traffic live in Vercel and Search Console (link cards at the bottom).
// Uses the admin RPCs admin_action_summary / admin_action_top_events with the signed-in session (both refuse non-admins). The previous
// period is the same RPC asked for twice the range and split in the browser (src/lib/adminAnalytics.js). No api/ file, no new SQL.
export default function AdminAnalytics() {
  const auth = useAuth()
  const admin = auth.isAdmin
  const [days, setDays] = useState(30)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [topAction, setTopAction] = useState('share')
  const [top, setTop] = useState(null)
  const [topError, setTopError] = useState('')
  const today = todayKey('America/Detroit')
  // paid tickets: null = loading, 'missing' = the SQL isn't applied yet (those parts are hidden), else rows
  const [salesRows, setSalesRows] = useState(null)
  const [salesTop, setSalesTop] = useState(null)
  const [conversionRows, setConversionRows] = useState(null)

  useEffect(() => {
    if (!admin) return
    let live = true
    setRows(null); setError('')
    loadSummary(days).then(r => { if (live) setRows(r || []) }, e => { if (live) { setError(isMissingRpc(e) ? 'missing' : (e?.message || 'Could not load analytics')); setRows([]) } })
    return () => { live = false }
  }, [days, admin])
  useEffect(() => {
    if (!admin) return
    let live = true
    setTop(null); setTopError('')
    loadTopEvents(topAction, days, 10).then(r => { if (live) setTop(r || []) }, e => { if (live) { setTopError(isMissingRpc(e) ? '' : (e?.message || 'Could not load top events')); setTop([]) } })
    return () => { live = false }
  }, [topAction, days, admin])

  useEffect(() => {
    if (!admin) return
    let live = true
    setSalesRows(null); setSalesTop(null)
    loadSales(days).then(r => { if (live) setSalesRows(r || []) }, e => { if (live) setSalesRows(isMissingRpc(e) ? 'missing' : []) })
    loadSalesTop(days, 10).then(r => { if (live) setSalesTop(r || []) }, () => { if (live) setSalesTop([]) })
    loadCheckoutConversion(days, 20).then(r => { if (live) setConversionRows(buildConversionRows(r || [])) }, e => { if (live) setConversionRows(isMissingRpc(e) ? 'missing' : []) })
    return () => { live = false }
  }, [days, admin])

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!admin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>
  return <AnalyticsView days={days} onDays={setDays} rows={rows} error={error} today={today} topAction={topAction} onTopAction={setTopAction} top={top} topError={topError} salesRows={salesRows} salesTop={salesTop} conversionRows={conversionRows} />
}

const pill = (on) => `flex min-h-[40px] flex-1 items-center justify-center rounded-full px-2 text-sm font-semibold ${on ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`

// Presentational (also used for the mocked screenshot): all data comes in as props.
export function AnalyticsView({ days, onDays, rows, error, today, topAction, onTopAction, top, topError, salesRows = 'missing', salesTop = null, conversionRows = null }) {
  const sales = useMemo(() => (Array.isArray(salesRows) ? buildSales(salesRows, days, today) : null), [salesRows, days, today])
  const data = useMemo(() => (rows ? buildAnalytics(rows, days, today) : null), [rows, days, today])
  const [series, setSeries] = useState('all')
  return (
    <div className="page-content mx-auto space-y-4 pb-8" data-testid="admin-analytics">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight"><BarsIcon className="text-primary" /> Analytics</h1>
      </div>
      <div className="flex gap-1 rounded-full bg-raised p-1" role="tablist" aria-label="Date range">
        {RANGES.map(d => <button key={d} type="button" role="tab" aria-selected={days === d} onClick={() => onDays(d)} className={pill(days === d)} data-testid={`range-${d}`}>{d} days</button>)}
      </div>
      {error === 'missing' && <p className="card p-3 text-sm text-gray-300" role="status">The tracking tables aren’t set up in the database yet, so there’s nothing to show.</p>}
      {error && error !== 'missing' && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {!data ? <p className="text-sm text-gray-400" role="status">Loading…</p> : (
        <>
          {data.empty && !error && (
            <div className="card p-4 text-sm text-gray-300" data-testid="analytics-empty">
              <p className="font-semibold text-white">Nothing counted yet</p>
              <p className="mt-1 text-gray-400">Tracking started {TRACKING_STARTED}. Shares, link opens, ticket and Reserve taps and calendar saves appear here as people use the site.</p>
            </div>
          )}
          <section className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Totals">
            {ACTIONS.map((a, i) => <Tile key={a.key} label={a.label} value={data.cur[a.key]} change={data.change[a.key]} wide={!sales && i === ACTIONS.length - 1} />)}
            {sales && <Tile label="Paid tickets" value={sales.cur.paid_tickets} change={sales.change.paid_tickets} testId="paid-tickets-tile" />}
            {sales && <Tile label="Revenue" value={sales.cur.gross_cents} change={sales.change.gross_cents} format={money} testId="revenue-tile" />}
          </section>
          {sales && (sales.cur.refunded_cents > 0 || sales.cur.refunded_tickets > 0) && (
            <p className="-mt-2 px-1 text-xs text-gray-500" data-testid="refunds-note">Refunded in this period: {sales.cur.refunded_tickets} {sales.cur.refunded_tickets === 1 ? 'ticket' : 'tickets'}, {money(sales.cur.refunded_cents)}. Revenue is before refunds.</p>
          )}
          {sales && <Funnel steps={buildFunnel(data.cur.share_open, data.cur.ticket_tap, sales.cur.paid_orders)} />}
          <section className="card space-y-3 p-3" aria-label="Daily trend">
            <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Per day</h2><span className="text-xs text-gray-500">Detroit time</span></div>
            <div className="flex flex-wrap gap-1.5">
              {[{ key: 'all', label: 'All' }, ...ACTIONS, ...(sales ? [{ key: 'revenue', label: 'Revenue' }, { key: 'paid_tickets', label: 'Paid tickets' }] : [])].map(a => (
                <button key={a.key} type="button" onClick={() => setSeries(a.key)} aria-pressed={series === a.key}
                  className={`min-h-[32px] rounded-full px-3 text-xs font-semibold ${series === a.key ? 'bg-primary text-primary-foreground' : 'bg-raised text-gray-300'}`}>{a.label}</button>
              ))}
            </div>
            {series === 'revenue' && sales ? <TrendChart keys={data.keys} values={sales.series.revenue} label="Revenue" format={money} />
              : series === 'paid_tickets' && sales ? <TrendChart keys={data.keys} values={sales.series.tickets} label="Paid tickets" />
              : <TrendChart keys={data.keys} values={data.series[series] || data.series.all} label={series === 'all' ? 'All actions' : ACTIONS.find(a => a.key === series)?.label} />}
          </section>
          <section className="grid gap-3" aria-label="Channels">
            <ChannelCard title="Shares by channel" rows={data.channels.share} hint="Which button people used to share." />
            <ChannelCard title="Link opens by channel" rows={data.channels.share_open} hint="Which shared links brought people back (tagged links only)." />
          </section>
          {/* which button and which promoter / DJ brought visits, RSVPs and sales (needs migration 20270108000000_share_attribution.sql; says so until then) */}
          <ShareResults mode="admin" days={days} />
          <section className="card space-y-3 p-3" aria-label="Top events">
            <h2 className="text-sm font-semibold">Top events</h2>
            <div className="flex flex-wrap gap-1.5">
              {ACTIONS.map(a => (
                <button key={a.key} type="button" onClick={() => onTopAction(a.key)} aria-pressed={topAction === a.key}
                  className={`min-h-[32px] rounded-full px-3 text-xs font-semibold ${topAction === a.key ? 'bg-primary text-primary-foreground' : 'bg-raised text-gray-300'}`}>{a.label}</button>
              ))}
            </div>
            {topError && <p className="text-sm text-red-400" role="alert">{topError}</p>}
            {top === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
              : top.length === 0 ? <p className="text-sm text-gray-400">No events yet for this range.</p>
              : <ol className="divide-y divide-white/10" data-testid="top-events">{top.map((t, i) => <TopRow key={t.event_id} i={i + 1} t={t} />)}</ol>}
          </section>
          {sales && (
            <section className="card space-y-3 p-3" aria-label="Top events by paid tickets">
              <h2 className="text-sm font-semibold">Top events by paid tickets</h2>
              {salesTop === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
                : salesTop.length === 0 ? <p className="text-sm text-gray-400">No paid tickets in this range.</p>
                : <ol className="divide-y divide-white/10" data-testid="top-paid-events">{salesTop.map((t, i) => <PaidTopRow key={t.event_id} i={i + 1} t={t} />)}</ol>}
            </section>
          )}
          {conversionRows !== 'missing' && (
            <section className="card space-y-3 p-3" aria-label="Checkout conversion by event" data-testid="checkout-conversion">
              <h2 className="text-sm font-semibold">Checkout conversion by event</h2>
              <p className="text-xs text-gray-400">Paid orders compared with event page views and ticket picker opens in this range.</p>
              {conversionRows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
                : conversionRows.length === 0 ? <p className="text-sm text-gray-400">No checkout activity in this range.</p>
                : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-gray-400">
                        <tr>
                          <th className="py-1.5 pr-2 font-medium">Event</th>
                          <th className="py-1.5 pr-2 text-right font-medium">Page views</th>
                          <th className="py-1.5 pr-2 text-right font-medium">Picker opens</th>
                          <th className="py-1.5 pr-2 text-right font-medium">Paid orders</th>
                          <th className="py-1.5 pr-2 text-right font-medium">Picker → paid</th>
                          <th className="py-1.5 text-right font-medium">Page → paid</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {conversionRows.map((c) => (
                          <tr key={c.event_id}>
                            <td className="py-1.5 pr-2"><Link to={'/e/' + c.event_id} className="hover:underline">{c.title}</Link></td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{c.landingViews.toLocaleString('en-US')}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{c.pickerViews.toLocaleString('en-US')}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{c.paidOrders.toLocaleString('en-US')}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{c.pickerToPaidPct === null ? '–' : c.pickerToPaidPct + '%'}</td>
                            <td className="py-1.5 text-right tabular-nums">{c.landingToPaidPct === null ? '–' : c.landingToPaidPct + '%'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
            </section>
          )}
        </>
      )}
      <section className="grid gap-2" aria-label="Traffic elsewhere">
        <LinkCard href={VERCEL_ANALYTICS_URL} title="Vercel Web Analytics" sub="Page views, visitors, top pages, where people come from" />
        <LinkCard href={SEARCH_CONSOLE_URL} title="Google Search Console" sub="Searches, clicks and indexing for highenergy.app" />
      </section>
    </div>
  )
}

function Tile({ label, value, change, wide, format, testId = 'analytics-tile' }) {
  const tone = change === null ? 'text-primary' : change > 0 ? 'text-emerald-400' : change < 0 ? 'text-red-400' : 'text-gray-500'
  const text = change === null ? 'new' : change > 0 ? `▲ ${change}%` : change < 0 ? `▼ ${Math.abs(change)}%` : '–'
  return (
    <div className={`card p-3 ${wide ? 'col-span-2' : ''}`} data-testid={testId}>
      <p className="text-xs text-gray-400">{label}</p>
      <p className="mt-0.5 flex items-baseline gap-2"><span className="text-2xl font-semibold tabular-nums">{format ? format(value) : value.toLocaleString('en-US')}</span><span className={`text-xs font-semibold ${tone}`}>{text}</span></p>
      <p className="text-[11px] text-gray-500">vs the previous period</p>
    </div>
  )
}

// Plain SVG bars. Scales to the width of the card; the max is printed so the bars mean something.
function TrendChart({ keys, values, label, format }) {
  const max = Math.max(1, ...values)
  const W = 300, H = 90, n = values.length, bw = W / n, gap = n > 45 ? 0.3 : 1
  const total = values.reduce((s, v) => s + v, 0)
  const short = (k) => { const [, m, d] = k.split('-'); return `${Number(m)}/${Number(d)}` }
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-28 w-full" role="img" aria-label={`${label}: ${total} in ${n} days, up to ${max} a day`} preserveAspectRatio="none" data-testid="trend-chart">
        <line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} stroke="currentColor" className="text-white/15" strokeWidth="1" />
        {values.map((v, i) => v > 0 && <rect key={keys[i]} x={i * bw + gap / 2} y={H - (v / max) * (H - 4)} width={Math.max(bw - gap, 0.5)} height={(v / max) * (H - 4)} rx="1" className="fill-primary"><title>{`${short(keys[i])}: ${format ? format(v) : v}`}</title></rect>)}
      </svg>
      <div className="mt-1 flex justify-between text-[11px] text-gray-500"><span>{short(keys[0])}</span><span>peak {format ? format(max) : max} a day</span><span>{short(keys[n - 1])}</span></div>
    </div>
  )
}

function ChannelCard({ title, rows, hint }) {
  const max = Math.max(1, ...rows.map(r => r.n))
  return (
    <div className="card p-3" data-testid="channel-card">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="text-xs text-gray-500">{hint}</p>
      {rows.length === 0 ? <p className="mt-2 text-sm text-gray-400">None yet.</p> : (
        <ul className="mt-2 space-y-2">
          {rows.map(r => (
            <li key={r.channel}>
              <div className="flex items-baseline justify-between gap-2 text-sm"><span className="min-w-0 truncate">{channelLabel(r.channel)}</span><span className="tabular-nums text-gray-300">{r.n}</span></div>
              <div className="mt-1 h-1.5 rounded-full bg-raised"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${Math.max(4, Math.round((r.n / max) * 100))}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function TopRow({ i, t }) {
  const date = t.event_date ? formatDay(t.event_date) : ''
  const title = eventTitle({ title: t.title }) || 'Untitled event'
  return (
    <li>
      <Link to={`/e/${t.event_id}`} className="flex min-h-[52px] items-center gap-3 py-2" data-testid="top-event">
        <span className="w-5 shrink-0 text-center text-xs text-gray-500">{i}</span>
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{title}</span>{date && <span className="block text-xs text-gray-500">{date}</span>}</span>
        <span className="shrink-0 text-right"><span className="block text-sm font-semibold tabular-nums">{Number(t.n)}</span><span className="block text-[11px] text-gray-500">{Number(t.sessions)} {Number(t.sessions) === 1 ? 'visitor' : 'visitors'}</span></span>
      </Link>
    </li>
  )
}

function LinkCard({ href, title, sub }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="card flex min-h-[56px] items-center justify-between gap-3 p-3" data-testid="analytics-link">
      <span className="min-w-0"><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-gray-400">{sub}</span></span>
      <span className="shrink-0 text-primary" aria-hidden="true">↗</span>
    </a>
  )
}

function Funnel({ steps }) {
  const max = Math.max(1, ...steps.map(s => s.n))
  return (
    <section className="card p-3" aria-label="Funnel" data-testid="funnel">
      <h2 className="text-sm font-semibold">From shared link to paid order</h2>
      <ol className="mt-2 space-y-2">
        {steps.map(s => (
          <li key={s.key}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">{s.label}{s.pct !== null && <span className="ml-1.5 text-xs text-gray-500">{s.pct}% of previous</span>}</span>
              <span className="tabular-nums text-gray-300">{s.n.toLocaleString('en-US')}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-raised"><div className="h-1.5 rounded-full bg-primary" style={{ width: s.n > 0 ? Math.max(4, Math.round((s.n / max) * 100)) + '%' : '0%' }} /></div>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[11px] text-gray-500">Link opens only count tagged share links. Ticket taps include taps that lead to an outside ticket site.</p>
    </section>
  )
}

function PaidTopRow({ i, t }) {
  const date = t.event_date ? formatDay(t.event_date) : ''
  const title = eventTitle({ title: t.title }) || 'Untitled event'
  return (
    <li>
      <Link to={'/e/' + t.event_id} className="flex min-h-[52px] items-center gap-3 py-2" data-testid="top-paid-event">
        <span className="w-5 shrink-0 text-center text-xs text-gray-500">{i}</span>
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{title}</span>{date && <span className="block text-xs text-gray-500">{date}</span>}</span>
        <span className="shrink-0 text-right"><span className="block text-sm font-semibold tabular-nums">{Number(t.paid_tickets)} {Number(t.paid_tickets) === 1 ? 'ticket' : 'tickets'}</span><span className="block text-[11px] text-gray-500">{money(t.gross_cents)}</span></span>
      </Link>
    </li>
  )
}

const BarsIcon = (p) => (<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}><path d="M5 20V11M12 20V4M19 20v-6" /></svg>)
