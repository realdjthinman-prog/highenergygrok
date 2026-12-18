import { useEffect, useState } from 'react'
import { HIGHLIGHT_MAX_CHARS, VIBE_TAGS, normalizeVibeTags, validateManualHighlightInput } from '../lib/recap'
import { clearEventReviewHighlight, setEventReviewHighlight } from '../lib/recapApi'
import { showToast } from '../lib/toast'

function StarRow({ value }) {
  if (!value) return null
  return (
    <span className="inline-flex items-center gap-0.5 text-sm" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map(n => (
        <span key={n} className={n <= Math.round(value) ? 'text-brand' : 'text-white/20'} aria-hidden="true">★</span>
      ))}
    </span>
  )
}

export default function RecapHighlightCard({
  eventId,
  highlight,
  isAdmin,
  editing,
  onStartEdit,
  onCancelEdit,
  onChanged,
}) {
  const [rating, setRating] = useState(highlight?.mode === 'manual' ? (highlight.rating || 0) : 5)
  const [body, setBody] = useState(highlight?.mode === 'manual' ? (highlight.body || '') : '')
  const [vibeTags, setVibeTags] = useState(
    highlight?.mode === 'manual' ? normalizeVibeTags(highlight.vibe_tags || []) : [],
  )
  const [authorLabel, setAuthorLabel] = useState(
    highlight?.mode === 'manual' ? (highlight.author_label || 'High Energy') : 'High Energy',
  )
  const [saving, setSaving] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!editing) return
    if (highlight?.mode === 'manual') {
      setRating(highlight.rating || 0)
      setBody(highlight.body || '')
      setVibeTags(normalizeVibeTags(highlight.vibe_tags || []))
      setAuthorLabel(highlight.author_label || 'High Energy')
    } else {
      setRating(5)
      setBody('')
      setVibeTags([])
      setAuthorLabel('High Energy')
    }
    setError('')
  }, [editing, highlight])

  function toggleTag(tag) {
    setVibeTags(prev => (prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]))
  }

  async function handleSave(e) {
    e.preventDefault()
    if (saving) return
    const check = validateManualHighlightInput({ rating, body, vibeTags, authorLabel })
    if (!check.ok) {
      setError(check.error)
      return
    }
    setSaving(true)
    setError('')
    try {
      const next = await setEventReviewHighlight({
        eventId,
        mode: 'manual',
        rating: check.value.rating,
        body: check.value.body,
        vibeTags: check.value.vibeTags,
        authorLabel: check.value.authorLabel,
      })
      showToast({ text: 'High Energy highlight saved' })
      onCancelEdit?.()
      onChanged?.(next)
    } catch (err) {
      setError(String(err?.message || 'Could not save highlight').replace(/^[a-z_]+:\s*/i, ''))
    } finally {
      setSaving(false)
    }
  }

  async function handleClear() {
    if (clearing) return
    if (!window.confirm('Remove the High Energy Highlight for this event?')) return
    setClearing(true)
    try {
      await clearEventReviewHighlight(eventId)
      showToast({ text: 'Highlight cleared' })
      onCancelEdit?.()
      onChanged?.(null)
    } catch (err) {
      showToast({ text: String(err?.message || 'Could not clear highlight').replace(/^[a-z_]+:\s*/i, '') })
    } finally {
      setClearing(false)
    }
  }

  if (editing && isAdmin) {
    return (
      <form
        onSubmit={handleSave}
        data-testid="recap-highlight-form"
        className="space-y-4 rounded-2xl border border-brand/50 bg-brand/[0.07] p-4 shadow-lg"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand">
            ★ High Energy Highlight (Editorial)
          </span>
          <button
            type="button"
            onClick={onCancelEdit}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="hl-author" className="mb-1 block text-xs text-muted-foreground">
              Label
            </label>
            <input
              id="hl-author"
              type="text"
              value={authorLabel}
              onChange={(e) => setAuthorLabel(e.target.value.slice(0, 60))}
              placeholder="High Energy"
              maxLength={60}
              className="w-full rounded-control border border-border bg-black/30 px-3 py-2 text-sm text-foreground focus:border-brand focus:outline-none"
            />
          </div>
          <div>
            <p className="mb-1 text-xs text-muted-foreground">Rating (optional)</p>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map(n => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(r => (r === n ? 0 : n))}
                  aria-label={`${n} stars`}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg text-lg transition ${
                    n <= rating ? 'bg-brand/20 text-brand ring-1 ring-brand/40' : 'bg-white/[0.05] text-white/30'
                  }`}
                >
                  ★
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-xs text-muted-foreground">Vibe tags (optional)</p>
          <div className="flex flex-wrap gap-1.5">
            {VIBE_TAGS.map(tag => {
              const active = vibeTags.includes(tag)
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  className={`min-h-[32px] rounded-full px-3 text-xs font-semibold transition ${
                    active ? 'bg-brand text-brand-fg' : 'border border-border bg-white/[0.04] text-foreground/80'
                  }`}
                >
                  {tag}
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
            <label htmlFor="hl-body">Highlighted review</label>
            <span className="tabular-nums">{body.length}/{HIGHLIGHT_MAX_CHARS}</span>
          </div>
          <textarea
            id="hl-body"
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value.slice(0, HIGHLIGHT_MAX_CHARS))}
            placeholder="Share the High Energy editorial take on this event…"
            data-testid="recap-highlight-body-input"
            className="w-full rounded-control border border-border bg-black/30 px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus:border-brand focus:outline-none"
          />
        </div>

        {error && <p className="text-xs text-red-300" role="alert">{error}</p>}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancelEdit}
            disabled={saving}
            className="min-h-[38px] rounded-control px-3 text-xs text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            data-testid="recap-highlight-save"
            className="inline-flex min-h-[38px] items-center rounded-control bg-brand px-4 text-xs font-semibold text-brand-fg disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save highlight'}
          </button>
        </div>
      </form>
    )
  }

  if (!highlight) return null

  const isUserPin = highlight.mode === 'user_review'

  return (
    <article
      data-testid="recap-highlight-card"
      className="space-y-3 rounded-2xl border border-brand/50 bg-gradient-to-br from-brand/15 via-brand/[0.06] to-white/[0.03] p-4 shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-brand px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-brand-fg">
          ★ High Energy Highlight
        </span>

        {isAdmin && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onStartEdit}
              data-testid="recap-highlight-edit"
              className="rounded-control border border-brand/40 bg-black/30 px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand/20"
            >
              {isUserPin ? 'Write editorial' : 'Edit'}
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={clearing}
              data-testid="recap-highlight-clear"
              className="rounded-control border border-white/15 bg-black/30 px-2.5 py-1 text-[11px] font-semibold text-white/80 hover:border-red-400/40 hover:text-red-200 disabled:opacity-50"
            >
              {clearing ? '…' : 'Clear'}
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        {isUserPin && highlight.reviewer_avatar ? (
          <img src={highlight.reviewer_avatar} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-brand/40" />
        ) : (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand/20 text-xs font-bold uppercase text-brand ring-1 ring-brand/40">
            {isUserPin ? String(highlight.reviewer_name || 'V').slice(0, 1) : 'HE'}
          </span>
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-foreground">
              {isUserPin ? (highlight.reviewer_name || 'Verified Attendee') : (highlight.author_label || 'High Energy')}
            </span>
            {isUserPin ? (
              <span className="inline-flex items-center rounded-full bg-brand/20 px-2 py-0.5 text-[10px] font-semibold text-brand">
                ✓ Verified Attendee
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-foreground/85">
                High Energy Approved
              </span>
            )}
          </div>
          {highlight.rating && (
            <div className="mt-0.5">
              <StarRow value={highlight.rating} />
            </div>
          )}
        </div>
      </div>

      {Array.isArray(highlight.vibe_tags) && highlight.vibe_tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {highlight.vibe_tags.map(tag => (
            <span
              key={tag}
              className="rounded-full border border-brand/30 bg-black/25 px-2.5 py-0.5 text-[11px] font-medium text-brand"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      {highlight.body && (
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
          {highlight.body}
        </p>
      )}
    </article>
  )
}
