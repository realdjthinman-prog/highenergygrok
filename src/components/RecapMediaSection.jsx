import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { CAPTION_MAX_CHARS, formatDuration, validateRecapFile } from '../lib/recap'
import { addRecapMedia, deleteRecapMedia } from '../lib/recapApi'
import { uploadRecapFile } from '../lib/recapUpload'
import { showToast } from '../lib/toast'
import RecapLightbox from './RecapLightbox'
import RecapMediaReportSheet from './RecapMediaReportSheet'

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
  onRequireSignIn,
}) {
  const [composerOpen, setComposerOpen] = useState(false)
  const [file, setFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [previewType, setPreviewType] = useState('image')
  const [caption, setCaption] = useState('')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [lightboxIdx, setLightboxIdx] = useState(null)
  const [reportItem, setReportItem] = useState(null)
  const inputRef = useRef(null)

  const uid = user?.id || null
  const canDeleteItem = (item) => !!uid && (item.uploaded_by === uid || isEventOwner || isAdmin)
  function handleRequestReport(item) {
    if (!uid) { onRequireSignIn?.(); return }
    setReportItem(item)
  }

  function clearDraft() {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setFile(null)
    setPreviewUrl('')
    setCaption('')
    setError('')
    if (inputRef.current) inputRef.current.value = ''
  }

  function handleFileChange(e) {
    const f = e.target.files?.[0]
    if (!f) return
    const check = validateRecapFile(f)
    if (!check.ok) {
      setError(check.error)
      return
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setFile(f)
    setPreviewType(check.mediaType)
    setPreviewUrl(URL.createObjectURL(f))
    setError('')
  }

  async function handleUpload(e) {
    e.preventDefault()
    if (!file || !uid || uploading) return
    setUploading(true)
    setError('')
    try {
      const uploaded = await uploadRecapFile(supabase, file, { eventId, userId: uid })
      const row = await addRecapMedia({
        eventId,
        url: uploaded.url,
        mediaType: uploaded.mediaType,
        thumbnailUrl: uploaded.thumbnailUrl,
        posterUrl: uploaded.posterUrl,
        caption: caption.trim() || null,
        width: uploaded.width,
        height: uploaded.height,
        duration: uploaded.duration,
      })
      clearDraft()
      setComposerOpen(false)
      showToast({ text: 'Recap media published!' })
      onUploaded?.(row)
    } catch (err) {
      const msg = String(err?.message || 'Could not upload recap media.')
      setError(msg.replace(/^[a-z_]+:s*/i, ''))
    } finally {
      setUploading(false)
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
      <div className="flex flex-wrap items-center justify-between gap-3">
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
              onClick={() => setComposerOpen(o => !o)}
              data-testid="recap-add-media-btn"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-control bg-brand px-4 text-sm font-semibold text-brand-fg transition hover:brightness-105 active:scale-[0.98]"
            >
              {composerOpen ? 'Cancel' : '+ Add photo / video'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onRequireSignIn}
              data-testid="recap-signin-media-btn"
              className="inline-flex min-h-[42px] items-center rounded-control border border-brand/40 bg-brand/10 px-4 text-sm font-semibold text-brand hover:bg-brand/20"
            >
              Sign in to upload
            </button>
          )
        )}
      </div>

      {/* Direct upload composer (skips flyer AI analysis) */}
      {composerOpen && isPast && uid && (
        <form
          onSubmit={handleUpload}
          data-testid="recap-upload-form"
          className="space-y-3 rounded-2xl border border-brand/30 bg-white/[0.04] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold uppercase tracking-wider text-brand">
              Pick a photo or short video (up to 50 MB)
            </label>
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,video/x-m4v"
              onChange={handleFileChange}
              disabled={uploading}
              data-testid="recap-file-input"
              className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-control file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-foreground hover:file:bg-white/15"
            />
          </div>

          {previewUrl && (
            <div className="overflow-hidden rounded-xl border border-border bg-black/40">
              {previewType === 'video' ? (
                <video src={previewUrl} controls muted playsInline className="mx-auto max-h-64 w-full object-contain" />
              ) : (
                <img src={previewUrl} alt="Upload preview" className="mx-auto max-h-64 w-full object-contain" />
              )}
            </div>
          )}

          <div>
            <label htmlFor="recap-caption" className="mb-1 block text-xs text-muted-foreground">
              Caption (optional)
            </label>
            <input
              id="recap-caption"
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value.slice(0, CAPTION_MAX_CHARS))}
              placeholder="Shout out the DJ, moment, or vibe…"
              disabled={uploading}
              maxLength={CAPTION_MAX_CHARS}
              data-testid="recap-caption-input"
              className="w-full rounded-control border border-border bg-black/30 px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus:border-brand focus:outline-none"
            />
          </div>

          {error && (
            <p className="text-xs text-red-300" role="alert" data-testid="recap-upload-error">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => { clearDraft(); setComposerOpen(false) }}
              disabled={uploading}
              className="min-h-[40px] rounded-control px-3.5 text-sm text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!file || uploading}
              data-testid="recap-upload-submit"
              className="inline-flex min-h-[40px] items-center rounded-control bg-brand px-5 text-sm font-semibold text-brand-fg disabled:opacity-50"
            >
              {uploading ? 'Publishing…' : 'Publish to recap'}
            </button>
          </div>
        </form>
      )}

      {/* Gallery Grid */}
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
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3" data-testid="recap-media-grid">
          {items.map((item, idx) => {
            const thumb = item.media_type === 'video' ? (item.poster_url || item.thumbnail_url) : (item.thumbnail_url || item.url)
            return (
              <div
                key={item.id}
                data-testid="recap-media-tile"
                className="group relative overflow-hidden rounded-xl border border-border bg-white/[0.03]"
              >
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); handleRequestReport(item) }}
                  aria-label="Report this recap item"
                  title="Report"
                  data-testid="recap-tile-report"
                  className="absolute left-2 top-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-xs text-white/80 backdrop-blur-sm transition hover:bg-black/80 hover:text-brand"
                >
                  ⚑
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxIdx(idx)}
                  className="block aspect-[4/5] w-full overflow-hidden bg-black/50 text-left focus:outline-none focus:ring-2 focus:ring-brand"
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={item.caption || 'Recap media'}
                      loading="lazy"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <video
                      src={item.url}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  )}
                  {item.media_type === 'video' && (
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur-sm">
                      ▶ {item.duration ? formatDuration(item.duration) : 'Video'}
                    </span>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-2.5 pt-8">
                    {item.caption && (
                      <p className="line-clamp-2 text-xs font-medium text-white">{item.caption}</p>
                    )}
                    <div className="mt-1 flex items-center gap-1.5">
                      {item.uploader_avatar ? (
                        <img src={item.uploader_avatar} alt="" className="h-4 w-4 rounded-full object-cover" />
                      ) : (
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white/15 text-[9px] font-bold uppercase text-brand">
                          {String(item.uploader_name || 'A').slice(0, 1)}
                        </span>
                      )}
                      <span className="truncate text-[11px] text-white/75">{item.uploader_name || 'Attendee'}</span>
                    </div>
                  </div>
                </button>
              </div>
            )
          })}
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
