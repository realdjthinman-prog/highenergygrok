// Target picker + live preview + caption + Post now / Schedule / Download, and the post results.
// Shared by "Build a post" (manual sets) and "Weekly roundup" (the Tuesday draft). All calls go through adminShareApi.
import { useEffect, useMemo, useRef, useState } from 'react'
import { postingState } from '../../lib/adminSharePosting'
import * as api from '../../lib/adminShareApi'
import { publicSlideUrl, explainError } from '../../lib/adminShareErrors'
import { platformProblem, postKind, MAX_SET } from '../../lib/adminShareFilters'
import { localToUtcIso } from '../../lib/tz'
import { todayKey, addDays } from '../../lib/eventTime'
import { downloadSetZip } from '../../lib/adminShareSlides'
import ReorderStrip from './ReorderStrip'
import PostPreview from './PostPreview'
import CaptionEditor from './CaptionEditor'
import { Section, Notice, Confirm, PLATFORM_LABEL, KIND_LABEL, detroitTime } from './bits'

const STATUS_TONE = { posted: 'bg-brand/15 text-brand', scheduled: 'bg-sky-500/15 text-sky-300', posting: 'bg-amber-500/15 text-amber-300', failed: 'bg-red-500/15 text-red-300', cancelled: 'bg-white/10 text-gray-400', draft: 'bg-white/10 text-gray-300' }
const isPendingReel = (p) => p?.status === 'scheduled' && (!!p?.pending_reel || String(p?.error || '').startsWith('reel_processing:'))
const MAX_REEL_POLLS = 12

function defaultSlot() {
  // Next whole hour, Detroit wall time
  const now = new Date()
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Detroit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }).formatToParts(now).map(x => [x.type, x.value]))
  let day = `${p.year}-${p.month}-${p.day}`, h = Number(p.hour) + 1
  if (h > 23) { h = 0; day = addDays(day, 1) }
  return { date: day, time: `${String(h).padStart(2, '0')}:00` }
}

