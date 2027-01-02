import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { RECAP_BATCH_MAX, formatDuration, selectRecapBatch } from '../lib/recap'
import { addRecapMedia, deleteRecapMedia } from '../lib/recapApi'
import { snapshotRecapFile, uploadRecapFile } from '../lib/recapUpload'
import { showToast } from '../lib/toast'
import RecapLightbox from './RecapLightbox'
import { FlagIcon } from './FlagSheet'
import RecapMediaReportSheet from './RecapMediaReportSheet'


function mediaThumb(item) {
  return item.media_type === 'video' ? (item.poster_url || item.thumbnail_url) : (item.thumbnail_url || item.url)
}

function MediaThumb({ item, thumb }) {
  if (item.media_type === 'audio') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-zinc-800 to-black px-3 text-center text-white/85" data-testid="recap-audio-thumb">
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="rgb(236,174,19)" strokeWidth="1.8" aria-hidden="true"><path d="M9 18V6l11-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></svg>
        <span className="line-clamp-2 text-xs font-semibold">{item.caption || item.title || 'Live audio'}</span>
      </div>
    )
  }
  if (thumb) {
    return (
      <img
        src={thumb}
        alt={item.caption || 'Recap media'}
        loading="lazy"
        className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
      />
    )
  }
  return <video src={item.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
}

function ReportDot({ item, onReport }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onReport(item) }}
      aria-label="Report this recap item"
      title="Report"
      data-testid="recap-tile-report"
      className="absolute left-1 top-1 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full"
    >
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white/90 backdrop-blur-sm transition hover:bg-black/80 hover:text-brand">
        <FlagIcon width="14" height="14" />
      </span>
    </button>
  )
}

function Uploader({ item }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {item.uploader_avatar ? (
        <img src={item.uploader_avatar} alt="" className="h-4 w-4 rounded-full object-cover" />
      ) : (
        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white/15 text-[9px] font-bold uppercase text-brand">
          {String(item.uploader_name || 'A').slice(0, 1)}
        </span>
      )}
      <span className="truncate text-[11px] font-semibold text-white/90">{item.uploader_name || 'Attendee'}</span>
    </div>
  )
}

