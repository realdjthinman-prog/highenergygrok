// Custom posts on the Weekly roundup tab: uploaded feed images (carousel), separate story frames, an optional video, and a
// caption. A custom post is a draft until the signed-in admin presses "Post now" (or schedules it); posting goes through the
// same /api/social/post path, duplicate guard and logging as every other set.
import { useCallback, useEffect, useState } from 'react'
import * as api from '../../lib/adminShareApi'
import { postingState } from '../../lib/adminSharePosting'
import { Section, Notice } from './bits'

const PLACEMENT_LABEL = { feed: 'Feed', stories: 'Stories', both: 'Both' }

function Thumbs({ urls, ratio }) {
  if (!urls?.length) return <p className="text-xs text-gray-500">None</p>
  return (
    <div className="flex flex-wrap gap-2">
      {urls.map((u, i) => <img key={u + i} src={u} alt={`Slide ${i + 1}`} className="w-20 rounded-md bg-black object-contain ring-1 ring-white/10" style={{ aspectRatio: ratio }} />)}
    </div>
  )
}

function CustomDraft({ set, meta, userId, onChanged }) {
  const custom = set.custom || { feed: [], stories: [], video: null }
  const [caption, setCaption] = useState(set.caption || '')
  const [placement, setPlacement] = useState(api.placementOfFilter(set.filter))
  const [platforms, setPlatforms] = useState(set.platforms?.length ? set.platforms : ['facebook', 'instagram'])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [result, setResult] = useState(null)
  const locked = ['posting', 'posted', 'scheduled'].includes(set.status)
  const metaOk = postingState(meta).ok
  const posts = result?.posts || set.posts || []

  async function saveEdits() {
    await api.updateCustomPost({ id: set.id, caption, placement })
  }
  async function addFiles(kind, fileList) {
    const files = [...(fileList || [])]
    if (!files.length) return
    setBusy('upload'); setError('')
    try {
      const urls = await api.uploadCustomMedia(files, userId, { video: kind === 'video' })
      if (kind === 'video') await api.updateCustomPost({ id: set.id, video: urls[0] })
      else await api.updateCustomPost({ id: set.id, [kind]: [...(custom[kind] || []), ...urls].slice(0, 10) })
      await onChanged()
    } catch (e) { setError(e.message || 'Upload failed') } finally { setBusy('') }
  }
  async function removeAt(kind, i) {
    setBusy('save'); setError('')
    try {
      if (kind === 'video') await api.updateCustomPost({ id: set.id, video: null })
      else await api.updateCustomPost({ id: set.id, [kind]: custom[kind].filter((_, j) => j !== i) })
      await onChanged()
    } catch (e) { setError(e.message) } finally { setBusy('') }
  }
  async function postNow() {
    setBusy('post'); setError('')
    try {
      await saveEdits()
      const r = await api.postNow(set.id, platforms)
      setResult(r)
      await onChanged()
    } catch (e) { setError(e.message || 'Could not post') } finally { setBusy(''); setConfirm(false) }
  }
  const toggle = (p) => setPlatforms(ps => (ps.includes(p) ? ps.filter(x => x !== p) : [...ps, p]))

  return (
    <Section title={set.name} aside={<span className={`rounded-full px-2 py-0.5 text-xs ${set.status === 'draft' ? 'bg-amber-500/15 text-amber-300' : 'bg-brand/15 text-brand'}`}>{set.status === 'draft' ? 'Draft' : set.status}</span>} data-testid="as-custom-draft">
      <p className="text-xs text-gray-500">Custom post · {custom.feed.length} feed image{custom.feed.length === 1 ? '' : 's'} · {custom.stories.length} story frame{custom.stories.length === 1 ? '' : 's'}{custom.video ? ' · video' : ''}</p>
      {set.needs_review && <div className="mt-2"><Notice tone="warn">Something changed since this draft was saved. Press Save, then post.</Notice></div>}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-xs font-semibold text-gray-300">Feed images (4:5)</p>
          <Thumbs urls={custom.feed} ratio="4 / 5" />
          {!locked && <div className="mt-1 flex flex-wrap gap-2">
            <label className="touch cursor-pointer rounded-control bg-raised px-2 text-xs">Add feed images<input type="file" accept="image/*" multiple className="hidden" disabled={!!busy} onChange={e => { addFiles('feed', e.target.files); e.target.value = '' }} /></label>
            {custom.feed.length > 0 && <button type="button" className="text-xs text-red-300" disabled={!!busy} onClick={() => removeAt('feed', custom.feed.length - 1)}>Remove last</button>}
          </div>}
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold text-gray-300">Story frames (9:16)</p>
          <Thumbs urls={custom.stories} ratio="9 / 16" />
          {!locked && <div className="mt-1 flex flex-wrap gap-2">
            <label className="touch cursor-pointer rounded-control bg-raised px-2 text-xs">Add story frames<input type="file" accept="image/*" multiple className="hidden" disabled={!!busy} onChange={e => { addFiles('stories', e.target.files); e.target.value = '' }} /></label>
            {custom.stories.length > 0 && <button type="button" className="text-xs text-red-300" disabled={!!busy} onClick={() => removeAt('stories', custom.stories.length - 1)}>Remove last</button>}
          </div>}
        </div>
      </div>
      <div className="mt-3">
        <p className="mb-1 text-xs font-semibold text-gray-300">Video (optional: Instagram Reel / Facebook video instead of feed images)</p>
        {custom.video ? <video src={custom.video} controls className="max-h-48 rounded-md" /> : <p className="text-xs text-gray-500">None</p>}
        {!locked && <div className="mt-1 flex gap-2">
          <label className="touch cursor-pointer rounded-control bg-raised px-2 text-xs">{custom.video ? 'Replace video' : 'Add video'}<input type="file" accept="video/mp4,video/quicktime" className="hidden" disabled={!!busy} onChange={e => { addFiles('video', e.target.files); e.target.value = '' }} /></label>
          {custom.video && <button type="button" className="text-xs text-red-300" disabled={!!busy} onClick={() => removeAt('video')}>Remove video</button>}
        </div>}
      </div>

      <label className="mt-3 block text-xs font-semibold text-gray-300">Caption
        <textarea value={caption} onChange={e => setCaption(e.target.value)} disabled={locked} rows={9} className="mt-1 w-full rounded-control bg-white/[0.04] p-2 text-sm font-normal text-gray-100 ring-1 ring-white/10" data-testid="as-custom-caption" />
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {['facebook', 'instagram'].map(p => (
          <button key={p} type="button" aria-pressed={platforms.includes(p)} disabled={locked} onClick={() => toggle(p)}
            className={`press touch rounded-control px-2 text-sm ring-1 ${platforms.includes(p) ? 'bg-brand/15 text-brand ring-brand/60' : 'bg-white/[0.04] text-gray-300 ring-white/10'}`}>{p === 'facebook' ? 'Facebook Page' : 'Instagram'}</button>
        ))}
      </div>
      <div className="mt-3" role="radiogroup" aria-label="Post as">
        <p className="mb-1.5 text-xs font-semibold text-gray-300">Post as</p>
        <div className="flex gap-1.5">
          {['feed', 'stories', 'both'].map(v => (
            <button key={v} type="button" role="radio" aria-checked={placement === v} disabled={locked} onClick={() => setPlacement(v)}
              className={`press touch rounded-control px-2 text-sm font-semibold ring-1 ${placement === v ? 'bg-brand/15 text-brand ring-brand/60' : 'bg-white/[0.04] text-gray-300 ring-white/10'}`}>{PLACEMENT_LABEL[v]}</button>
          ))}
        </div>
      </div>

      {!locked && <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={!!busy} onClick={async () => { setBusy('save'); setError(''); try { await saveEdits(); await onChanged() } catch (e) { setError(e.message) } finally { setBusy('') } }} className="press touch rounded-control bg-raised px-3 text-sm">Save</button>
        <button type="button" disabled={!!busy || !metaOk || !platforms.length} onClick={() => setConfirm(true)} className="press touch rounded-control bg-brand px-3 text-sm font-bold text-brand-fg disabled:opacity-40" data-testid="as-custom-post">Post now</button>
      </div>}
      {confirm && <div className="mt-3 rounded-control bg-white/[0.04] p-3 ring-1 ring-white/10" role="dialog" aria-label="Post now?">
        <p className="text-sm">Post “{set.name}” to {platforms.map(p => (p === 'facebook' ? 'Facebook Page' : 'Instagram')).join(' and ')} as {PLACEMENT_LABEL[placement]}, right away?</p>
        <p className="mt-1 text-xs text-gray-400">This publishes publicly on the brand accounts and can’t be undone from here.</p>
        <div className="mt-2 flex gap-2">
          <button type="button" disabled={!!busy} onClick={() => setConfirm(false)} className="press touch rounded-control bg-raised px-3 text-sm">Cancel</button>
          <button type="button" disabled={!!busy} onClick={postNow} className="press touch rounded-control bg-brand px-3 text-sm font-bold text-brand-fg">{busy === 'post' ? 'Posting…' : 'Post now'}</button>
        </div>
      </div>}
      {busy === 'upload' && <p className="mt-2 text-xs text-gray-400" role="status">Uploading…</p>}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
      {posts.length > 0 && <ul className="mt-2 space-y-1 text-xs">
        {posts.map(p => <li key={p.id}>{p.platform === 'facebook' ? 'Facebook Page' : 'Instagram'} · {p.status}{p.permalink ? <> · <a className="underline" href={p.permalink} target="_blank" rel="noopener noreferrer">View</a></> : null}{p.error ? <span className="text-red-300"> · {p.error}</span> : null}</li>)}
      </ul>}
      {(result?.stories || []).length > 0 && <ul className="mt-1 space-y-1 text-xs">
        {result.stories.map(s => <li key={s.platform}>{s.platform === 'facebook' ? 'Facebook Page' : 'Instagram'} · Stories · {s.status}{s.error ? <span className="text-red-300"> · {s.error}</span> : null}</li>)}
      </ul>}
    </Section>
  )
}