export default function PostComposer({ kind = 'manual', cards, onReorder, onRemove, filter, meta, setName, roundup = null, onSetSaved, onFinished, footer }) {
  const ids = useMemo(() => cards.map(c => c.id), [cards])
  const [platforms, setPlatforms] = useState(roundup?.platforms?.length ? roundup.platforms : ['facebook', 'instagram'])
  const [size, setSize] = useState('feed')
  const [caption, setCaption] = useState(roundup?.caption || '')
  const [edited, setEdited] = useState(Boolean(roundup?.caption_edited))
  const [hashtags, setHashtags] = useState(roundup?.include_hashtags || false)
  const [capLoading, setCapLoading] = useState(false)
  const [capStale, setCapStale] = useState(false) // the flyers or their order changed under a caption the admin typed (or a rebuild failed)
  const [capError, setCapError] = useState('')
  const [slides, setSlides] = useState({})
  const [setId, setSetId] = useState(roundup?.id || null)
  const [setStatus, setSetStatus] = useState(roundup?.status || 'draft')
  const [result, setResult] = useState(roundup?.posts?.length ? { posts: roundup.posts, scheduled_for: roundup.scheduled_for } : null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(null) // 'now' | 'schedule'
  const [busy, setBusy] = useState(false)
  const [checkingReel, setCheckingReel] = useState(false)
  const reelPollsRef = useRef(0)
  const [slot, setSlot] = useState(defaultSlot)
  const [showSchedule, setShowSchedule] = useState(false)
  const [placement, setPlacementState] = useState(api.placementOfFilter(roundup?.filter))
  const [stories, setStories] = useState([])
  const [storyBusy, setStoryBusy] = useState(false)
  const [confirmStories, setConfirmStories] = useState(false)
  const [zipNote, setZipNote] = useState('')
  const capReq = useRef(0)

  // Placement and earlier story results for a saved set (roundup, or a manual set reopened).
  useEffect(() => {
    if (!setId) return
    let live = true
    api.getPlacement(setId).then(r => { if (!live || !r) return; if (r.placement) setPlacementState(r.placement); if (Array.isArray(r.stories)) setStories(r.stories) }).catch(() => {})
    return () => { live = false }
  }, [setId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function postAsStories() {
    if (!setId || storyBusy) return
    setStoryBusy(true); setError('')
    try {
      const r = await api.postStories(setId, platforms.length ? platforms : undefined)
      setStories(r.stories || [])
    } catch (e) { setError(explainError(e.code, e.message, e.status) || e.message || 'Could not post the stories') }
    finally { setStoryBusy(false); setConfirmStories(false) }
  }

  // Caption from the backend builder whenever the flyers, their order or the hashtag switch change. A caption the admin typed is
  // kept as is, but flagged stale so the rebuild icon lights up. A failed build is shown at the caption (not only far below).
  const capIds = useRef(ids.join(','))
  async function rebuild(force = false) {
    if (!ids.length) { setCaption(''); setEdited(false); setCapStale(false); setCapError(''); return }
    if (edited && !force) { if (capIds.current !== ids.join(',')) setCapStale(true); capIds.current = ids.join(','); return }
    capIds.current = ids.join(',')
    const n = ++capReq.current
    setCapLoading(true); setCapError('')
    try {
      const { caption: c } = await api.buildCaption(ids, hashtags)
      if (n === capReq.current) { setCaption(c || ''); setEdited(false); setCapStale(false) }
    } catch (e) { if (n === capReq.current) { setCapError(e.message || 'Couldn’t build the caption.'); setCapStale(true) } } finally { if (n === capReq.current) setCapLoading(false) }
  }
  useEffect(() => { const t = setTimeout(() => rebuild(false), 250); return () => clearTimeout(t) }, [ids.join(','), hashtags]) // eslint-disable-line react-hooks/exhaustive-deps

  // Composed slide URLs from the backend (mock returns none: the preview letterboxes the flyer itself).
  useEffect(() => {
    if (!ids.length) return
    let live = true
    const t = setTimeout(() => {
      api.previewSlides(ids, ['feed', 'story']).then(r => {
        if (!live) return
        setSlides(prev => ({ ...prev, ...Object.fromEntries((r?.slides || []).map(s => [s.event_id, { feed: publicSlideUrl(s.feed?.url), story: publicSlideUrl(s.story?.url) }])) }))
      }, () => {})
    }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [ids.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  // A manual set that already went out (or was cancelled) is finished: changing the picks starts a fresh set.
  const firstIds = useRef(ids.join(','))
  useEffect(() => {
    if (kind !== 'manual' || ids.join(',') === firstIds.current) return
    firstIds.current = ids.join(',')
    if (['posted', 'failed', 'cancelled'].includes(setStatus)) { setSetId(null); setSetStatus('draft'); setResult(null) }
  }, [ids.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  const items = cards.map(c => ({ event: c, slideUrl: slides[c.id]?.feed || null, storyUrl: slides[c.id]?.story || null }))
  const posting = postingState(meta)
  const metaOk = posting.ok
  const problem = platformProblem(platforms, ids.length, MAX_SET)
  const locked = ['posting', 'posted', 'scheduled'].includes(setStatus)
  const hasPendingReel = !!result?.posts?.some(isPendingReel)

  async function checkPendingReel({ manual = false } = {}) {
    if (!setId || checkingReel || busy) return
    if (manual) reelPollsRef.current = 0
    setCheckingReel(true)
    if (manual) setError('')
    try {
      const r = await api.postNow(setId, ['instagram'])
      const rows = r.posts || r.results || []
      setResult(prev => ({ ...(prev || {}), posts: rows, results: r.results, dry_run: r.dry_run, mock: r.mock || meta?.mock }))
      setSetStatus(r.set_status || r.set?.status || (rows.some(isPendingReel) ? 'scheduled' : rows.every(p => p.status === 'posted') ? 'posted' : 'failed'))
      onFinished?.(r)
    } catch (e) {
      if (e?.status !== 409 && e?.code !== 'conflict') {
        setError(explainError(e.code, e.message, e.status) || e.message || 'Could not check Reel status')
      }
    } finally { setCheckingReel(false) }
  }

  useEffect(() => {
    if (!hasPendingReel || !setId || result?.mock || meta?.mock) {
      if (!hasPendingReel) reelPollsRef.current = 0
      return
    }
    if (reelPollsRef.current >= MAX_REEL_POLLS) return
    const timer = setTimeout(() => {
      reelPollsRef.current += 1
      checkPendingReel()
    }, 5000)
    return () => clearTimeout(timer)
  }, [hasPendingReel, setId, checkingReel, result?.posts]) // eslint-disable-line react-hooks/exhaustive-deps
  const igName = posting.igName
  const fbName = posting.fbName

  function togglePlatform(p) { setPlatforms(ps => (ps.includes(p) ? ps.filter(x => x !== p) : [...ps, p])) }

  // Save (create or update) the set so post / schedule act on exactly what is on screen.
  // Auto captions are stored as null (built at post time). A non-empty typed caption is an override.
  const captionPatch = () => (edited ? { caption, includeHashtags: hashtags, captionAuto: false } : { caption: null, includeHashtags: hashtags, captionAuto: true })
  async function save() {
    let id = setId
    if (kind === 'roundup') {
      if (roundup && ids.join(',') !== roundup.items.map(i => i.event_id).join(',') && ids.length === roundup.items.length) {
        const set = await api.reorderSet(id, ids)
        if (!set.caption_edited && edited) setEdited(false)
      } else if (roundup && ids.length !== roundup.items.length) await api.updateSet(id, { eventIds: ids })
      await api.updateSet(id, captionPatch())
      return id
    }
    if (!id) { id = (await api.createSet({ name: setName || 'Admin set', eventIds: ids, filter, includeHashtags: hashtags, caption: edited ? caption : null })).id; setSetId(id) }
    else await api.updateSet(id, { eventIds: ids, filter, ...captionPatch() })
    onSetSaved?.(id)
    return id
  }

  async function run() {
    setBusy(true); setError('')
    try {
      const id = await save()
      // Saved after save(): a manual set's save rewrites its filter, which would drop the placement.
      await api.setPlacement(id, placement)
      let r
      if (confirm === 'now') {
        if (kind === 'roundup') await api.approveRoundup(id, platforms, 'now')
        r = await api.postNow(id, platforms)
        const rows = r.posts || r.results || []
        setResult({ posts: rows, results: r.results, dry_run: r.dry_run, mock: r.mock || meta?.mock })
        if (Array.isArray(r.stories)) setStories(r.stories)
        setSetStatus(r.set_status || r.set?.status || (rows.some(isPendingReel) ? 'scheduled' : rows.some(p => p.status === 'failed') && rows.some(p => p.status === 'posted') ? 'failed' : rows.every(p => p.status === 'posted') ? 'posted' : 'failed'))
      } else {
        const iso = localToUtcIso(slot.date, slot.time, 'America/Detroit')
        if (!iso || new Date(iso).getTime() <= Date.now() + 60000) throw new Error('Pick a time at least a minute from now.')
        r = kind === 'roundup' ? await api.approveRoundup(id, platforms, iso) : await api.scheduleSet(id, platforms, iso)
        setResult({ posts: r.posts || r.results || [], scheduled_for: r.set?.scheduled_for || iso, mock: r.mock || meta?.mock })
        setSetStatus(r.set_status || r.set?.status || 'scheduled')
      }
      setConfirm(null); setShowSchedule(false)
      onFinished?.(r)
    } catch (e) {
      setError(explainError(e.code, e.message, e.status) || e.message || 'Something went wrong')
      setConfirm(null)
    } finally { setBusy(false) }
  }

  async function cancel() {
    setBusy(true); setError('')
    try { const r = await api.cancelSchedule(setId); setSetStatus(r.status); setResult(x => x && { ...x, posts: x.posts.map(p => (p.status === 'scheduled' ? { ...p, status: 'cancelled' } : p)) }) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  async function zip() {
    setZipNote('Preparing…'); setError('')
    try {
      const n = await downloadSetZip(items.map(i => ({ event: i.event, slideUrl: size === 'story' ? i.storyUrl : i.slideUrl })), caption, { name: (setName || 'high-energy-set').toLowerCase().replace(/[^a-z0-9]+/g, '-'), size, onProgress: (i, t) => setZipNote(`Preparing ${i + 1}/${t}…`) })
      setZipNote(`Downloaded ${n} images + caption`)
    } catch (e) { setZipNote(''); setError(`Download failed: ${e.message}`) }
  }

  const summary = platforms.map(p => `${PLATFORM_LABEL[p]} (${KIND_LABEL[postKind(p, ids.length)]})`).join(' and ')
  const previewPlatform = platforms.includes('instagram') || !platforms.length ? 'instagram' : 'facebook'

  return (
    <div className="space-y-3">
      <Section title={`Post order · ${ids.length}/${MAX_SET}`} data-testid="as-order-section">
        {ids.length ? <ReorderStrip items={items} onReorder={(list) => onReorder(list.map(x => x.event.id))} onRemove={onRemove} max={MAX_SET} />
          : <p className="text-sm text-gray-400">Tick flyers above. Up to {MAX_SET} go in one post.</p>}
      </Section>

      {ids.length > 0 && <>
        <Section title="Post to" data-testid="as-targets">
          <div className="grid grid-cols-2 gap-2">
            {['facebook', 'instagram'].map(p => {
              const on = platforms.includes(p)
              return (
                <button key={p} type="button" aria-pressed={on} onClick={() => togglePlatform(p)} disabled={locked}
                  className={`press flex min-h-[64px] flex-col items-start justify-center rounded-control px-3 text-left ring-1 disabled:opacity-60 ${on ? 'bg-brand/15 ring-brand/60' : 'bg-white/[0.04] ring-white/10'}`}>
                  <span className="flex w-full items-center justify-between gap-2 text-sm font-semibold">{PLATFORM_LABEL[p]}<span className={`flex h-5 w-5 items-center justify-center rounded-md text-[11px] ${on ? 'bg-brand text-brand-fg' : 'ring-1 ring-white/40'}`}>{on ? '✓' : ''}</span></span>
                  <span className="text-xs text-gray-400">{p === 'instagram' ? (ids.length > 1 ? `Carousel, ${ids.length} slides` : 'Single post') : (ids.length > 1 ? `Multi-photo post, ${ids.length}` : 'Photo post')}</span>
                  <span className="truncate text-[11px] text-gray-500">{p === 'instagram' ? igName : fbName}</span>
                </button>
              )
            })}
          </div>
          {problem && <p className="mt-2 text-xs text-amber-300">{problem}</p>}
          <div className="mt-3" data-testid="as-placement">
            <p className="mb-1.5 text-xs font-semibold text-gray-300">Post as</p>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Post as">
              {[['feed', 'Feed'], ['stories', 'Stories'], ['both', 'Both']].map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={placement === v} disabled={locked && v !== placement} onClick={() => setPlacementState(v)}
                  className={`press touch rounded-control px-2 text-sm font-semibold ring-1 disabled:opacity-60 ${placement === v ? 'bg-brand/15 text-brand ring-brand/60' : 'bg-white/[0.04] text-gray-300 ring-white/10'}`}>{l}</button>
              ))}
            </div>
            {placement !== 'feed' && <p className="mt-1.5 text-xs text-gray-400">Stories post without captions; add link stickers from your phone.</p>}
          </div>
        </Section>

        <div className="space-y-3 lg:grid lg:grid-cols-2 lg:gap-3 lg:space-y-0">
          <Section title="Preview">
            <PostPreview items={items} caption={caption} platform={previewPlatform} accountName={previewPlatform === 'instagram' ? igName.replace('@', '') : fbName} size={size} onSize={setSize} />
          </Section>
          <Section title="Caption">
            <CaptionEditor value={caption} onChange={(v) => { setCaption(v); setEdited(true) }} edited={edited} stale={capStale} error={capError} hashtags={hashtags} onHashtags={(v) => { setHashtags(v); setEdited(false) }} onRebuild={() => rebuild(true)} loading={capLoading} />
          </Section>
        </div>

        <Section title="Send it" data-testid="as-actions">
          {!metaOk && <div className="mb-2"><Notice tone="warn">Posting is off until a Facebook or Instagram account is connected and turned on under Profile → Posting accounts. You can still download the images and caption.</Notice></div>}
          {meta?.mock && <div className="mb-2"><Notice tone="info">Preview mode: Post and Schedule are simulated and nothing reaches Facebook or Instagram.</Notice></div>}
          <div className="grid grid-cols-3 gap-2">
            <button type="button" disabled={!!problem || !metaOk || busy || locked} onClick={() => setConfirm('now')} className="press touch rounded-control bg-brand px-2 text-sm font-bold text-brand-fg disabled:opacity-40">{kind === 'roundup' ? 'Approve & post' : 'Post now'}</button>
            <button type="button" disabled={!!problem || !metaOk || busy || locked} onClick={() => setShowSchedule(v => !v)} aria-expanded={showSchedule} className="press touch rounded-control bg-raised px-2 text-sm font-semibold ring-1 ring-brand/40 disabled:opacity-40">Schedule</button>
            <button type="button" disabled={!ids.length || busy} onClick={zip} className="press touch rounded-control bg-raised px-2 text-sm disabled:opacity-40">Download</button>
          </div>
          {zipNote && <p className="mt-2 text-xs text-gray-400" role="status">{zipNote}</p>}
          {showSchedule && !locked && (
            <div className="mt-3 rounded-control bg-black/30 p-3 ring-1 ring-white/10">
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-gray-400">Date<input type="date" value={slot.date} min={todayKey('America/Detroit')} onChange={e => setSlot(s => ({ ...s, date: e.target.value }))} className="mt-1 h-11 w-full rounded-control bg-raised px-2 text-base text-white [color-scheme:dark] sm:text-sm" /></label>
                <label className="text-xs text-gray-400">Time<input type="time" value={slot.time} step="900" onChange={e => setSlot(s => ({ ...s, time: e.target.value }))} className="mt-1 h-11 w-full rounded-control bg-raised px-2 text-base text-white [color-scheme:dark] sm:text-sm" /></label>
              </div>
              <p className="mt-2 text-xs text-gray-500">Detroit time ({detroitTime(localToUtcIso(slot.date, slot.time, 'America/Detroit')) || 'pick a time'}). Posts go out within 15 minutes of this time.</p>
              <button type="button" disabled={busy} onClick={() => setConfirm('schedule')} className="press touch mt-2 w-full rounded-control bg-brand text-sm font-bold text-brand-fg">{kind === 'roundup' ? 'Approve & schedule' : 'Schedule post'}</button>
            </div>
          )}
          {setId && ['posted', 'failed'].includes(setStatus) && (
            <div className="mt-3" data-testid="as-post-stories">
              <button type="button" disabled={storyBusy || busy || !metaOk} onClick={() => setConfirmStories(true)} className="press touch w-full rounded-control bg-raised px-2 text-sm font-semibold ring-1 ring-brand/40 disabled:opacity-40">{storyBusy ? 'Posting stories…' : 'Post as stories'}</button>
              <p className="mt-1.5 text-xs text-gray-400">Posts each slide as a story on {platforms.map(p => PLATFORM_LABEL[p]).join(' and ') || 'Facebook and Instagram'}, in slide order. The feed post is never posted again. Stories post without captions; add link stickers from your phone.</p>
            </div>
          )}
          {stories.length > 0 && (
            <div className="mt-3 space-y-1.5" data-testid="as-story-results">
              {stories.map(st => (
                <div key={st.platform} className="rounded-control bg-white/[0.04] px-3 py-2 text-sm ring-1 ring-white/10">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{PLATFORM_LABEL[st.platform]} <span className="text-gray-500">· Stories{st.total ? ` · ${st.posted}/${st.total} slides` : ''}</span></span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_TONE[st.status] || STATUS_TONE.draft}`}>{st.status}</span>
                  </div>
                  {(st.accounts || []).flatMap(a => (a.slides || []).filter(sl => sl.status === 'failed').map(sl => <p key={`${a.account_id}-${sl.index}`} className="mt-1 text-xs text-red-300">{a.label ? `${a.label}, ` : ''}slide {sl.index + 1}: {sl.error}</p>))}
                  {st.error && !(st.accounts || []).some(a => (a.slides || []).some(sl => sl.status === 'failed')) && <p className="mt-1 text-xs text-red-300">{st.error}</p>}
                </div>
              ))}
            </div>
          )}
          {error && <div className="mt-2"><Notice tone="error">{error}</Notice></div>}
          {result?.posts?.length > 0 && (
            <div className="mt-3 space-y-1.5" data-testid="as-results-status">
              {result.scheduled_for && setStatus === 'scheduled' && <p className="text-sm text-sky-200">Scheduled for {detroitTime(result.scheduled_for)}</p>}
              {result.posts.some(p => p.status === 'posted') && result.posts.some(p => p.status === 'failed') && (
                <Notice tone="warn">{result.posts.filter(p => p.status === 'posted').map(p => PLATFORM_LABEL[p.platform]).join(' and ')} went out, but {result.posts.filter(p => p.status === 'failed').map(p => PLATFORM_LABEL[p.platform]).join(' and ')} failed. You can retry the failed side without posting again to the one that worked.</Notice>
              )}
              {result.dry_run && <Notice tone="info">Dry run: nothing reached Facebook or Instagram. You can post for real when you’re ready.</Notice>}
              {result.posts.map(p => {
                const pending = isPendingReel(p)
                return (
                  <div key={p.id} className="flex items-center gap-2 rounded-control bg-white/[0.04] px-3 py-2 text-sm ring-1 ring-white/10">
                    <span className="min-w-0 flex-1 truncate">{PLATFORM_LABEL[p.platform]} <span className="text-gray-500">· {pending ? 'Reel' : (KIND_LABEL[p.kind] || p.kind)}</span></span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${pending ? STATUS_TONE.posting : (STATUS_TONE[p.status] || STATUS_TONE.draft)}`}>{pending ? 'Processing Reel' : p.status}</span>
                    {p.permalink && <a href={p.permalink} target="_blank" rel="noopener noreferrer" className="text-xs text-brand underline">Open</a>}
                  </div>
                )
              })}
              {hasPendingReel && (
                <div className="space-y-2">
                  <Notice tone="info">{checkingReel ? 'Checking whether Instagram finished processing the Reel…' : 'Instagram is still processing the video. This page checks automatically and publishes it once ready.'}</Notice>
                  <button type="button" disabled={checkingReel || busy} onClick={() => checkPendingReel({ manual: true })} className="touch w-full rounded-control bg-raised text-sm font-semibold ring-1 ring-brand/40 disabled:opacity-40">{checkingReel ? 'Checking Reel…' : 'Check Reel status'}</button>
                </div>
              )}
              {result.posts.filter(p => !isPendingReel(p) && (p.error || p.warning)).map(p => <p key={`e-${p.id}`} className="text-xs text-red-300">{PLATFORM_LABEL[p.platform]}: {p.error || p.warning}</p>)}
              {(result.mock || meta?.mock) && !result.dry_run && <p className="text-xs text-gray-500">Simulated: nothing was sent to Meta.</p>}
              {setStatus === 'scheduled' && !hasPendingReel && <button type="button" disabled={busy} onClick={cancel} className="touch w-full rounded-control bg-raised text-sm text-red-300">Cancel schedule</button>}
            </div>
          )}
          {footer}
        </Section>
      </>}

      <Confirm open={!!confirm} busy={busy} onCancel={() => setConfirm(null)} onConfirm={run}
        title={confirm === 'now' ? (kind === 'roundup' ? 'Approve and post now?' : 'Post now?') : (kind === 'roundup' ? 'Approve and schedule?' : 'Schedule this post?')}
        confirmLabel={confirm === 'now' ? 'Post now' : 'Schedule'}
        body={<>
          <p>{ids.length} flyer{ids.length === 1 ? '' : 's'} to {summary}{confirm === 'schedule' ? ` on ${detroitTime(localToUtcIso(slot.date, slot.time, 'America/Detroit'))}` : ', right away'}.</p>
          <p className="mt-2 text-gray-400">{confirm === 'now' ? 'This publishes publicly on the brand accounts and can’t be undone from here.' : 'You can cancel it here until it goes out.'}</p>
        </>} />
      <Confirm open={confirmStories} busy={storyBusy} onCancel={() => setConfirmStories(false)} onConfirm={postAsStories}
        title="Post as stories?" confirmLabel="Post stories"
        body={<><p>{ids.length} slide{ids.length === 1 ? '' : 's'} as stories, in order, on {platforms.map(p => PLATFORM_LABEL[p]).join(' and ') || 'Facebook and Instagram'}.</p><p className="mt-2 text-gray-400">The feed post is not posted again. Stories post without captions; add link stickers from your phone.</p></>} />
    </div>
  )
}
