import { useEffect, useState } from 'react'
import { REVIEW_MAX_CHARS, VIBE_TAGS, normalizeVibeTags, validateReviewInput } from '../lib/recap'
import { deleteEventReview, setEventReviewHighlight, upsertEventReview } from '../lib/recapApi'
import RecapHighlightCard from './RecapHighlightCard'
import { showToast } from '../lib/toast'

function StarRow({ value, size = 'sm' }) {
  const cls = size === 'lg' ? 'text-xl' : 'text-sm'
  return (
    <span className={`inline-flex items-center gap-0.5 ${cls}`} aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map(n => (
        <span key={n} className={n <= Math.round(value) ? 'text-brand' : 'text-white/20'} aria-hidden="true">
          ★
        </span>
      ))}
    </span>
  )
}

function formatReviewDate(iso) {
  if (!iso) return ''
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso))
  } catch {
    return ''
  }
}

export default function RecapReviewsSection({
  eventId,
  isPast,
  reviewData,
  user,
  isAdmin,
  isEventOwner = false,
  schemaReady,
  highlight = null,
  highlightReady = true,
  onHighlightChanged,
  onChanged,
  onRequireSignIn,
}) {
  const uid = user?.id || null
  const { avg_rating: avgRating, review_count: reviewCount, vibe_counts: vibeCounts, can_review: canReview, my_review: myReview, reviews } = reviewData

  const [editing, setEditing] = useState(false)
  const [editingHighlight, setEditingHighlight] = useState(false)
  const [pinningId, setPinningId] = useState(null)
  const [rating, setRating] = useState(myReview?.rating || 0)
  const [body, setBody] = useState(myReview?.body || '')
  const [vibeTags, setVibeTags] = useState(normalizeVibeTags(myReview?.vibe_tags || []))
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    setRating(myReview?.rating || 0)
    setBody(myReview?.body || '')
    setVibeTags(normalizeVibeTags(myReview?.vibe_tags || []))
  }, [myReview?.id, myReview?.rating, myReview?.body, myReview?.updated_at])

  const topVibes = Object.entries(vibeCounts || {})
    .filter(([, n]) => Number(n) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]) || VIBE_TAGS.indexOf(a[0]) - VIBE_TAGS.indexOf(b[0]))

  function toggleTag(tag) {
    setVibeTags(prev => (prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (saving) return
    const check = validateReviewInput({ rating, body, vibeTags })
    if (!check.ok) {
      setError(check.error)
      return
    }
    setSaving(true)
    setError('')
    try {
      await upsertEventReview({
        eventId,
        rating: check.value.rating,
        body: check.value.body,
        vibeTags: check.value.vibeTags,
      })
      setEditing(false)
      showToast({ text: myReview ? 'Review updated' : 'Review posted!' })
      onChanged?.()
    } catch (err) {
      setError(String(err?.message || 'Could not save your review.').replace(/^[a-z_]+:s*/i, ''))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(reviewId) {
    if (deletingId) return
    if (!window.confirm('Delete this review?')) return
    setDeletingId(reviewId)
    try {
      await deleteEventReview(reviewId)
      setEditing(false)
      showToast({ text: 'Review deleted' })
      onChanged?.()
    } catch (err) {
      showToast({ text: String(err?.message || 'Could not delete review').replace(/^[a-z_]+:s*/i, '') })
    } finally {
      setDeletingId(null)
    }
  }

  async function handlePinReview(rev) {
    if (pinningId) return
    setPinningId(rev.id)
    try {
      const next = await setEventReviewHighlight({
        eventId,
        mode: 'user_review',
        reviewId: rev.id,
      })
      showToast({ text: 'Pinned as High Energy Highlight' })
      onHighlightChanged?.(next)
    } catch (err) {
      showToast({ text: String(err?.message || 'Could not highlight review').replace(/^[a-z_]+:\s*/i, '') })
    } finally {
      setPinningId(null)
    }
  }

  const visibleReviews = highlight?.mode === 'user_review' && highlight?.review_id
    ? reviews.filter(r => r.id !== highlight.review_id)
    : reviews

  const showComposer = schemaReady && isPast && canReview && (!myReview || editing)

  return (
    <section aria-label="Verified attendee reviews" className="space-y-4" data-testid="recap-reviews-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold uppercase tracking-wide text-foreground">
            Attendee Reviews
          </h2>
          <p className="text-xs text-muted-foreground">
            Every review is from a verified ticket or reservation holder.
          </p>
        </div>
        {isAdmin && highlightReady && !highlight && !editingHighlight && (
          <button
            type="button"
            onClick={() => setEditingHighlight(true)}
            data-testid="recap-add-highlight-btn"
            className="inline-flex min-h-[38px] items-center gap-1 rounded-control border border-brand/40 bg-brand/10 px-3.5 text-xs font-semibold text-brand hover:bg-brand/20"
          >
            ★ Add High Energy review
          </button>
        )}
      </div>

      {/* High Energy Highlighted / Approved Review spotlight (1 per event) */}
      {(highlight || editingHighlight) && (
        <RecapHighlightCard
          eventId={eventId}
          highlight={highlight}
          isAdmin={isAdmin}
          editing={editingHighlight}
          onStartEdit={() => setEditingHighlight(true)}
          onCancelEdit={() => setEditingHighlight(false)}
          onChanged={(next) => onHighlightChanged?.(next)}
        />
      )}

      {/* Aggregate score summary card */}
      {reviewCount > 0 && avgRating != null && (
        <div
          data-testid="recap-rating-summary"
          className="flex flex-col gap-4 rounded-2xl border border-brand/25 bg-white/[0.04] p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-4">
            <div className="text-center">
              <p className="font-display text-4xl font-bold leading-none text-brand tabular-nums">
                {Number(avgRating).toFixed(1)}
              </p>
              <p className="mt-1 text-[11px] uppercase tracking-wider text-muted-foreground">out of 5</p>
            </div>
            <div>
              <StarRow value={Number(avgRating)} size="lg" />
              <p className="mt-1 text-xs text-muted-foreground">
                {reviewCount} {reviewCount === 1 ? 'verified review' : 'verified reviews'}
              </p>
            </div>
          </div>

          {topVibes.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {topVibes.map(([tag, count]) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2.5 py-1 text-xs font-medium text-brand"
                >
                  {tag} <span className="text-brand/70">· {count}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Verified attendee composer OR warm gate notice */}
      {schemaReady && isPast && (
        showComposer ? (
          <form
            onSubmit={handleSubmit}
            data-testid="recap-review-form"
            className="space-y-4 rounded-2xl border border-brand/30 bg-white/[0.04] p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">
                {myReview ? 'Edit your review' : 'How was the night?'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-brand/15 px-2.5 py-0.5 text-[11px] font-semibold text-brand">
                ✓ Verified Attendee
              </span>
            </div>

            {/* Star selector */}
            <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Star rating">
              {[1, 2, 3, 4, 5].map(n => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`}
                  data-testid={`review-star-${n}`}
                  onClick={() => { setRating(n); setError('') }}
                  className={`flex h-11 w-11 items-center justify-center rounded-xl text-2xl transition active:scale-95 ${
                    n <= rating ? 'bg-brand/20 text-brand ring-1 ring-brand/40' : 'bg-white/[0.05] text-white/30 hover:text-white/60'
                  }`}
                >
                  ★
                </button>
              ))}
            </div>

            {/* Vibe tags */}
            <div>
              <p className="mb-2 text-xs text-muted-foreground">Vibe tags (optional)</p>
              <div className="flex flex-wrap gap-2">
                {VIBE_TAGS.map(tag => {
                  const active = vibeTags.includes(tag)
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={active}
                      data-testid={`vibe-tag-${tag.toLowerCase()}`}
                      onClick={() => toggleTag(tag)}
                      className={`min-h-[36px] rounded-full px-3.5 text-xs font-semibold transition ${
                        active
                          ? 'bg-brand text-brand-fg'
                          : 'border border-border bg-white/[0.04] text-foreground/80 hover:border-brand/40'
                      }`}
                    >
                      {tag}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Review body */}
            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                <label htmlFor="recap-review-body">Your review (optional)</label>
                <span className="tabular-nums">{body.length}/{REVIEW_MAX_CHARS}</span>
              </div>
              <textarea
                id="recap-review-body"
                rows={3}
                value={body}
                onChange={(e) => setBody(e.target.value.slice(0, REVIEW_MAX_CHARS))}
                placeholder="Tell people about the music, crowd, venue, or energy…"
                disabled={saving}
                data-testid="recap-review-body"
                className="w-full rounded-control border border-border bg-black/30 px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus:border-brand focus:outline-none"
              />
            </div>

            {error && <p className="text-xs text-red-300" role="alert">{error}</p>}

            <div className="flex items-center justify-end gap-2">
              {myReview && (
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  disabled={saving}
                  className="min-h-[40px] rounded-control px-3.5 text-sm text-muted-foreground hover:text-foreground"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={saving || rating < 1}
                data-testid="recap-review-submit"
                className="inline-flex min-h-[40px] items-center rounded-control bg-brand px-5 text-sm font-semibold text-brand-fg disabled:opacity-50"
              >
                {saving ? 'Saving…' : myReview ? 'Update review' : 'Post review'}
              </button>
            </div>
          </form>
        ) : canReview && myReview ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/25 bg-brand/5 px-4 py-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-semibold text-brand">✓ You reviewed this event</span>
              <StarRow value={myReview.rating} />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setEditing(true)}
                data-testid="recap-edit-my-review"
                className="min-h-[36px] rounded-control border border-border bg-white/[0.05] px-3 text-xs font-semibold text-foreground hover:border-brand/40"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => handleDelete(myReview.id)}
                disabled={deletingId === myReview.id}
                className="min-h-[36px] rounded-control border border-red-400/30 bg-red-500/10 px-3 text-xs font-semibold text-red-200 hover:bg-red-500/20 disabled:opacity-50"
              >
                Delete
              </button>
            </div>
          </div>
        ) : (
          <div
            data-testid="recap-review-gate"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-white/[0.03] px-4 py-3.5"
          >
            <p className="text-xs text-muted-foreground">
              Verified attendees with a ticket or reservation can leave a review.
            </p>
            {!uid && (
              <button
                type="button"
                onClick={onRequireSignIn}
                className="min-h-[36px] shrink-0 rounded-control border border-brand/40 bg-brand/10 px-3.5 text-xs font-semibold text-brand hover:bg-brand/20"
              >
                Sign in
              </button>
            )}
          </div>
        )
      )}

      {/* Review list */}
      {reviews.length === 0 && !highlight ? (
        <div className="rounded-2xl border border-dashed border-border bg-white/[0.02] px-5 py-7 text-center">
          <p className="text-sm font-medium text-foreground/85">No reviews yet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isPast
              ? 'Verified ticket and reservation holders can rate the night and tag the vibe.'
              : 'Verified attendee reviews open after the event wraps.'}
          </p>
        </div>
      ) : visibleReviews.length > 0 ? (
        <ul className="space-y-3" data-testid="recap-reviews-list">
          {visibleReviews.map(rev => {
            const canDelete = !!uid && (rev.user_id === uid || isEventOwner || isAdmin)
            return (
              <li
                key={rev.id}
                data-testid="recap-review-card"
                className="space-y-2.5 rounded-2xl border border-border bg-white/[0.03] p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {rev.reviewer_avatar ? (
                      <img src={rev.reviewer_avatar} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-white/15" />
                    ) : (
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-bold uppercase text-brand">
                        {String(rev.reviewer_name || 'V').slice(0, 1)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {rev.reviewer_name || 'Verified Attendee'}
                        </span>
                        <span
                          data-testid="verified-attendee-badge"
                          className="inline-flex items-center rounded-full bg-brand/15 px-2 py-0.5 text-[10px] font-semibold text-brand"
                        >
                          ✓ Verified Attendee
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-2">
                        <StarRow value={rev.rating} />
                        {rev.created_at && (
                          <span className="text-[11px] text-muted-foreground">{formatReviewDate(rev.created_at)}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {isAdmin && highlightReady && (
                      <button
                        type="button"
                        onClick={() => handlePinReview(rev)}
                        disabled={pinningId === rev.id}
                        data-testid="recap-pin-review"
                        className="rounded-control border border-brand/30 bg-brand/10 px-2.5 py-1 text-xs font-semibold text-brand hover:bg-brand/20 disabled:opacity-50"
                      >
                        {pinningId === rev.id ? '…' : '★ Highlight'}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDelete(rev.id)}
                        disabled={deletingId === rev.id}
                        className="rounded-control px-2.5 py-1 text-xs text-muted-foreground hover:bg-red-500/15 hover:text-red-200 disabled:opacity-50"
                      >
                        {deletingId === rev.id ? '…' : 'Delete'}
                      </button>
                    )}
                  </div>
                </div>

                {Array.isArray(rev.vibe_tags) && rev.vibe_tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {rev.vibe_tags.map(tag => (
                      <span
                        key={tag}
                        className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-foreground/85"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                {rev.body && (
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{rev.body}</p>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
