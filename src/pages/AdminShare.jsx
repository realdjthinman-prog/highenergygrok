// /admin/share : admin-only flyer group sharing. Filter events (venue / promoter / DJ / dates, combinable), pick up
// to 10, reorder, preview, caption, then post or schedule to the brand Facebook Page and Instagram, or download.
// "Weekly roundup" shows the Tuesday-built weekend draft for approval. Backend: Code Guardian's social_* contract,
// reached only through lib/adminShareApi.js (which falls back to a mock until the backend is deployed).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import * as api from '../lib/adminShareApi'
import { MAX_SET, presetFilter, selectAll, toggleSelected, nextBatch, validateFilter, normalizeFilter, cityLabel, toggleId } from '../lib/adminShareFilters'
import { todayKey, formatDay } from '../lib/eventTime'
import FilterBar from '../components/adminShare/FilterBar'
import ResultsGrid from '../components/adminShare/ResultsGrid'
import PostComposer from '../components/adminShare/PostComposer'
import { Section, Notice, detroitTime } from '../components/adminShare/bits'
import { postingState } from '../lib/adminSharePosting'
import CustomPosts from '../components/adminShare/CustomPosts'

const SETUP_URL = 'https://github.com/realdjthinman-prog/highenergygrok/blob/main/docs/admin-social/META_SETUP.md'

