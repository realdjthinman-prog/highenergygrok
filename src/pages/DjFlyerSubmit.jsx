import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import {
  MAX_BATCH_FILES,
  DJ_FLYER_ACCEPT,
  canAccessDjFlyers,
  validateDjFlyerFiles,
  itemMissingFields,
  defaultItemAction,
  canConfirmItem,
  summarizeBatch,
  djFlyerErrorText,
} from '../lib/djFlyers'
import {
  uploadDjFlyerFiles,
  startDjBatch,
  getDjBatch,
  confirmDjBatchItems,
} from '../lib/djFlyersApi'
import { flyerSrc } from '../lib/flyer'
import { showToast } from '../lib/toast'
import { CheckIcon, CloseIcon, ImageIcon, RefreshIcon } from '../components/Icons'

const INPUT_CLS = 'min-h-[44px] w-full rounded-control bg-raised px-3 text-sm text-foreground outline-none ring-1 ring-white/10 focus:ring-brand/60'

export default function DjFlyerSubmit() {
  const auth = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const batchIdParam = searchParams.get('batch') || ''

  const [bookedConfirmed, setBookedConfirmed] = useState(true)
  const [selected, setSelected] = useState([]) // [{ file, previewUrl, id }]
  const [fileErrors, setFileErrors] = useState([])
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState({ done: 0, total: 0 })

  const [activeBatch, setActiveBatch] = useState(null)
  const [items, setItems] = useState([])
  const [edits, setEdits] = useState({}) // { [itemId]: { title, event_date, venue, ... } }
  const [choices, setChoices] = useState({}) // { [itemId]: 'create_event' | 'link_lineup' | 'skip' }
  const [recentBatches, setRecentBatches] = useState([])
  const [loadingBatch, setLoadingBatch] = useState(false)
  const [busyItems, setBusyItems] = useState({})
  const [bulkBusy, setBulkBusy] = useState(false)
  const [error, setError] = useState('')
  const fileInputRef = useRef(null)

  const allowed = canAccessDjFlyers(auth)
  const djPerson = auth.access?.dj_person || null

  // Clean up object URLs on unmount
  useEffect(() => () => {
    selected.forEach(s => { try { URL.revokeObjectURL(s.previewUrl) } catch { /* ignore */ } })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const hydrateItems = useCallback((loadedItems) => {
    setItems(loadedItems)
    setEdits(prev => {
      const next = { ...prev }
      for (const it of loadedItems) {
        if (!next[it.id]) {
          next[it.id] = {
            title: it.title || '',
            event_date: it.event_date || '',
            start_time: it.start_time || '',
            venue: it.venue || '',
            venue_address: it.venue_address || '',
            performers: it.performers || '',
            promoter: it.promoter || '',
            ticket_price_raw: it.ticket_price_raw || '',
          }
        }
      }
      return next
    })
    setChoices(prev => {
      const next = { ...prev }
      for (const it of loadedItems) {
        if (!next[it.id]) next[it.id] = defaultItemAction(it)
      }
      return next
    })
  }, [])

  const loadRecent = useCallback(async () => {
    if (!allowed) return
    try {
      const res = await getDjBatch()
      setRecentBatches(res.batches || [])
    } catch { /* migration may not be live in preview yet */ }
  }, [allowed])

  const loadBatch = useCallback(async (id, { silent = false } = {}) => {
    if (!id || !allowed) return
    if (!silent) { setLoadingBatch(true); setError('') }
    try {
      const res = await getDjBatch(id)
      setActiveBatch(res.batch || null)
      hydrateItems(res.items || [])
    } catch (e) {
      if (!silent) setError(djFlyerErrorText(e))
    } finally {
      if (!silent) setLoadingBatch(false)
    }
  }, [allowed, hydrateItems])

  useEffect(() => {
    if (!auth.ready || !auth.accessReady || !allowed) return
    loadRecent()
    if (batchIdParam) loadBatch(batchIdParam)
  }, [auth.ready, auth.accessReady, allowed, batchIdParam, loadBatch, loadRecent])

  // Poll while a batch is queued or analyzing in the background
  useEffect(() => {
    if (!activeBatch || !['queued', 'analyzing'].includes(activeBatch.status)) return undefined
    const timer = setInterval(() => {
      loadBatch(activeBatch.id, { silent: true })
    }, 3000)
    return () => clearInterval(timer)
  }, [activeBatch, loadBatch])

  function onPickFiles(fileList) {
    const { valid, errors } = validateDjFlyerFiles(fileList, selected.length)
    setFileErrors(errors)
    if (!valid.length) return
    const added = valid.map(file => ({
      id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }))
    setSelected(prev => [...prev, ...added])
  }

  function removeSelected(id) {
    setSelected(prev => {
      const target = prev.find(s => s.id === id)
      if (target) { try { URL.revokeObjectURL(target.previewUrl) } catch { /* ignore */ } }
      return prev.filter(s => s.id !== id)
    })
  }

  async function handleStartBatch() {
    if (!selected.length) return
    if (!bookedConfirmed) {
      setError('Confirm that you are booked on these events first.')
      return
    }
    setUploading(true)
    setError('')
    setUploadProgress({ done: 0, total: selected.length })
    try {
      const uploaded = await uploadDjFlyerFiles(
        selected.map(s => s.file),
        auth.user.id,
        (done, total) => setUploadProgress({ done, total })
      )
      const res = await startDjBatch({ files: uploaded, bookedConfirmed })
      selected.forEach(s => { try { URL.revokeObjectURL(s.previewUrl) } catch { /* ignore */ } })
      setSelected([])
      setFileErrors([])
      setEdits({})
      setChoices({})
      setActiveBatch(res.batch)
      hydrateItems(res.items || [])
      setSearchParams({ batch: res.batch.id })
      loadRecent()
      showToast(`Analyzing ${uploaded.length} flyer${uploaded.length === 1 ? '' : 's'} in the background`)
    } catch (e) {
      setError(djFlyerErrorText(e))
    } finally {
      setUploading(false)
    }
  }

  const mergedItems = useMemo(() => items.map(it => {
    const ed = edits[it.id]
    return ed ? { ...it, ...ed } : it
  }), [items, edits])

  const summary = useMemo(() => summarizeBatch(mergedItems), [mergedItems])

  const confirmableItems = useMemo(() => mergedItems.filter(it => {
    const act = choices[it.id] || defaultItemAction(it)
    return canConfirmItem(it, act)
  }), [mergedItems, choices])

  async function confirmOne(item, forcedAction) {
    const action = forcedAction || choices[item.id] || defaultItemAction(item)
    if (action !== 'skip' && !canConfirmItem(item, action)) {
      setError('Add title, date, and venue before submitting this flyer.')
      return
    }
    setBusyItems(prev => ({ ...prev, [item.id]: true }))
    setError('')
    try {
      const res = await confirmDjBatchItems([{
        item_id: item.id,
        action,
        fields: action === 'link_lineup'
          ? { event_id: item.duplicate_event_id }
          : (edits[item.id] || {}),
      }])
      const first = res.results?.[0]
      if (!first?.ok) throw new Error(first?.error || 'Could not confirm flyer')
      showToast(
        action === 'skip' ? 'Skipped flyer'
          : action === 'link_lineup' ? 'Added you to the event lineup'
            : 'Submitted for moderation review'
      )
      await loadBatch(activeBatch.id, { silent: true })
      loadRecent()
    } catch (e) {
      setError(djFlyerErrorText(e))
    } finally {
      setBusyItems(prev => ({ ...prev, [item.id]: false }))
    }
  }

  async function handleConfirmAllReady() {
    if (!confirmableItems.length || !activeBatch) return
    setBulkBusy(true)
    setError('')
    try {
      const payload = confirmableItems.map(it => {
        const action = choices[it.id] || defaultItemAction(it)
        return {
          item_id: it.id,
          action,
          fields: action === 'link_lineup'
            ? { event_id: it.duplicate_event_id }
            : (edits[it.id] || {}),
        }
      })
      const res = await confirmDjBatchItems(payload)
      const okCount = (res.results || []).filter(r => r.ok).length
      const failCount = (res.results || []).length - okCount
      showToast(`Confirmed ${okCount} flyer${okCount === 1 ? '' : 's'}${failCount ? ` (${failCount} failed)` : ''}`)
      await loadBatch(activeBatch.id, { silent: true })
      loadRecent()
    } catch (e) {
      setError(djFlyerErrorText(e))
    } finally {
      setBulkBusy(false)
    }
  }

  if (!auth.ready || (auth.user && !auth.accessReady)) {
    return <p className="page-content mx-auto p-6 text-sm text-gray-400" role="status">Checking access…</p>
  }

  if (!allowed) {
    return (
      <div className="page-content mx-auto max-w-lg space-y-4" data-testid="dj-flyers-gate">
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <div className="card space-y-3 p-5">
          <h1 className="font-display text-2xl font-bold tracking-tight">Verified DJs only</h1>
          <p className="text-sm text-gray-300">
            Claim and verify your DJ page to share flyers for events you’re booked on or bulk-upload your past flyers.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Link to="/profile/dj" className="inline-flex min-h-[44px] items-center justify-center rounded-control bg-brand px-4 text-sm font-bold text-brand-fg">
              Claim your DJ page
            </Link>
            <Link to="/create" className="inline-flex min-h-[44px] items-center justify-center rounded-control bg-raised px-4 text-sm font-semibold">
              Request Promoter / Venue access
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const isRunning = activeBatch && ['queued', 'analyzing'].includes(activeBatch.status)

  return (
    <div className="page-content mx-auto max-w-2xl space-y-5" data-testid="dj-flyers-page">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 font-display text-2xl font-bold tracking-tight">Share flyers you’re booked on</h1>
        <p className="mt-1 text-sm text-gray-400">
          Upload one flyer or up to {MAX_BATCH_FILES} past or upcoming flyers at once. We’ll read each flyer in the background and notify you when it’s ready to review.
        </p>
      </div>

      {error && (
        <div className="rounded-control border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300" role="alert">
          {error}
        </div>
      )}

      {/* Upload picker card */}
      <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="dj-upload-heading">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="dj-upload-heading" className="text-base font-semibold">Pick flyers</h2>
            <p className="text-xs text-gray-400">
              {djPerson
                ? <>Linking to <Link to={`/dj/${djPerson.handle}`} className="text-brand underline-offset-2 hover:underline">{djPerson.name}</Link>. Promoters &amp; venues keep control of tickets, prices, and edits.</>
                : 'Your DJ profile will be linked to the lineup. Promoters & venues keep control of tickets, prices, and edits.'}
            </p>
          </div>
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-control bg-raised px-3.5 py-2.5 text-sm">
          <input
            type="checkbox"
            checked={bookedConfirmed}
            onChange={e => setBookedConfirmed(e.target.checked)}
            className="h-5 w-5 accent-brand"
            data-testid="dj-booked-checkbox"
          />
          <span>
            <strong className="font-semibold text-foreground">I’m booked on this</strong>
            <span className="block text-xs text-gray-400">Submissions go to moderation first; duplicates add you to the existing event’s lineup.</span>
          </span>
        </label>

        <div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={DJ_FLYER_ACCEPT}
            onChange={e => { onPickFiles(e.target.files); e.target.value = '' }}
            className="hidden"
            data-testid="dj-flyer-file-input"
          />
          <button
            type="button"
            disabled={uploading || selected.length >= MAX_BATCH_FILES}
            onClick={() => fileInputRef.current?.click()}
            className="flex min-h-[104px] w-full flex-col items-center justify-center gap-1.5 rounded-control border border-dashed border-white/20 bg-raised/60 px-4 py-5 text-center transition hover:border-brand/60 disabled:opacity-50"
          >
            <ImageIcon width="24" height="24" className="text-brand" />
            <span className="text-sm font-semibold">
              {selected.length ? `Add more flyers (${selected.length}/${MAX_BATCH_FILES})` : 'Tap to choose 1–20 flyers'}
            </span>
            <span className="text-xs text-gray-400">JPG, PNG, WebP or HEIC · up to 15 MB each · past &amp; upcoming</span>
          </button>
        </div>

        {fileErrors.length > 0 && (
          <ul className="space-y-1 text-xs text-amber-300" role="alert">
            {fileErrors.map((msg, i) => <li key={i}>• {msg}</li>)}
          </ul>
        )}

        {selected.length > 0 && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {selected.map(s => (
                <div key={s.id} className="relative overflow-hidden rounded-md bg-black/40 aspect-[3/4]">
                  <img src={s.previewUrl} alt={s.file.name} className="h-full w-full object-cover" />
                  <button
                    type="button"
                    aria-label={`Remove ${s.file.name}`}
                    onClick={() => removeSelected(s.id)}
                    className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-white"
                  >
                    <CloseIcon width="14" height="14" />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              disabled={uploading || !bookedConfirmed}
              onClick={handleStartBatch}
              data-testid="dj-start-batch"
              className="flex min-h-[48px] w-full items-center justify-center rounded-control bg-brand px-4 text-sm font-bold text-brand-fg disabled:opacity-50"
            >
              {uploading
                ? `Uploading ${uploadProgress.done} of ${uploadProgress.total}…`
                : `Upload & analyze ${selected.length} flyer${selected.length === 1 ? '' : 's'}`}
            </button>
          </div>
        )}
      </section>

      {/* Active batch progress & review */}
      {loadingBatch && !activeBatch && (
        <p className="text-sm text-gray-400" role="status">Loading batch…</p>
      )}

      {activeBatch && (
        <section className="space-y-4" aria-labelledby="dj-review-heading" data-testid="dj-batch-review">
          <div className="card space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 id="dj-review-heading" className="text-base font-semibold">
                  {isRunning
                    ? `Analyzing ${activeBatch.analyzed_count + activeBatch.failed_count} of ${activeBatch.total_count}…`
                    : activeBatch.status === 'completed'
                      ? 'Batch completed'
                      : 'Review & confirm flyers'}
                </h2>
                <p className="text-xs text-gray-400">
                  {isRunning
                    ? 'You can leave this page — we’ll send you an in-app notification (and push alert if enabled) when analysis finishes.'
                    : 'Nothing publishes until you confirm each flyer. Events need title, date, and venue to list publicly.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => loadBatch(activeBatch.id)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-raised px-3 text-xs font-medium"
              >
                <RefreshIcon width="14" height="14" /> Refresh
              </button>
            </div>

            {isRunning && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-raised">
                <div
                  className="h-full bg-brand transition-all duration-300"
                  style={{ width: `${Math.max(8, Math.round(((activeBatch.analyzed_count + activeBatch.failed_count) / Math.max(1, activeBatch.total_count)) * 100))}%` }}
                />
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 text-xs">
              <span className="rounded-full bg-raised px-2.5 py-1">{summary.total} total</span>
              {summary.ready > 0 && <span className="rounded-full bg-brand/15 px-2.5 py-1 text-brand">{summary.ready} ready</span>}
              {summary.duplicates > 0 && <span className="rounded-full bg-blue-500/15 px-2.5 py-1 text-blue-300">{summary.duplicates} already on site</span>}
              {summary.pastCount > 0 && <span className="rounded-full bg-purple-500/15 px-2.5 py-1 text-purple-300">{summary.pastCount} past</span>}
              {summary.missingFields > 0 && <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-amber-300">{summary.missingFields} missing details</span>}
              {summary.confirmed > 0 && <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-emerald-300">{summary.confirmed} confirmed</span>}
              {summary.failed > 0 && <span className="rounded-full bg-red-500/15 px-2.5 py-1 text-red-300">{summary.failed} failed</span>}
            </div>

            {confirmableItems.length > 1 && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleConfirmAllReady}
                data-testid="dj-confirm-all"
                className="flex min-h-[44px] w-full items-center justify-center rounded-control bg-brand px-4 text-sm font-bold text-brand-fg disabled:opacity-50"
              >
                {bulkBusy ? 'Confirming…' : `Confirm all ready (${confirmableItems.length})`}
              </button>
            )}
          </div>

          <ul className="space-y-3">
            {mergedItems.map(item => {
              const action = choices[item.id] || defaultItemAction(item)
              const missing = itemMissingFields(item)
              const busy = Boolean(busyItems[item.id])
              const dup = item.duplicate_match

              return (
                <li key={item.id} className="card space-y-3 p-4" data-testid="dj-review-card">
                  <div className="flex gap-3">
                    <img
                      src={flyerSrc(item.flyer_url, { w: 280 })}
                      alt={item.title || item.file_name || 'Flyer'}
                      className="h-28 w-20 shrink-0 rounded-md bg-black/40 object-cover"
                      loading="lazy"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold">{item.title || item.file_name || 'Untitled flyer'}</span>
                        {item.is_past && (
                          <span className="rounded-full bg-purple-500/15 px-2 py-0.5 text-[11px] font-medium text-purple-300">
                            Past event · goes to Past events
                          </span>
                        )}
                        {item.status === 'pending' || item.status === 'analyzing' ? (
                          <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] text-gray-300">Analyzing…</span>
                        ) : item.status === 'confirmed' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                            <CheckIcon width="12" height="12" />
                            {item.action_taken === 'link_lineup' ? 'Added to lineup' : 'Submitted for review'}
                          </span>
                        ) : item.status === 'skipped' ? (
                          <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] text-gray-400">Skipped</span>
                        ) : item.status === 'failed' ? (
                          <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] text-red-300">Failed</span>
                        ) : null}
                      </div>

                      {item.status === 'failed' && (
                        <p className="text-xs text-red-300">{item.error_message || 'Could not read this flyer.'}</p>
                      )}

                      {item.status === 'ready' && item.dj_name_found === false && (
                        <p className="rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-300">
                          Your DJ name wasn’t spotted on this flyer — it will be flagged for admin review. You can still confirm if your logo or photo is on it.
                        </p>
                      )}

                      {item.status === 'ready' && action === 'create_event' && missing.length > 0 && (
                        <p className="rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-300">
                          Add {missing.join(', ')} to confirm and list publicly.
                        </p>
                      )}

                      {item.status === 'confirmed' && item.result_event_id && (
                        <Link to={`/e/${item.result_event_id}`} className="inline-flex text-xs font-semibold text-brand underline-offset-2 hover:underline">
                          View event →
                        </Link>
                      )}
                    </div>
                  </div>

                  {/* Duplicate match banner */}
                  {item.status === 'ready' && item.duplicate_event_id && (
                    <div className="space-y-2 rounded-control border border-blue-400/30 bg-blue-500/10 p-3">
                      <p className="text-xs font-semibold text-blue-200">
                        Already on High Energy: {dup?.title || 'Existing event'}
                        {dup?.event_date ? ` · ${dup.event_date}` : ''}
                        {dup?.venue ? ` · ${dup.venue}` : ''}
                      </p>
                      <div className="flex flex-wrap gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => setChoices(prev => ({ ...prev, [item.id]: 'link_lineup' }))}
                          className={`min-h-[34px] rounded-full px-3 font-semibold ${action === 'link_lineup' ? 'bg-brand text-brand-fg' : 'bg-raised text-foreground'}`}
                        >
                          Add me to this lineup
                        </button>
                        <button
                          type="button"
                          onClick={() => setChoices(prev => ({ ...prev, [item.id]: 'create_event' }))}
                          className={`min-h-[34px] rounded-full px-3 font-semibold ${action === 'create_event' ? 'bg-brand text-brand-fg' : 'bg-raised text-foreground'}`}
                        >
                          Submit as separate event
                        </button>
                        <Link to={`/e/${item.duplicate_event_id}`} className="inline-flex min-h-[34px] items-center px-2 text-blue-200 underline">
                          Open existing
                        </Link>
                      </div>
                    </div>
                  )}

                  {/* Editable fields for new event submission */}
                  {item.status === 'ready' && action === 'create_event' && (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-xs text-gray-400">Title *</span>
                        <input
                          value={edits[item.id]?.title ?? ''}
                          onChange={e => setEdits(prev => ({ ...prev, [item.id]: { ...prev[item.id], title: e.target.value } }))}
                          placeholder="Event title"
                          className={INPUT_CLS}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs text-gray-400">Date *</span>
                        <input
                          type="date"
                          value={edits[item.id]?.event_date ?? ''}
                          onChange={e => setEdits(prev => ({ ...prev, [item.id]: { ...prev[item.id], event_date: e.target.value } }))}
                          className={INPUT_CLS}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs text-gray-400">Start time</span>
                        <input
                          value={edits[item.id]?.start_time ?? ''}
                          onChange={e => setEdits(prev => ({ ...prev, [item.id]: { ...prev[item.id], start_time: e.target.value } }))}
                          placeholder="e.g. 10:00 PM"
                          className={INPUT_CLS}
                        />
                      </label>
                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-xs text-gray-400">Venue *</span>
                        <input
                          value={edits[item.id]?.venue ?? ''}
                          onChange={e => setEdits(prev => ({ ...prev, [item.id]: { ...prev[item.id], venue: e.target.value } }))}
                          placeholder="Venue name or address"
                          className={INPUT_CLS}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs text-gray-400">Lineup / Performers</span>
                        <input
                          value={edits[item.id]?.performers ?? ''}
                          onChange={e => setEdits(prev => ({ ...prev, [item.id]: { ...prev[item.id], performers: e.target.value } }))}
                          placeholder="DJs & artists"
                          className={INPUT_CLS}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs text-gray-400">Promoter</span>
                        <input
                          value={edits[item.id]?.promoter ?? ''}
                          onChange={e => setEdits(prev => ({ ...prev, [item.id]: { ...prev[item.id], promoter: e.target.value } }))}
                          placeholder="Promoter name"
                          className={INPUT_CLS}
                        />
                      </label>
                      {edits[item.id]?.ticket_price_raw ? (
                        <p className="text-xs text-gray-400 sm:col-span-2">
                          Printed on flyer: <span className="text-foreground">{edits[item.id].ticket_price_raw}</span> (promoters control official ticket prices).
                        </p>
                      ) : (
                        <p className="text-xs text-gray-500 sm:col-span-2">
                          No price detected on flyer — left blank (never labeled Free).
                        </p>
                      )}
                    </div>
                  )}

                  {item.status === 'ready' && (
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busy || !canConfirmItem(item, action)}
                        onClick={() => confirmOne(item, action)}
                        className="flex min-h-[44px] flex-1 items-center justify-center rounded-control bg-brand px-4 text-sm font-bold text-brand-fg disabled:opacity-40"
                      >
                        {busy
                          ? 'Saving…'
                          : action === 'link_lineup'
                            ? 'Add me to lineup'
                            : 'Confirm & submit'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => confirmOne(item, 'skip')}
                        className="min-h-[44px] rounded-control bg-raised px-4 text-sm font-medium text-gray-300"
                      >
                        Skip
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {/* Recent batches */}
      {recentBatches.length > 0 && (
        <section className="card space-y-2 p-4" aria-labelledby="dj-recent-heading">
          <h2 id="dj-recent-heading" className="text-sm font-semibold text-gray-300">Recent flyer batches</h2>
          <ul className="divide-y divide-white/10">
            {recentBatches.map(b => (
              <li key={b.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {b.total_count} flyer{b.total_count === 1 ? '' : 's'} · <span className="capitalize text-gray-400">{b.status}</span>
                  </p>
                  <p className="text-xs text-gray-400">
                    {b.confirmed_count} confirmed · {new Date(b.created_at).toLocaleDateString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setSearchParams({ batch: b.id }); loadBatch(b.id) }}
                  className="min-h-[36px] shrink-0 rounded-full bg-raised px-3 text-xs font-semibold text-brand"
                >
                  Open
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