function NewCustom({ userId, onCreated }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [caption, setCaption] = useState('')
  const [feed, setFeed] = useState([])
  const [stories, setStories] = useState([])
  const [video, setVideo] = useState(null)
  const [placement, setPlacement] = useState('both')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function pick(kind, fileList) {
    const files = [...(fileList || [])]
    if (!files.length) return
    setBusy(true); setError('')
    try {
      const urls = await api.uploadCustomMedia(files, userId, { video: kind === 'video' })
      if (kind === 'feed') setFeed(f => [...f, ...urls].slice(0, 10))
      if (kind === 'stories') setStories(s => [...s, ...urls].slice(0, 10))
      if (kind === 'video') setVideo(urls[0])
    } catch (e) { setError(e.message || 'Upload failed') } finally { setBusy(false) }
  }
  async function create() {
    setBusy(true); setError('')
    try {
      await api.createCustomPost({ name: name || 'Custom post', caption, feed, stories, video, placement })
      setOpen(false); setName(''); setCaption(''); setFeed([]); setStories([]); setVideo(null)
      await onCreated()
    } catch (e) { setError(e.message || 'Could not save the draft') } finally { setBusy(false) }
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="press touch rounded-control bg-raised px-3 text-sm font-semibold ring-1 ring-brand/40" data-testid="as-custom-new">Custom post</button>
  return (
    <Section title="New custom post" data-testid="as-custom-form">
      <input value={name} onChange={e => setName(e.target.value)} placeholder="Title" className="w-full rounded-control bg-white/[0.04] p-2 text-sm ring-1 ring-white/10" />
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        <label className="touch cursor-pointer rounded-control bg-raised px-2">Feed images ({feed.length})<input type="file" accept="image/*" multiple className="hidden" onChange={e => { pick('feed', e.target.files); e.target.value = '' }} /></label>
        <label className="touch cursor-pointer rounded-control bg-raised px-2">Story frames ({stories.length})<input type="file" accept="image/*" multiple className="hidden" onChange={e => { pick('stories', e.target.files); e.target.value = '' }} /></label>
        <label className="touch cursor-pointer rounded-control bg-raised px-2">{video ? 'Video added' : 'Video (optional)'}<input type="file" accept="video/mp4,video/quicktime" className="hidden" onChange={e => { pick('video', e.target.files); e.target.value = '' }} /></label>
      </div>
      <Thumbs urls={[...feed]} ratio="4 / 5" />
      <textarea value={caption} onChange={e => setCaption(e.target.value)} placeholder="Caption" rows={6} className="mt-2 w-full rounded-control bg-white/[0.04] p-2 text-sm ring-1 ring-white/10" />
      <div className="mt-2 flex gap-1.5" role="radiogroup" aria-label="Post as">
        {['feed', 'stories', 'both'].map(v => <button key={v} type="button" role="radio" aria-checked={placement === v} onClick={() => setPlacement(v)} className={`press touch rounded-control px-2 text-sm ${placement === v ? 'bg-brand/15 text-brand' : 'bg-white/[0.04] text-gray-300'}`}>{PLACEMENT_LABEL[v]}</button>)}
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className="press touch rounded-control bg-raised px-3 text-sm">Cancel</button>
        <button type="button" disabled={busy || (!feed.length && !stories.length && !video)} onClick={create} className="press touch rounded-control bg-brand px-3 text-sm font-bold text-brand-fg disabled:opacity-40">Save draft</button>
      </div>
      {busy && <p className="mt-2 text-xs text-gray-400" role="status">Working…</p>}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </Section>
  )
}

export default function CustomPosts({ meta, userId }) {
  const [sets, setSets] = useState([])
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try { const r = await api.listCustomPosts(); setSets(r.sets || []); setError('') } catch (e) { setError(e.message || 'Could not load custom posts') }
  }, [])
  useEffect(() => { load() }, [load])
  return (
    <div className="space-y-3" data-testid="as-custom-posts">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold">Custom posts</h2>
        <NewCustom userId={userId} onCreated={load} />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {sets.map(s => <CustomDraft key={s.id + s.updated_at} set={s} meta={meta} userId={userId} onChanged={load} />)}
    </div>
  )
}
