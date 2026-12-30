import { useCallback, useEffect, useRef, useState } from 'react'
import { pt } from '../lib/pointerCopy'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { ownerState } from '../lib/myEvents'
import { eventApprovalBadge } from '../lib/moderation'
import { visibilityBadges } from '../lib/adminEvents'
import { visibilityBadgesFor } from '../lib/eventVisibility'
import { applyPrimaryMedia } from '../lib/primaryMedia'
import { formatDateRange } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { PendingQueue, PromoFlyersEditor, RereadPanel, useNotifications } from '../components/OwnerMedia'
import EventEditForm from '../components/EventEditForm'
import LineupEditor, { ListedOn } from '../components/LineupEditor'
import AdminEventsPanel, { OwnerPicker, VisibilityControls } from '../components/AdminEvents'
import FlagSheet, { HourglassIcon, ShieldAlertIcon, PauseCircleIcon } from '../components/FlagSheet'
import { reviewState, sheetCopy, standingBadge, STRIKE_LIMIT } from '../lib/contentFlags'
import { myStanding } from '../lib/contentFlagsApi'
import { SelectGrid, SelectBar } from '../components/share/ShareSelect'
import { shareSelection, useShareSelection, useShareStatus, toShareItem } from '../lib/shareStore'
import { SHARE_MOCK, mockEventsFor } from '../lib/socialShareApi'
import { shareBlock } from '../lib/socialShare'
import FeaturePanel, { canFeature } from '../components/FeaturePanel'
import { cancelFeature } from '../lib/featuredApi'
import MyPackages from '../components/tix/PackageParts'
import ShareResults from '../components/ShareResults'
import { packageTiers } from '../lib/partyPackage'
import { usePassAccess } from '../components/tix/PassParts'
import { engineOn } from '../lib/ticketApi'
import { ScanIcon } from '../components/Icons'
import CreatorStarter from '../components/CreatorStarter'
import { useEventStats } from '../lib/creatorStatsApi'
import { statChips } from '../lib/creatorPolish'
import { getPromoterSocialStatus } from '../lib/promoterSocialApi'

// Content flags: strikes / paused posting, as one small badge next to the title (tap = what it means).
function StandingBadge() {
  const [st, setSt] = useState(null)
  const [open, setOpen] = useState(false)
  useEffect(() => { let live = true; myStanding().then(r => { if (live) setSt(r) }, () => {}); return () => { live = false } }, [])
  const b = standingBadge(st)
  if (!b) return null
  const paused = b.kind === 'suspended'
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="standing-badge" aria-label={paused ? 'Posting paused' : `${st.strikes} of ${STRIKE_LIMIT} content strikes`}
        className={`inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 text-xs font-semibold ring-1 ${paused ? 'bg-red-500/15 text-red-300 ring-red-400/40' : 'bg-amber-500/15 text-amber-300 ring-amber-400/40'}`}>
        {paused ? <PauseCircleIcon width="14" height="14" /> : <ShieldAlertIcon width="14" height="14" />}{b.label}
      </button>
      {open && (
        <FlagSheet testId="standing-sheet" icon={paused ? <PauseCircleIcon width="28" height="28" /> : <ShieldAlertIcon width="28" height="28" />}
          text={paused ? sheetCopy('suspended').text : `${st.strikes} of ${STRIKE_LIMIT} content strikes`}
          note={paused ? sheetCopy('suspended').note : `Uploads broke the content rules. At ${STRIKE_LIMIT}, posting pauses.`}
          onClose={() => setOpen(false)} backdrop primary={{ label: 'OK', onClick: () => setOpen(false) }} />
      )}
    </>
  )
}

// the event's tiers as a list (the row carries an array, or JSON text)
const rawTiers = (v) => { if (typeof v === 'string') { try { return JSON.parse(v) } catch { return [] } } return Array.isArray(v) ? v : [] }

const BADGE = { removed: 'bg-red-500/15 text-red-300', cancelled: 'bg-amber-500/15 text-amber-300', postponed: 'bg-amber-500/15 text-amber-300', live: 'bg-brand/15 text-brand' }
const BADGE_LABEL = { removed: 'Removed', cancelled: 'Cancelled', postponed: 'Postponed', live: 'Live' }

