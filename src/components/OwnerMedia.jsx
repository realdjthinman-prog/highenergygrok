import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { flyerSrc } from '../lib/flyer'
import { moveItem } from '../lib/rollout'
import { rereadPayload } from '../lib/reread'
import { aiFlyerOf } from '../lib/aiFlyer'
import { buildAnalyseRequest } from '../lib/flyerMedia'
import { prepareFlyerMedia } from '../lib/flyerMediaBrowser'
import { DiffTable } from './SubmitResult'
import { showToast } from '../lib/toast'
import { formatDay } from '../lib/eventTime'
import { isCoverCandidate } from '../lib/primaryMedia'
import AddFlyer from './AddFlyer'

const CATEGORIES = [['promo', 'Promo'], ['live', 'Live'], ['recap', 'Recap']]
const btn = 'touch rounded-control bg-raised px-3 text-sm disabled:opacity-50'

// Owner: the event's promo flyers and media, with order (up / down), category, remove, and which one is the COVER (the picture
// the event card, the viewer and link previews lead with). onCoverChange(row | null) is told after a successful change
// (null = the main flyer is the cover again) so the page can refresh the card. onAdded() is told after a flyer was added from here.
export function PromoFlyersEditor({ ev, onCoverChange, onAdded }) {
  const [items, setItems] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [coverId, setCoverId] = useState(ev.primary_media_id || null)
  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('list_event_media', { p_event_id: ev.id })
    if (err) { setError(err.message); setItems([]) } else setItems(data || [])
  }, [ev.id])
  useEffect(() => { load() }, [load])
  async function run(p) {
    setBusy(true); setError('')
    const { error: err } = await p
    setBusy(false)
    if (err) setError(err.message || 'Something went wrong')
    load()
  }
  async function setCover(row) {
    setBusy(true); setError('')
    const { error: err } = await supabase.rpc('set_event_primary_media', { p_event_id: ev.id, p_media_id: row ? row.id : null })
    setBusy(false)
    if (err) return setError(/42501|only the event/i.test(`${err.code} ${err.message}`) ? 'Only the event’s owner or an admin can choose the cover.' : err.message || 'Could not set the cover')
    setCoverId(row ? row.id : null)
    showToast({ text: row ? 'Cover updated' : 'The main flyer is the cover again' })
    onCoverChange?.(row)
  }
  if (items === null) return <p className="p-3 text-sm text-gray-400" role="status">Loading flyers…</p>
  const adder = <AddFlyer ev={ev} onAdded={(res) => { load(); onAdded?.(res) }} />
  if (!items.length) return <div>{adder}<p className="p-3 text-sm text-gray-400">Only the main flyer so far. Extra flyers you add for this event show up here.</p></div>
  const ids = items.map(m => m.id)
  const mainUrl = ev.flyer_original?.flyer_url || ev.flyer_url
  const coverGone = coverId && !items.some(m => m.id === coverId) // removed since: the card already shows the main flyer
  const mainIsCover = !coverId || coverGone
  return (
    <div>
    {adder}
    <ul className="space-y-2 p-3" aria-label="Promo flyers and media">
      <li className="flex items-center gap-3" data-testid="cover-main">
        {mainUrl && <img src={flyerSrc(mainUrl, { w: 320 })} alt="" className="h-16 w-12 shrink-0 rounded object-cover" loading="lazy" />}
        <p className="min-w-0 flex-1 truncate text-sm">Main flyer</p>
        {mainIsCover ? <span className="rounded-full bg-brand/15 px-2 py-0.5 text-xs text-brand" data-testid="cover-badge">Cover</span>
          : <button type="button" className={btn} disabled={busy} onClick={() => setCover(null)}>Set as cover</button>}
      </li>
      {items.map((m, i) => {
        const isCover = !coverGone && m.id === coverId
        const can = isCoverCandidate(m)
        return (
          <li key={m.id} className="flex items-center gap-3" data-testid="promo-item">
            <img src={flyerSrc(m.poster_url || m.thumbnail_url || m.url, { w: 320 })} alt="" className="h-16 w-12 shrink-0 rounded object-cover" loading="lazy" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="truncate">{m.is_flyer ? `Flyer ${i + 2}` : m.title || m.media_type}</p>
              <select aria-label="Category" value={m.category || 'promo'} disabled={busy} className="mt-1 rounded bg-raised px-2 py-1 text-xs"
                onChange={e => run(supabase.rpc('set_event_media_category', { p_media_id: m.id, p_category: e.target.value }))}>
                {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            {isCover ? <span className="rounded-full bg-brand/15 px-2 py-0.5 text-xs text-brand" data-testid="cover-badge">Cover</span>
              : can ? <button type="button" className={btn} disabled={busy} onClick={() => setCover(m)}>Set as cover</button>
              : m.media_type === 'video' ? <span className="max-w-[5.5rem] text-xs text-gray-500">No still image, can’t be the cover</span> : null}
            <button type="button" className={btn} aria-label="Move up" disabled={busy || i === 0} onClick={() => run(supabase.rpc('reorder_event_media', { p_event_id: ev.id, p_media_ids: moveItem(ids, i, -1) }))}>↑</button>
            <button type="button" className={btn} aria-label="Move down" disabled={busy || i === items.length - 1} onClick={() => run(supabase.rpc('reorder_event_media', { p_event_id: ev.id, p_media_ids: moveItem(ids, i, 1) }))}>↓</button>
            <button type="button" className={`${btn} text-red-300`} disabled={busy}
              onClick={() => window.confirm('Remove this from the event? Details it added are taken back off unless another flyer shows them.') && run(supabase.rpc('remove_event_media', { p_media_id: m.id }))}>Remove</button>
          </li>
        )
      })}
      {error && <li className="text-sm text-red-400" role="alert">{error}</li>}
    </ul>
    </div>
  )
}