function MetaBanner({ meta, error }) {
  if (error) return <Notice tone="error">Couldn’t check the posting accounts: {error}</Notice>
  if (!meta) return <Notice>Checking the posting accounts…</Notice>
  const st = postingState(meta)
  const manage = <Link to="/admin/social" className="text-xs font-semibold underline">Posting accounts</Link>
  if (meta.mock) return <Notice tone="warn" action={<a href={SETUP_URL} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold underline">Setup steps</a>}><b>Preview mode.</b> This screen is running on sample data; nothing is sent to Facebook or Instagram.</Notice>
  if (st.text === 'dry') return <Notice tone="warn"><b>Dry run.</b> Posts are logged but nothing is sent to Facebook or Instagram.</Notice>
  if (st.text === 'reconnect') return <Notice tone="error" action={manage}><b>Reconnect to post.</b> {st.needsReconnect ? 'A picked account needs posting permission.' : 'No Facebook Page or Instagram account is turned on for posting.'} You can still download the images and caption.</Notice>
  if (!st.ok) return <Notice tone={st.tone} action={manage}><b>{st.text === 'rejected' ? 'Meta token rejected.' : 'No posting account yet.'}</b> Connect Facebook and turn on the Page and Instagram account under Posting accounts.</Notice>
  return <Notice tone={st.tone} action={st.needsReconnect ? manage : null}><b>Connected</b> · {[st.fbName, st.igName].filter(Boolean).join(' · ')}{st.needsReconnect ? ` · ${st.needsReconnect} account needs reconnecting` : ''}</Notice>
}

function Builder({ meta, initialCities }) {
  const today = todayKey('America/Detroit')
  // Opens on "This weekend" (the roundup's Thu–Sun window) with its flyers already picked, in the admin's city.
  const [mode, setMode] = useState('weekend')
  const [filter, setFilter] = useState(() => ({ ...presetFilter(today, 'weekend'), cities: [...initialCities] }))
  const autoPick = useRef(true) // pick the first 10 results when the next search lands
  const [options, setOptions] = useState(null)
  const [cards, setCards] = useState(null)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState([])
  const [rest, setRest] = useState([])
  const [capNote, setCapNote] = useState('')
  const [known, setKnown] = useState(() => new Map()) // id -> card, so picks survive a filter change
  const [names, setNames] = useState(() => new Map())
  const [round, setRound] = useState(1)
  const dateError = validateFilter(filter)

  useEffect(() => {
    if (dateError) return
    let live = true
    setError('')
    const f = normalizeFilter(filter)
    Promise.all([api.filterOptions(f), api.searchEvents(f)]).then(([o, c]) => {
      if (!live) return
      setOptions(o); setCards(c || [])
      if (autoPick.current) { autoPick.current = false; pickFirst((c || []).map(x => x.id)) }
      setKnown(m => { const n = new Map(m); (c || []).forEach(x => n.set(x.id, x)); return n })
      setNames(m => { const n = new Map(m); for (const k of ['venues', 'promoters', 'djs', 'cities']) (o?.[k] || []).forEach(x => n.set(x.id, x.name)); return n })
    }, e => { if (live) { setError(e.code === 'not_admin' ? 'Admins only.' : e.message); setCards([]) } })
    return () => { live = false }
  }, [JSON.stringify(filter), dateError]) // eslint-disable-line react-hooks/exhaustive-deps

  const picked = useMemo(() => selected.map(id => known.get(id)).filter(Boolean), [selected, known])
  const resultIds = (cards || []).map(c => c.id)
  const allOn = resultIds.length > 0 && resultIds.slice(0, MAX_SET).every(id => selected.includes(id))

  function pickFirst(ids) {
    const r = selectAll([], ids)
    setSelected(r.selected); setRest(r.rest)
    setCapNote(r.rest.length ? `${r.rest.length} more matched. A post holds ${MAX_SET}, so the first ${MAX_SET} are picked.` : '')
  }
  // A preset sets the date window (clearing venue / promoter / DJ, keeping the cities) and picks its flyers; Custom keeps what is on screen.
  function onPreset(key) {
    setMode(key)
    if (key === 'custom') return
    const next = { ...presetFilter(today, key), cities: normalizeFilter(filter).cities }
    if (JSON.stringify(next) === JSON.stringify(filter) && cards) { pickFirst(cards.map(c => c.id)); return }
    autoPick.current = true
    setSelected([]); setRest([]); setCapNote('')
    setFilter(next)
  }
  function toggle(id) {
    const r = toggleSelected(selected, id)
    setCapNote(r.blocked ? `A post holds up to ${MAX_SET} flyers. Remove one from the order to add another.` : '')
    setSelected(r.selected)
    if (!r.blocked) setRest(x => x.filter(i => i !== id))
  }
  function all() {
    if (allOn) { setSelected([]); setRest([]); setCapNote(''); return }
    const r = selectAll(selected, resultIds)
    setSelected(r.selected); setRest(r.rest)
    setCapNote(r.rest.length ? `${r.rest.length} more matched. A post holds ${MAX_SET}, so the first ${MAX_SET} are picked.` : '')
  }
  function startNext() {
    const r = nextBatch(rest)
    setSelected(r.selected); setRest(r.rest); setCapNote(''); setRound(n => n + 1)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const setName = useMemo(() => {
    const f = normalizeFilter(filter)
    const bits = [...f.venue_ids, ...f.promoter_ids, ...f.dj_ids].map(id => names.get(id)).filter(Boolean).slice(0, 2)
    const when = f.date_from ? formatDay(f.date_from) : ''
    return [bits.join(' & '), cityLabel(f, names), when].filter(Boolean).join(', ') || `Set, ${formatDay(today)}`
  }, [filter, names, today])

  return (
    <div className="space-y-3">
      <Section title="Find flyers">
        <FilterBar filter={filter} onChange={setFilter} options={options} today={today} nameMap={names} dateError={dateError} mode={mode} onPreset={onPreset} />
      </Section>

      <Section title={cards === null ? 'Flyers' : `${cards.length} flyer${cards.length === 1 ? '' : 's'}`}
        aside={cards?.length > 0 && <button type="button" onClick={all} className="touch rounded-control px-2 text-sm font-semibold text-brand">{allOn ? 'Clear' : cards.length > MAX_SET ? `Select first ${MAX_SET}` : 'Select all'}</button>}>
        {capNote && <div className="mb-2"><Notice tone="warn">{capNote}{rest.length > 0 && <span className="block text-xs text-amber-200/70">You can start a second set with the rest from the bottom of this page.</span>}</Notice></div>}
        {error ? <Notice tone="error">{error}</Notice>
          : cards === null ? <div className="grid grid-cols-3 gap-2">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" style={{ aspectRatio: '4 / 5' }} />)}</div>
          : cards.length === 0 ? <p className="py-6 text-center text-sm text-gray-400">No shareable flyers match. Try removing a filter.</p>
          : <ResultsGrid cards={cards} selected={selected} onToggle={toggle} />}
      </Section>

      <PostComposer key={round} kind="manual" cards={picked} filter={filter} meta={meta} setName={setName}
        onReorder={setSelected} onRemove={(id) => setSelected(s => s.filter(x => x !== id))}
        footer={rest.length > 0 && (
          <button type="button" onClick={startNext} className="touch mt-3 w-full rounded-control bg-white/[0.06] text-sm ring-1 ring-brand/40">
            Start the next set with the other {rest.length} flyer{rest.length === 1 ? '' : 's'}
          </button>
        )} />
    </div>
  )
}

// Resolve the starting city before the first search, so the first flyers picked are already in that city.
function BuilderWithDefaultCity({ meta }) {
  const [initial, setInitial] = useState(() => api.pickerDefault())
  useEffect(() => {
    if (initial) return
    let live = true
    api.defaultBuildCities().catch(() => ({ cities: [] })).then(d => { if (live) setInitial(d) })
    return () => { live = false }
  }, [initial])
  if (!initial) return <Section title="Find flyers"><p className="text-sm text-gray-300">Loading your city…</p></Section>
  return <Builder meta={meta} initialCities={initial.cities} />
}

// Cities on a roundup draft: multi-select like the builder's Cities filter. Changing it re-picks the weekend's
// flyers for those cities (first 10, by day, start time, title) and saves the filter on the draft.
function RoundupCities({ roundup, onChanged }) {
  const f = normalizeFilter(roundup.filter)
  const [options, setOptions] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const locked = roundup.status === 'posting' || roundup.status === 'posted' || Boolean(roundup.approved_at)
  const range = { date_from: roundup.weekend_start, date_to: roundup.weekend_end }
  useEffect(() => {
    let live = true
    api.filterOptions({ ...range, venue_ids: f.venue_ids, promoter_ids: f.promoter_ids, dj_ids: f.dj_ids }).then(o => { if (live) setOptions(o?.cities || []) }, () => { if (live) setOptions([]) })
    return () => { live = false }
  }, [roundup.id, roundup.weekend_start, roundup.weekend_end]) // eslint-disable-line react-hooks/exhaustive-deps
  const names = new Map((options || []).map(o => [o.id, o.name]))
  async function change(slug) {
    if (locked || busy) return
    const next = toggleId({ ...f, ...range }, 'cities', slug)
    setBusy(true); setNote('')
    try {
      const cards = await api.searchEvents({ ...next })
      if (!cards?.length) { setNote('No shareable flyers in those cities this weekend. The draft is unchanged.'); return }
      const ids = cards.slice(0, MAX_SET).map(c => c.id)
      await api.updateSet(roundup.id, { eventIds: ids, filter: next })
      setNote(cards.length > MAX_SET ? `${cards.length} flyers matched. A roundup holds ${MAX_SET}, so the first ${MAX_SET} are in.` : '')
      await onChanged?.()
    } catch (e) { setNote(e.message || 'Could not change the cities.') }
    finally { setBusy(false) }
  }
  const label = cityLabel(f, names)
  return (
    <div className="mt-3" data-testid="as-roundup-cities">
      <p className="text-xs text-gray-400">Cities: <span className="text-gray-200">{label || 'All cities'}</span>{locked ? '' : '. Pick one or more to change this draft.'}</p>
      {!locked && (
        <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Roundup cities">
          {(options || []).map(o => {
            const on = f.cities.includes(o.id)
            return (
              <button key={o.id} type="button" aria-pressed={on} disabled={busy} onClick={() => change(o.id)} data-testid={`as-roundup-city-${o.id}`}
                className={`press inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-xs ring-1 ${on ? 'bg-brand/15 font-semibold text-brand ring-brand/50' : 'bg-white/[0.06] text-gray-300 ring-white/10'}`}>
                {o.name}<span className="tabular-nums text-gray-400">{o.count}</span>
              </button>
            )
          })}
          {options === null && <span className="text-xs text-gray-500">Loading cities…</span>}
        </div>
      )}
      {note && <p className="mt-1.5 text-xs text-amber-200" role="status">{note}</p>}
    </div>
  )
}

function Roundup({ meta }) {
  const [state, setState] = useState({ loading: true })
  const [order, setOrder] = useState([])
  const load = useCallback(async () => {
    setState({ loading: true })
    try {
      const r = await api.getRoundup()
      setState({ roundup: r })
      setOrder(r ? r.items.map(i => i.event) : [])
    } catch (e) { setState({ error: e.message }) }
  }, [])
  useEffect(() => { load() }, [load])
  const r = state.roundup
  const w = api.roundupWeekend(todayKey('America/Detroit'))
  if (state.loading) return <Section><p className="text-sm text-gray-400" role="status">Loading this week’s roundup…</p></Section>
  if (state.error) return <Notice tone="error">{state.error}</Notice>
  if (!r) return (
    <Section title="Weekly roundup">
      <p className="text-sm text-gray-300">This weekend’s draft ({formatDay(w.weekend_start)} – {formatDay(w.weekend_end)}) isn’t ready yet.</p>
      <p className="mt-1 text-sm text-gray-400">It’s built every Tuesday at 9 AM Detroit time from the Thursday–Sunday flyers, named after the Thursday, and waits here for your approval. Nothing posts on its own.</p>
    </Section>
  )
  return (
    <div className="space-y-3" data-testid="as-roundup">
      <Section title={r.name} aside={<span className={`rounded-full px-2 py-0.5 text-xs ${r.status === 'draft' ? 'bg-amber-500/15 text-amber-300' : 'bg-brand/15 text-brand'}`}>{r.status === 'draft' ? (r.approved_at ? 'Approved' : 'Needs approval') : r.status}</span>}>
        <p className="text-sm text-gray-300">{formatDay(r.weekend_start)} – {formatDay(r.weekend_end)} · {r.items.length} flyer{r.items.length === 1 ? '' : 's'}</p>
        <RoundupCities roundup={r} onChanged={load} />
        <p className="mt-0.5 text-xs text-gray-500">Drafted {detroitTime(r.created_at)}. Reorder, edit the caption, then approve to post now or schedule it.</p>
        {r.needs_review && <div className="mt-2"><Notice tone="warn">A flyer or lineup changed after this was drafted. Check the order and caption before approving.</Notice></div>}
      </Section>
      <PostComposer kind="roundup" roundup={r} cards={order} meta={meta} setName={r.name} filter={r.filter}
        onReorder={(ids) => setOrder(ids.map(id => order.find(c => c.id === id)))} onRemove={(id) => setOrder(o => o.filter(c => c.id !== id))} />
    </div>
  )
}

export default function AdminShare() {
  const { ready, isAdmin, user } = useAuth()
  const [params] = useSearchParams()
  const [tab, setTab] = useState(params.get('tab') === 'roundup' ? 'roundup' : 'build') // /admin/share?tab=roundup
  const [meta, setMeta] = useState(null)
  const [metaError, setMetaError] = useState('')
  useEffect(() => {
    if (!isAdmin) return
    api.getMetaStatus().then(setMeta, e => setMetaError(e.message))
  }, [isAdmin])

  if (!ready) return <p className="mx-auto max-w-xl p-6 text-sm text-gray-400" role="status">Checking sign-in…</p>
  if (!isAdmin) return (
    <div className="mx-auto max-w-xl card p-5">
      <h1 className="font-display text-xl font-bold">Admins only</h1>
      <p className="mt-1 text-sm text-gray-400">Group sharing to the brand Facebook Page and Instagram is an admin tool.</p>
      <Link to="/profile" className="touch mt-3 rounded-control bg-raised px-4 text-sm">Back to profile</Link>
    </div>
  )
  return (
    <div className="mx-auto max-w-5xl space-y-3 pb-24" data-testid="admin-share">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-bold tracking-tight">Create IG &amp; Facebook post</h1>
        <Link to="/profile" className="touch rounded-control px-2 text-sm text-gray-400" aria-label="Back to profile">Profile</Link>
      </div>
      <MetaBanner meta={meta} error={metaError} />
      <div className="grid grid-cols-2 gap-1 rounded-control bg-white/[0.04] p-1 ring-1 ring-white/10" role="tablist" aria-label="Share tools">
        {[['build', 'Build a post'], ['roundup', 'Weekly roundup']].map(([v, l]) => (
          <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={`touch rounded-[0.7rem] text-sm ${tab === v ? 'bg-brand font-bold text-brand-fg' : 'text-gray-300'}`}>{l}</button>
        ))}
      </div>
      <div hidden={tab !== 'build'}><BuilderWithDefaultCity key={user?.id || 'admin'} meta={meta} /></div>
      {tab === 'roundup' && <><Roundup meta={meta} /><CustomPosts meta={meta} userId={user?.id} /></>}
    </div>
  )
}