function EventRow({ ev, onChange, rereadOpen = false, admin = false, onLongPress = null, stat = null, canPromoterPost = false }) {
  const { user, isAdmin } = useAuth()
  const canPasses = usePassAccess()   // promoter passes: shown when the account may make them (admins, or owners once switched on)
  const press = useRef(0)
  const [editing, setEditing] = useState(false)
  // admins: the admin badges (incl. "No owner"); owners: only their own Hidden / Archived badges
  const vBadges = admin ? visibilityBadges(ev) : visibilityBadgesFor(ev, { userId: user?.id, isAdmin: false }).map(b => b.label)
  const [panel, setPanel] = useState(rereadOpen ? 'reread' : null)
  const toggle = (p) => setPanel(v => (v === p ? null : p))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const state = ownerState(ev)
  const approval = eventApprovalBadge(ev)   // pending / rejected: private until an admin approves it
  const review = reviewState(ev) // content flags: hidden for review / removed for the content rules
  async function call(fn) {
    if (fn === 'remove_event' && !window.confirm(`Remove “${eventTitle(ev)}”? It leaves the feed; you can restore it here.`)) return
    setBusy(true); setError('')
    const { error: err } = await supabase.rpc(fn, { p_event_id: ev.id })
    setBusy(false)
    if (err) return setError(err.message || 'Something went wrong')
    onChange()
  }
  return (
    <li className="card overflow-hidden" data-testid="my-event">
      <div className="flex gap-3 p-3">
        {ev.flyer_url && <img src={SHARE_MOCK ? ev.flyer_url : flyerSrc(ev.flyer_url, { w: 320 })} alt="" className="h-20 w-16 shrink-0 select-none rounded-md object-cover [-webkit-touch-callout:none]" loading="lazy" draggable="false"
          {...(onLongPress ? { onPointerDown: () => { clearTimeout(press.current); press.current = setTimeout(() => { onLongPress(ev); try { navigator.vibrate?.(12) } catch { /* no haptics */ } }, 450) }, onPointerUp: () => clearTimeout(press.current), onPointerLeave: () => clearTimeout(press.current), onPointerCancel: () => clearTimeout(press.current), onContextMenu: (e) => e.preventDefault() } : {})} />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{eventTitle(ev)}</p>
          <p className="truncate text-sm text-gray-400">{[formatDateRange(ev), ev.venue].filter(Boolean).join(' · ')}</p>
          {review === 'review'
            ? <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300" data-testid="under-review"><HourglassIcon width="12" height="12" />Under review</span>
            : state === 'live' && approval
              ? <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs ${approval.tone}`} data-testid="approval-badge">{approval.label}</span>
              : <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs ${BADGE[state]}`}>{BADGE_LABEL[state]}</span>}
          {review === 'removed' && <span className="ml-1 mt-1 inline-block rounded-full bg-red-500/15 px-2 py-0.5 text-xs text-red-300">Content rules</span>}
          {vBadges.map(b => <span key={b} className="ml-1 mt-1 inline-block rounded-full bg-white/10 px-2 py-0.5 text-xs text-gray-300">{b}</span>)}
          {approval && state !== 'removed' && (
            <p className="mt-1 text-xs text-gray-400">{ev.moderation_status === 'pending' ? 'Only you and the admins can see it until it’s approved.' : `Only you can see it.${ev.moderation_reason ? ` Reason: ${ev.moderation_reason}` : ''}`}</p>
          )}
          {state === 'live' && !approval && statChips(stat, ev).length > 0 && (
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-gray-300" data-testid="event-stats">
              {statChips(stat, ev).map(c => <span key={c.id} data-stat={c.id}><span className="font-semibold text-foreground">{c.n}</span> {c.label}</span>)}
            </p>
          )}
          {state !== 'live' && state !== 'removed' && ev.status_reason && <p className="mt-1 line-clamp-2 text-xs text-gray-400">{ev.status_reason}</p>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 px-3 pb-3">
        {state !== 'removed' && <Link to={`/?focus=${encodeURIComponent(ev.id)}`} className="touch rounded-control bg-raised px-3 text-sm">View</Link>}
        {state !== 'removed' && <button type="button" onClick={() => setEditing(v => !v)} className="touch rounded-control bg-raised px-3 text-sm">{editing ? 'Close' : 'Edit'}</button>}
        {state !== 'removed' && <Link to={`/create?event=${encodeURIComponent(ev.id)}`} className="touch rounded-control bg-raised px-3 text-sm">Add or replace flyer</Link>}
        {state !== 'removed' && <button type="button" onClick={() => toggle('flyers')} aria-expanded={panel === 'flyers'} className="touch rounded-control bg-raised px-3 text-sm">Flyers{ev.media_count > 0 ? ` (${ev.media_count + 1})` : ''}</button>}
        {state !== 'removed' && ev.flyer_url && <button type="button" onClick={() => toggle('reread')} aria-expanded={panel === 'reread'} className="touch rounded-control bg-raised px-3 text-sm">Re-read flyer</button>}
        {state === 'live' && canFeature(ev) && <button type="button" onClick={() => toggle('feature')} aria-expanded={panel === 'feature'} className="touch gap-1 rounded-control bg-raised px-3 text-sm" data-testid="feature-open"><span className="text-primary" aria-hidden="true">★</span> Feature this event</button>}
        {state !== 'removed' && engineOn() && <Link to={'/door/' + encodeURIComponent(ev.id)} className="touch gap-1 rounded-control border border-brand/50 bg-brand/15 px-3 text-sm text-brand" data-testid="my-event-door"><ScanIcon width="16" height="16" /> Door</Link>}
        {state !== 'removed' && packageTiers(rawTiers(ev.ticket_pricing_tiers)).length > 0 && <Link to={`/me/events/${encodeURIComponent(ev.id)}/packages`} className="touch gap-1 rounded-control bg-raised px-3 text-sm" data-testid="packages-open">Birthday packages</Link>}
        {state !== 'removed' && canPasses && rawTiers(ev.ticket_pricing_tiers).length > 0 && <Link to={`/me/events/${encodeURIComponent(ev.id)}/passes`} className="touch gap-1 rounded-control bg-raised px-3 text-sm" data-testid="passes-open">Passes</Link>}
        {state !== 'removed' && canPromoterPost && <Link to={`/me/events/${encodeURIComponent(ev.id)}/share`} className="touch gap-1 rounded-control border border-brand/40 bg-brand/10 px-3 text-sm text-brand" data-testid="promoter-social-share-open">Share to my accounts</Link>}
        {state !== 'removed' && <button type="button" onClick={() => toggle('lineup')} aria-expanded={panel === 'lineup'} className="touch rounded-control bg-raised px-3 text-sm">Lineup</button>}
        {admin && <VisibilityControls ev={ev} onChange={onChange} />}
        {(admin || isAdmin) && state !== 'removed' && <Link to={'/admin/events/' + encodeURIComponent(ev.id) + '/listings'} className="touch rounded-control bg-raised px-3 text-sm" data-testid="listing-kit-open">Listing kit</Link>}
        {admin && <button type="button" onClick={() => toggle('owner')} aria-expanded={panel === 'owner'} className="touch rounded-control bg-raised px-3 text-sm">Owner</button>}
        {state === 'removed'
          ? (review === 'removed' && !admin) ? null : <button type="button" disabled={busy} onClick={() => call('restore_event')} className="touch rounded-control bg-brand px-3 text-sm font-semibold text-brand-fg">Restore</button>
          : <button type="button" disabled={busy} onClick={() => call('remove_event')} className="touch rounded-control bg-raised px-3 text-sm text-red-300">Remove</button>}
      </div>
      {error && <p className="px-3 pb-3 text-sm text-red-400" role="alert">{error}</p>}
      {panel === 'flyers' && <PromoFlyersEditor ev={ev} onCoverChange={onChange} onAdded={onChange} />}
      {panel === 'feature' && <FeaturePanel ev={ev} onClose={() => setPanel(null)} />}
      {panel === 'lineup' && <LineupEditor eventId={ev.id} onChange={onChange} />}
      {panel === 'owner' && <OwnerPicker ev={ev} onDone={() => { setPanel(null); onChange() }} />}
      {panel === 'reread' && <RereadPanel ev={ev} onClose={() => setPanel(null)} onApplied={() => { setPanel(null); onChange() }} />}
      {editing && <div className="border-t border-white/10"><EventEditForm ev={ev} onCancel={() => setEditing(false)} onPatched={() => onChange()} onSaved={() => { setEditing(false); onChange() }} /></div>}
    </li>
  )
}

// /me/events : the signed-in user's own events (admins can switch to every event, including legacy ones with no owner).
export default function MyEvents() {
  const { user, isAdmin, canCreate } = useAuth()
  const [params] = useSearchParams()
  const reread = params.get('reread')
  // Back from Stripe's page after "Feature this event" (?featured=paid|cancel&fid=<id>). Leaving the page frees the days at once.
  const featuredReturn = params.get('featured')
  const featuredId = params.get('fid')
  useEffect(() => { if (featuredReturn === 'cancel' && featuredId) cancelFeature(featuredId).catch(() => {}) }, [featuredReturn, featuredId])
  const [scope, setScope] = useState(params.get('tab') === 'pending' ? 'pending' : 'mine')
  const { unread, markRead, reload: reloadNotes } = useNotifications(user.id)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  // Share to Instagram / Facebook: shown only when the backend says sharing is on AND the user may create events.
  const shareStatus = useShareStatus(true)
  const canShare = !!shareStatus?.enabled && canCreate
  const sel = useShareSelection()
  const [canPromoterPost, setCanPromoterPost] = useState(false)
  useEffect(() => { let live = true; getPromoterSocialStatus().then(r => { if (live) setCanPromoterPost(Boolean(r?.enabled && r?.allowed)) }).catch(() => {}); return () => { live = false } }, [user.id])
  const load = useCallback(async () => {
    setError('')
    if (scope !== 'mine') return
    if (SHARE_MOCK) { setRows(mockEventsFor()); return }
    // my_events(): my own rows as a JSON array (events.owner_id is private, so the table can't be filtered by it any more)
    const { data, error: err } = await supabase.rpc('my_events')
    if (err) { setError(err.message); setRows([]) } else setRows(await applyPrimaryMedia(supabase, Array.isArray(data) ? data : []))
  }, [scope, user.id])
  useEffect(() => { load() }, [load])
  const stats = useEventStats(rows, scope === 'mine')   // RSVPs / tickets, check-ins, pass claims (counts only; empty when unavailable)
  useEffect(() => { if (scope === 'pending' && unread.length) markRead() }, [scope, unread.length, markRead])
  const tabs = [['mine', 'Mine'], ['listed', 'Listed on'], ['pending', `Waiting for you${unread.length ? ` (${unread.length})` : ''}`], ...(isAdmin ? [['all', 'All events'], ['queue', 'All waiting']] : [])]

  return (
    <div className="page-content mx-auto space-y-4">
      <MyPackages />
      {scope === 'mine' && !sel.selecting && <ShareResults mode="mine" days={90} />}   {/* the promoter / DJ's own numbers; renders nothing until there are some */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">{sel.selecting ? 'Select events' : <>My events <StandingBadge /></>}</h1>
        {sel.selecting ? (
          <button type="button" onClick={() => shareSelection.stop()} className="touch rounded-control px-4 text-sm font-semibold text-primary ring-1 ring-primary/40" data-testid="select-done">Done</button>
        ) : (
          <div className="flex items-center gap-2">
            {canShare && scope === 'mine' && <button type="button" onClick={() => shareSelection.start()} className="touch gap-1.5 rounded-control bg-raised px-3.5 text-sm font-semibold" data-testid="select-start"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-brand" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></svg> Select</button>}
            <Link to="/create" className="touch rounded-control bg-brand px-4 text-sm font-bold text-brand-fg">Post an event</Link>
          </div>
        )}
      </div>
      {featuredReturn === 'paid' && <p className="rounded-control border border-primary/40 bg-primary/10 p-3 text-sm text-gray-200" role="status" data-testid="featured-paid"><span className="font-semibold text-primary">Payment received.</span> Your event shows as Featured in a moment.</p>}
      {featuredReturn === 'cancel' && <p className="rounded-control border border-white/10 bg-raised p-3 text-sm text-gray-300" role="status" data-testid="featured-cancel">Checkout cancelled. Nothing was charged.</p>}
      {sel.selecting && <p className="-mt-2 px-0.5 text-sm text-gray-400" data-testid="select-hint">{pt("Tap flyers to share them to Instagram and Facebook. The order you pick is the order they post.")}</p>}
      {!sel.selecting && shareStatus?.enabled && !canCreate && (
        <p className="rounded-control border border-primary/30 bg-primary/10 p-3 text-[13px] leading-snug text-gray-200" data-testid="share-needs-access"><span className="font-semibold text-primary">Sharing needs posting access.</span> You can still edit your events. Ask for access from your profile to share them to Instagram and Facebook. <Link to="/create" className="font-semibold text-primary underline">Request access</Link></p>
      )}
      {scope === 'mine' && !sel.selecting && <CreatorStarter events={rows} stats={stats} canCreate={canCreate} isAdmin={isAdmin} />}
      <div className="flex flex-wrap gap-2 text-sm" role="tablist" aria-label="Which events">
        {tabs.map(([v, l]) => (
          <button key={v} type="button" role="tab" aria-selected={scope === v} onClick={() => setScope(v)}
            className={`touch flex-1 rounded-control px-3 ${scope === v ? 'bg-brand text-brand-fg font-semibold' : 'bg-raised'}`}>{l}</button>
        ))}
      </div>
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {scope === 'pending' || scope === 'queue' ? <PendingQueue key={scope} all={scope === 'queue'} onChange={reloadNotes} />
        : scope === 'listed' ? <ListedOn />
        : scope === 'all' && isAdmin ? <AdminEventsPanel renderRow={(ev, reload) => <EventRow key={ev.id} ev={ev} onChange={reload} admin rereadOpen={ev.id === reread} canPromoterPost={canPromoterPost} />} />
        : rows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : rows.length === 0 ? <div className="card p-5 text-sm text-gray-400">Nothing posted yet. Events you post show up here so you can edit or remove them.</div>
        : sel.selecting ? <SelectGrid events={rows.filter(e => e.status !== 'removed' && !e.removed_at)} />
        : <ul className="space-y-3">{rows.map(ev => <EventRow key={ev.id} ev={ev} stat={stats[ev.id] || null} onChange={load} rereadOpen={ev.id === reread} canPromoterPost={canPromoterPost} onLongPress={canShare && scope === 'mine' && !shareBlock(ev) ? (e) => shareSelection.start(toShareItem(e)) : null} />)}</ul>}
      <SelectBar />
    </div>
  )
}
