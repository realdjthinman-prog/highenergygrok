import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { eventTitle } from '../lib/text'
import { formatDay } from '../lib/eventTime'
import { byChannel, byEvent, byRef, conversions, money, totals } from '../lib/shareStats'
import { isMissingRpc, loadMyShareStats, loadShareBreakdown } from '../lib/shareStatsApi'

// Share results: which button (channel) and which promoter / DJ / pass link brought visits, RSVPs, ticket sales and pass claims.
//   mode "admin": every event (pick one to see its channels and referrers), names of promoters, sales.
//   mode "mine":  the signed-in promoter / DJ's own numbers only (their link code and the pass links they made): counts and sales, no guest names.
//   eventId: limit to one event (a promoter's event page). rows: pass the rows in (screenshots / tests); otherwise they are loaded.
// Missing SQL (migration not applied): admin sees one explaining line, a promoter sees nothing.
const GRID = 'grid grid-cols-[minmax(0,1fr)_2.6rem_2.6rem_2.6rem_3.6rem] items-baseline gap-x-2'

function Head({ first }) {
  return <div className={GRID + ' px-0.5 pb-1 text-[10.5px] uppercase tracking-wide text-gray-500'}><span>{first}</span><span className="text-right">Shares</span><span className="text-right">Visits</span><span className="text-right">RSVPs</span><span className="text-right">Sales</span></div>
}

function Line({ name, sub, t, testId }) {
  const extra = [t.orders ? t.orders + (t.orders === 1 ? ' paid order' : ' paid orders') : '', t.pass_claims ? t.pass_claims + (t.pass_claims === 1 ? ' pass claim' : ' pass claims') : ''].filter(Boolean).join(' · ')
  return (
    <li className="py-1.5" data-testid={testId}>
      <div className={GRID + ' text-sm'}>
        <span className="min-w-0 truncate font-medium">{name}</span>
        <span className="text-right tabular-nums text-gray-300">{t.shares}</span>
        <span className="text-right tabular-nums text-gray-300">{t.visits}</span>
        <span className="text-right tabular-nums text-gray-300">{t.rsvps}</span>
        <span className="text-right tabular-nums font-semibold">{money(t.sales_cents)}</span>
      </div>
      {(sub || extra) && <p className="truncate text-[11px] text-gray-500">{[sub, extra].filter(Boolean).join(' · ')}</p>}
    </li>
  )
}

export function Breakdown({ rows, mine = false }) {
  const ch = useMemo(() => byChannel(rows), [rows])
  const rf = useMemo(() => byRef(rows, mine), [rows, mine])
  const all = useMemo(() => totals(rows), [rows])
  return (
    <div className="space-y-4" data-testid="share-breakdown">
      <p className="text-xs text-gray-400" data-testid="share-totals">
        {all.visits} {all.visits === 1 ? 'visit' : 'visits'} · {all.rsvps} {all.rsvps === 1 ? 'RSVP' : 'RSVPs'} · {all.orders} paid {all.orders === 1 ? 'order' : 'orders'}{all.pass_claims ? ' · ' + all.pass_claims + ' pass ' + (all.pass_claims === 1 ? 'claim' : 'claims') : ''} · {money(all.sales_cents)} in sales
      </p>
      <div data-testid="share-by-channel">
        <h3 className="mb-1 text-[13px] font-semibold">By channel</h3>
        <Head first="Button" />
        <ul className="divide-y divide-white/10">{ch.map(t => <Line key={t.key} name={t.label} t={t} testId="share-channel-row" />)}</ul>
      </div>
      <div data-testid="share-by-ref">
        <h3 className="mb-1 text-[13px] font-semibold">{mine ? 'By link' : 'By promoter / DJ'}</h3>
        <Head first={mine ? 'Link' : 'Who shared'} />
        <ul className="divide-y divide-white/10">{rf.map(t => <Line key={t.key || 'none'} name={t.label} t={t} testId="share-ref-row" />)}</ul>
      </div>
      <p className="text-[11px] text-gray-500">RSVPs, orders and sales are credited to the channel and promoter the guest arrived from, for bookings made after they opened the link and signed in.</p>
    </div>
  )
}