export default function RecapMediaSection({
  eventId,
  isPast,
  items,
  user,
  isAdmin,
  isEventOwner = false,
  schemaReady,
  onUploaded,
  onDeleted,
  onRefresh,
  onRequireSignIn,
  // Controlled composer (the page's bottom "Add media" bar). Falls back to internal state when not provided.
  composerOpen: composerOpenProp,
  onComposerOpenChange,
  hideAddButton = false,
}) {
  const [composerOpenState, setComposerOpen] = useState(false)
  const composerOpen = composerOpenProp ?? composerOpenState
  const setComposer = (next) => {
    const value = typeof next === 'function' ? next(composerOpen) : next
    setComposerOpen(value)
    if (onComposerOpenChange) onComposerOpenChange(value)
  }
  // Selected-but-not-yet-published files: [{ id, file, previewUrl, mediaType, status: 'ready' | 'uploading' | 'failed', error }]
  const [drafts, setDrafts] = useState([])
  const draftsRef = useRef(drafts)
  draftsRef.current = drafts
  const nextDraftId = useRef(0)
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(null) // { done, total }
  const [notices, setNotices] = useState([]) // short messages: over-limit, rejected files, failed uploads
  const [lightboxIdx, setLightboxIdx] = useState(null)
  const [reportItem, setReportItem] = useState(null)
  const inputRef = useRef(null)

  const uid = user?.id || null
  const canDeleteItem = (item) => !!uid && item.category !== 'live' && (!item.event_id || item.event_id === eventId) && (item.uploaded_by === uid || isEventOwner || isAdmin)
  function handleRequestReport(item) {
    if (!uid) { onRequireSignIn?.(); return }
    setReportItem(item)
  }

  // Free preview object URLs when the section unmounts.
  useEffect(() => () => {
    draftsRef.current.forEach((d) => { if (d.previewUrl) URL.revokeObjectURL(d.previewUrl) })
  }, [])

  function clearDrafts() {
    draftsRef.current.forEach((d) => { if (d.previewUrl) URL.revokeObjectURL(d.previewUrl) })
    setDrafts([])
    setNotices([])
    setProgress(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  async function handleFileChange(e) {
    const picked = Array.from(e.target.files || [])
    if (!picked.length || uploading) return
    // Copy the picked files into memory BEFORE clearing the input. On Android the picked File can be backed by a
    // content:// provider, and clearing the input (or reading it later at Publish) can make that stream fail,
    // which showed up as a bare "Failed to fetch" during upload.
    const copies = new Map()
    const unreadable = []
    for (const f of picked) {
      try {
        copies.set(f, await snapshotRecapFile(f))
      } catch (err) {
        unreadable.push({ name: String(f?.name || 'File'), error: String(err?.message || 'Could not read that file.') })
      }
    }
    // Allow picking the same file again later.
    if (inputRef.current) inputRef.current.value = ''
    const current = draftsRef.current
    const readable = picked.filter((f) => copies.has(f))
    const batch = selectRecapBatch(readable, current.length)
    const accepted = batch.accepted.map(({ file, mediaType }) => ({ file: copies.get(file) || file, mediaType }))
    const rejected = [...unreadable, ...batch.rejected]
    const overLimit = batch.overLimit
    const added = accepted.map(({ file, mediaType }) => ({
      id: 'd' + (nextDraftId.current++),
      file,
      mediaType,
      previewUrl: URL.createObjectURL(file),
      status: 'ready',
      error: '',
    }))
    const msgs = []
    if (overLimit > 0) msgs.push('Up to ' + RECAP_BATCH_MAX + ' at a time. ' + overLimit + ' not added.')
    rejected.forEach((r) => msgs.push(r.name + ': ' + r.error))
    setDrafts([...current, ...added])
    setNotices(msgs)
  }

  function removeDraft(id) {
    if (uploading) return
    setDrafts((prev) => {
      const gone = prev.find((d) => d.id === id)
      if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl)
      return prev.filter((d) => d.id !== id)
    })
  }

  async function handleUpload(e) {
    e.preventDefault()
    const queue = draftsRef.current
    if (!queue.length || !uid || uploading) return
    setUploading(true)
    setNotices([])
    setProgress({ done: 0, total: queue.length })
    const published = []
    const failed = []
    for (let i = 0; i < queue.length; i++) {
      const d = queue[i]
      setDrafts((prev) => prev.map((x) => (x.id === d.id ? { ...x, status: 'uploading', error: '' } : x)))
      try {
        const uploaded = await uploadRecapFile(supabase, d.file, { eventId, userId: uid })
        const row = await addRecapMedia({
          eventId,
          url: uploaded.url,
          mediaType: uploaded.mediaType,
          thumbnailUrl: uploaded.thumbnailUrl,
          posterUrl: uploaded.posterUrl,
          caption: null,
          width: uploaded.width,
          height: uploaded.height,
          duration: uploaded.duration,
        })
        published.push({ draft: d, row })
        if (d.previewUrl) URL.revokeObjectURL(d.previewUrl)
        setDrafts((prev) => prev.filter((x) => x.id !== d.id))
        if (row) onUploaded?.(row)
      } catch (err) {
        let msg = String(err?.message || 'Could not upload.').replace(/^[a-z_]+:\s*/i, '')
        // Browsers report a blocked or dropped request as a bare TypeError: "Failed to fetch" (Chrome) or "Load failed" (Safari).
        if (/failed to fetch|load failed|networkerror|network request failed/i.test(msg)) {
          msg = 'The upload could not reach storage. Check your connection and tap Publish again.'
        }
        failed.push({ draft: d, msg })
        setDrafts((prev) => prev.map((x) => (x.id === d.id ? { ...x, status: 'failed', error: msg } : x)))
      }
      setProgress({ done: i + 1, total: queue.length })
    }
    setUploading(false)
    setProgress(null)
    if (published.length) {
      // Refresh the gallery from the server so it matches what was saved.
      try { await onRefresh?.() } catch { /* published rows were already added locally */ }
    }
    if (failed.length) {
      setNotices([
        failed.length + ' of ' + queue.length + " didn't upload:",
        ...failed.map((f) => f.draft.file.name + ': ' + f.msg),
      ])
      if (published.length) showToast({ text: published.length + ' published, ' + failed.length + ' failed' })
    } else {
      setComposer(false)
      if (inputRef.current) inputRef.current.value = ''
      showToast({ text: published.length === 1 ? 'Recap media published!' : published.length + ' added to the recap!' })
    }
  }

  async function handleDelete(mediaId) {
    try {
      await deleteRecapMedia(mediaId)
      showToast({ text: 'Recap item removed' })
      onDeleted?.(mediaId)
    } catch (err) {
      showToast({ text: String(err?.message || 'Could not remove item').replace(/^[a-z_]+:s*/i, '') })
    }
  }

  return (
    <section aria-label="Recap photos and videos" className="space-y-4" data-testid="recap-media-section">
      <div className={hideAddButton ? 'sr-only' : 'flex flex-wrap items-center justify-between gap-3'}>
        <div>
          <h2 className="font-display text-lg font-bold uppercase tracking-wide text-foreground">
            Recap Photos &amp; Videos
          </h2>
          <p className="text-xs text-muted-foreground">
            {items.length > 0
              ? `${items.length} ${items.length === 1 ? 'moment' : 'moments'} shared from this night`
              : 'Share photos or short clips from the night — publishes right away.'}
          </p>
        </div>

        {isPast && schemaReady && (
          uid ? (
            <button
              type="button"
              onClick={() => setComposer(o => !o)}
              data-testid={hideAddButton ? undefined : 'recap-add-media-btn'}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-control bg-brand px-4 text-sm font-semibold text-brand-fg transition hover:brightness-105 active:scale-[0.98]"
            >
              {composerOpen ? 'Cancel' : '+ Add photo / video'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onRequireSignIn}
              data-testid={hideAddButton ? undefined : 'recap-signin-media-btn'}
              className="inline-flex min-h-[42px] items-center rounded-control border border-brand/40 bg-brand/10 px-4 text-sm font-semibold text-brand hover:bg-brand/20"
            >
              Sign in to upload
            </button>
          )
        )}
      </div>

      {/* Direct upload composer (skips flyer AI analysis). Up to 10 photos/videos at once, no captions. */}
      {composerOpen && isPast && uid && (
        <form
          onSubmit={handleUpload}
          data-testid="recap-upload-form"
          className="chrome space-y-3 rounded-2xl p-3 sm:p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="recap-file-input" className="text-xs font-semibold uppercase tracking-wider text-brand">
              Up to {RECAP_BATCH_MAX} photos or videos · 50 MB each
            </label>
            {drafts.length > 0 && (
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground" data-testid="recap-selected-count">
                {drafts.length}/{RECAP_BATCH_MAX}
              </span>
            )}
          </div>
          <input
            id="recap-file-input"
            ref={inputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/gif,video/*,.mp4,.mov,.m4v,.webm"
            onChange={handleFileChange}
            disabled={uploading || drafts.length >= RECAP_BATCH_MAX}
            data-testid="recap-file-input"
            className="block w-full text-base text-muted-foreground file:mr-3 file:min-h-[40px] file:rounded-control file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-foreground hover:file:bg-white/15 disabled:opacity-50"
          />

          {drafts.length > 0 && (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5" data-testid="recap-selected-grid" aria-label="Selected photos and videos">
              {drafts.map((d, idx) => (
                <li
                  key={d.id}
                  data-testid="recap-selected-item"
                  className={'relative aspect-square overflow-hidden rounded-xl border bg-black/50 ' + (d.status === 'failed' ? 'border-red-400/70' : 'border-white/10')}
                >
                  {d.mediaType === 'video' ? (
                    <>
                      <video src={d.previewUrl} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                      <span aria-hidden="true" className="absolute bottom-1 left-1 rounded-full bg-black/70 px-1.5 text-[10px] font-bold text-white">▶</span>
                    </>
                  ) : (
                    <img src={d.previewUrl} alt={'Selected ' + (idx + 1)} className="h-full w-full object-cover" />
                  )}
                  {d.status === 'uploading' && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/55" aria-label="Uploading">
                      <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-brand" />
                    </span>
                  )}
                  {d.status === 'failed' && (
                    <span aria-hidden="true" className="absolute bottom-1 left-1 rounded-full bg-red-600/90 px-1.5 text-[10px] font-bold text-white">!</span>
                  )}
                  {!uploading && (
                    <button
                      type="button"
                      onClick={() => removeDraft(d.id)}
                      aria-label={'Remove ' + (d.file.name || 'selected file')}
                      title="Remove"
                      data-testid="recap-selected-remove"
                      className="absolute right-0 top-0 inline-flex h-11 w-11 items-start justify-end p-1"
                    >
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/20 bg-black/70 text-sm leading-none text-white backdrop-blur-sm">×</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {notices.length > 0 && (
            <div className="space-y-0.5 text-xs text-red-300" role="alert" data-testid="recap-upload-error">
              {notices.map((n, i) => (
                <p key={i} className="break-words">{n}</p>
              ))}
            </div>
          )}

          {uploading && progress && (
            <div className="space-y-1" data-testid="recap-upload-progress" aria-live="polite">
              <p className="text-xs text-muted-foreground">Uploading {Math.min(progress.done + 1, progress.total)} of {progress.total}</p>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div className="h-full bg-brand transition-all" style={{ width: (progress.done / progress.total) * 100 + '%' }} />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => { clearDrafts(); setComposer(false) }}
              disabled={uploading}
              className="min-h-[44px] rounded-control px-3.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!drafts.length || uploading}
              data-testid="recap-upload-submit"
              className="gold inline-flex min-h-[44px] items-center rounded-full px-5 text-sm font-bold disabled:opacity-50"
            >
              {uploading ? 'Publishing…' : drafts.length > 1 ? 'Publish ' + drafts.length : 'Publish'}
            </button>
          </div>
        </form>
      )}

      {/* Gallery: featured (newest) moment on top, then a tight 2-column grid. Tap opens the lightbox. */}
      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-white/[0.02] px-5 py-8 text-center">
          <p className="text-sm font-medium text-foreground/85">No recap photos or videos yet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isPast
              ? 'Were you there? Drop the first photo or clip from the night.'
              : 'Recap uploads open once the event has passed.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2" data-testid="recap-media-grid">
          {(() => {
            const featured = items[0]
            const thumb = mediaThumb(featured)
            return (
              <div
                data-testid="recap-media-featured"
                className="group relative overflow-hidden rounded-[18px] border border-white/10 bg-black/50"
              >
                <ReportDot item={featured} onReport={handleRequestReport} />
                <button
                  type="button"
                  onClick={() => setLightboxIdx(0)}
                  aria-label="Open featured recap moment"
                  className="relative block aspect-[16/9] w-full overflow-hidden text-left focus:outline-none focus:ring-2 focus:ring-brand"
                >
                  <MediaThumb item={featured} thumb={thumb} />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/5 to-black/25" />
                  {featured.media_type === 'video' && (
                    <>
                      <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
                        {featured.duration ? formatDuration(featured.duration) : 'Video'}
                      </span>
                      <span className="absolute left-1/2 top-1/2 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-[1.5px] border-white/50 bg-black/60 backdrop-blur-sm">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true" style={{ marginLeft: 2 }}><polygon points="6 4 20 12 6 20 6 4" /></svg>
                      </span>
                    </>
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-3">
                    {featured.caption && (
                      <p className="mb-1 line-clamp-2 text-sm font-medium text-white">{featured.caption}</p>
                    )}
                    <Uploader item={featured} />
                  </div>
                </button>
              </div>
            )
          })()}

          {items.length > 1 && (
            <div className="grid grid-cols-2 gap-2">
              {items.slice(1).map((item, i) => {
                const idx = i + 1
                const thumb = mediaThumb(item)
                const tall = i % 4 === 0 || i % 4 === 3
                return (
                  <div
                    key={item.id}
                    data-testid="recap-media-tile"
                    className="group relative overflow-hidden rounded-[14px] border border-white/10 bg-white/[0.03]"
                  >
                    <ReportDot item={item} onReport={handleRequestReport} />
                    <button
                      type="button"
                      onClick={() => setLightboxIdx(idx)}
                      className={'block w-full overflow-hidden bg-black/50 text-left focus:outline-none focus:ring-2 focus:ring-brand ' + (tall ? 'aspect-[4/5]' : 'aspect-square')}
                    >
                      <MediaThumb item={item} thumb={thumb} />
                      {item.media_type === 'video' && (
                        <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
                          ▶ {item.duration ? formatDuration(item.duration) : 'Video'}
                        </span>
                      )}
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-2 pt-7">
                        {item.caption && (
                          <p className="mb-0.5 line-clamp-2 text-xs font-medium text-white">{item.caption}</p>
                        )}
                        <Uploader item={item} />
                      </div>
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {lightboxIdx !== null && (
        <RecapLightbox
          items={items}
          initialIndex={lightboxIdx}
          canDeleteItem={canDeleteItem}
          onDelete={handleDelete}
          onReport={handleRequestReport}
          onClose={() => setLightboxIdx(null)}
        />
      )}

      {reportItem && (
        <RecapMediaReportSheet
          item={reportItem}
          onClose={() => setReportItem(null)}
        />
      )}
    </section>
  )
}