// Owner: read the current main flyer again, show what would change, apply on confirm (replaces the old
// "delete the event and post again" workaround).
export function RereadPanel({ ev, onApplied, onClose }) {
  const [state, setState] = useState({ step: 'reading', note: 'Reading the flyer…' })
  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const res = await fetch(flyerSrc(ev.flyer_original?.flyer_url || ev.flyer_url, { w: 1280 })) // always the MAIN flyer, never a chosen cover
        if (!res.ok) throw new Error(`Could not load the flyer (${res.status})`)
        const blob = await res.blob()
        const prepared = await prepareFlyerMedia(new File([blob], 'flyer', { type: blob.type || 'image/jpeg' }))
        const { data, error } = await supabase.functions.invoke('analyse-flyer', { body: { ...buildAnalyseRequest(prepared.frames, { kind: prepared.analyseKind }), event_id: ev.id } }) // event_id: owners without a promoter / venue role may still re-read their own flyer
        if (error || data?.error) throw new Error(data?.error || error.message)
        if (data?.blocked) throw new Error('This flyer breaks the content rules.') // content flags: a high read returns no details
        const payload = rereadPayload(data, aiFlyerOf(ev)) // the same file: a designed flyer keeps its AI tag
        const { data: r, error: err } = await supabase.rpc('reread_flyer', { p_event_id: ev.id, p_event: payload.p_event, p_people: payload.p_people, p_extracted: payload.p_extracted, p_apply: false })
        if (err) throw err
        if (live) setState({ step: 'preview', payload, diff: r?.diff })
      } catch (e) { if (live) setState({ step: 'error', note: e.message || 'Could not re-read the flyer' }) }
    })()
    return () => { live = false }
  }, [ev.id, ev.flyer_url])
  async function apply() {
    setState(s => ({ ...s, step: 'applying' }))
    const p = state.payload
    const { error } = await supabase.rpc('reread_flyer', { p_event_id: ev.id, p_event: p.p_event, p_people: p.p_people, p_extracted: p.p_extracted, p_apply: true })
    if (error) return setState(s => ({ ...s, step: 'error', note: error.message }))
    showToast({ text: 'Event updated from the flyer' })
    onApplied?.()
  }
  const d = state.diff || {}
  const nothing = state.step === 'preview' && !(d.material?.length || Object.keys(d.additive || {}).length)
  return (
    <div className="space-y-3 border-t border-white/10 p-4" aria-live="polite">
      {state.step === 'reading' && <p className="text-sm text-gray-400" role="status">{state.note}</p>}
      {state.step === 'error' && <p className="text-sm text-red-400" role="alert">{state.note}</p>}
      {nothing && <p className="text-sm text-gray-300">Nothing new on this flyer — the event already matches it.</p>}
      {(state.step === 'preview' || state.step === 'applying') && !nothing && <><DiffTable diff={state.diff} />
        <button type="button" onClick={apply} disabled={state.step === 'applying'} className="min-h-[48px] w-full rounded-control bg-brand font-bold text-brand-fg">{state.step === 'applying' ? 'Updating…' : 'Apply these changes'}</button></>}
      <button type="button" onClick={onClose} className={btn}>Close</button>
    </div>
  )
}