export default function ShareResults({ mode = 'admin', days = 90, eventId = null, rows: given = null, title }) {
  const mine = mode === 'mine'
  const [rows, setRows] = useState(given)
  const [state, setState] = useState(given ? 'ready' : 'loading')   // loading | ready | missing | error
  const [pick, setPick] = useState(eventId)
  useEffect(() => {
    if (given) { setRows(given); setState('ready'); return undefined }
    let live = true
    setState('loading')
    ;(mine ? loadMyShareStats(days, eventId) : loadShareBreakdown(days, eventId)).then(
      r => { if (live) { setRows(r); setState('ready') } },
      e => { if (live) setState(isMissingRpc(e) ? 'missing' : 'error') })
    return () => { live = false }
  }, [mine, days, eventId, given])
  useEffect(() => { setPick(eventId) }, [eventId])
  const events = useMemo(() => byEvent(rows), [rows])
  const shown = useMemo(() => (pick ? (rows || []).filter(r => r.event_id === pick) : rows || []), [rows, pick])

  if (mine && (state === 'missing' || state === 'error' || (state === 'ready' && (!rows || rows.length === 0)))) return null
  const head = title || (mine ? 'Your share results' : 'Share results')
  return (
    <section className="card space-y-3 p-3" aria-label={head} data-testid={mine ? 'my-share-results' : 'share-results'}>
      <div>
        <h2 className="text-sm font-semibold">{head}</h2>
        <p className="text-xs text-gray-500">{mine ? 'What your shared links and pass links brought in.' : 'Which button and which promoter brought visits, RSVPs and sales, per event.'}</p>
      </div>
      {state === 'loading' && <p className="text-sm text-gray-400" role="status">Loading…</p>}
      {state === 'missing' && <p className="text-sm text-gray-400" data-testid="share-missing">Share results start showing once the share-tracking database update is applied. Shares and link opens are already being counted above.</p>}
      {state === 'error' && <p className="text-sm text-red-400" role="alert">Could not load share results.</p>}
      {state === 'ready' && (rows || []).length === 0 && <p className="text-sm text-gray-400">No shares yet in this range.</p>}
      {state === 'ready' && (rows || []).length > 0 && (
        <>
          {!eventId && events.length > 0 && (
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="tablist" aria-label="Event" data-testid="share-event-picker">
              <button type="button" role="tab" aria-selected={!pick} onClick={() => setPick(null)} className={'min-h-[32px] shrink-0 rounded-full px-3 text-xs font-semibold ' + (!pick ? 'bg-primary text-primary-foreground' : 'bg-raised text-gray-300')}>All events</button>
              {events.slice(0, 12).map(e => (
                <button key={e.key} type="button" role="tab" aria-selected={pick === e.key} onClick={() => setPick(e.key)} data-testid="share-event-tab"
                  className={'min-h-[32px] max-w-[180px] shrink-0 truncate rounded-full px-3 text-xs font-semibold ' + (pick === e.key ? 'bg-primary text-primary-foreground' : 'bg-raised text-gray-300')}>
                  {eventTitle({ title: e.title }) || 'Event'}
                </button>
              ))}
            </div>
          )}
          {pick && events.find(e => e.key === pick) && (
            <p className="text-xs text-gray-400">
              <Link to={'/e/' + pick} className="text-primary">{eventTitle({ title: events.find(e => e.key === pick).title }) || 'Event'}</Link>
              {events.find(e => e.key === pick).date ? ' · ' + formatDay(events.find(e => e.key === pick).date) : ''}
              {' · '}{conversions(totals(shown))} {conversions(totals(shown)) === 1 ? 'conversion' : 'conversions'}
            </p>
          )}
          <Breakdown rows={shown} mine={mine} />
        </>
      )}
    </section>
  )
}