// Owners (or admins, all=true): flyers other people posted for their events, waiting for a yes / no.
export function PendingQueue({ all = false, onChange }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('list_pending_media', { p_event_id: null, p_all: all })
    if (err) { setError(err.message); setRows([]) } else setRows(data || [])
  }, [all])
  useEffect(() => { load() }, [load])
  async function review(id, approve, apply) {
    setError('')
    const { error: err } = await supabase.rpc('review_event_media', { p_media_id: id, p_approve: approve, p_apply_changes: apply })
    if (err) return setError(err.message)
    showToast({ text: approve ? (apply ? 'Added, and the event was updated' : 'Added to the promo flyers') : 'Declined' })
    load(); onChange?.()
  }
  if (rows === null) return <p className="text-sm text-gray-400" role="status">Loading…</p>
  return (
    <div className="space-y-3">
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {!rows.length ? <div className="card p-5 text-sm text-gray-400">Nothing waiting. When someone else posts a flyer for one of your events, it shows up here for you to approve.</div>
        : <ul className="space-y-3">{rows.map(r => {
          const material = r.diff?.material?.length > 0
          return (
            <li key={r.media_id} className="card space-y-3 p-3" data-testid="pending-item">
              <div className="flex gap-3">
                <img src={flyerSrc(r.poster_url || r.url, { w: 320 })} alt="" className="h-24 w-18 shrink-0 rounded-md object-cover" loading="lazy" />
                <div className="min-w-0 text-sm"><p className="truncate font-semibold">{r.event_title}</p><p className="text-gray-400">{formatDay(r.event_day)}</p>
                  {r.replaces && <p className="text-amber-300">Proposed as the new main flyer</p>}</div>
              </div>
              <DiffTable diff={r.diff} />
              <div className="flex flex-wrap gap-2">
                {material && <button type="button" className="touch rounded-control bg-brand px-3 text-sm font-bold text-brand-fg" onClick={() => review(r.media_id, true, true)}>Approve and apply changes</button>}
                <button type="button" className={material ? btn : 'touch rounded-control bg-brand px-3 text-sm font-bold text-brand-fg'} onClick={() => review(r.media_id, true, false)}>{material ? 'Approve, keep my details' : 'Approve'}</button>
                <button type="button" className={`${btn} text-red-300`} onClick={() => review(r.media_id, false, false)}>Decline</button>
              </div>
            </li>
          )
        })}</ul>}
    </div>
  )
}

// Unread in-app notifications (pending flyers, auto-added flyers, replacements on your events).
export function useNotifications(userId) {
  const [items, setItems] = useState([])
  const load = useCallback(async () => {
    if (!userId) return setItems([])
    const { data } = await supabase.from('notifications').select('id, kind, title, body, event_id, created_at, read_at').is('read_at', null).neq('kind', 'role_request_reviewed').order('created_at', { ascending: false }).limit(50)
    setItems(data || [])
  }, [userId])
  useEffect(() => { load() }, [load])
  const markRead = useCallback(async () => {
    if (!items.length) return
    await supabase.rpc('mark_notifications_read', { p_ids: items.map(n => n.id) })
    setItems([])
  }, [items])
  return { unread: items, reload: load, markRead }
}
