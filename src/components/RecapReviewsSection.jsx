import { useEffect, useState } from 'react'
import { REVIEW_MAX_CHARS, VIBE_TAGS, normalizeVibeTags, validateReviewInput } from '../lib/recap'
import { deleteEventReview, setEventReviewHighlight, upsertEventReview } from '../lib/recapApi'
import RecapHighlightCard from './RecapHighlightCard'
import FloatSheet from './FloatSheet'
import { StarIcon } from './Icons'
import { showToast } from '../lib/toast'

function StarRow({ value, size = 'sm' }) {
  const px = size === 'lg' ? 13 : 11
  return (
    <span className="inline-flex items-center gap-px" aria-label={value + ' out of 5 stars'}>
      {[1, 2, 3, 4, 5].map(n => (
        <StarIcon key={n} width={px} height={px} className={n <= Math.round(value) ? 'text-brand' : 'text-white/20'} aria-hidden="true" />
      ))}
    </span>
  )
}

function formatReviewDate(iso) {
  if (!iso) return ''
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(iso))
  } catch {
    return ''
  }
}

function initials(name, fallback = 'V') {
  const s = String(name || '').trim()
  if (!s) return fallback
  const parts = s.replace(/^@/, '').split(/[\s._-]+/).filter(Boolean)
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : s.replace(/^@/, '').slice(0, 2)).toUpperCase()
}

export default function RecapReviewsSection({
  eventId,
  eventTitle = '',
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
  // Controlled Quick Post sheet (opened from the page's bottom "Review" bar).
  sheetOpen: sheetOpenProp,
  onSheetOpenChange,
}) {
  const uid = user?.id || null
  const { avg_rating: avgRating, review_count: reviewCount, vibe_counts: vibeCounts, can_review: canReview, my_review: myReview, reviews } = reviewData

  const [editingState, setEditing] = useState(false)
  const sheetOpen = sheetOpenProp ?? editingState
  const setSheetOpen = (v) => {
    setEditing(v)
    onSheetOpenChange?.(v)
  }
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
    .slice(0, 3)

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
      setSheetOpen(false)
      showToast({ text: myReview ? 'Review updated' : 'Review posted!' })
      onChanged?.()
    } catch (err) {
      setError(String(err?.message || 'Could not save your review.').replace(/^[a-z_]+:\s*/i, ''))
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
      setSheetOpen(false)
      showToast({ text: 'Review deleted' })
      onChanged?.()
    } catch (err) {
      showToast({ text: String(err?.message || 'Could not delete review').replace(/^[a-z_]+:\s*/i, '') })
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

  // Same gate as before: verified attendee, past event, schema ready, and either no review yet or editing.
  const canCompose = schemaReady && isPast && canReview
  const showSheet = canCompose && sheetOpen

  return (
    <section aria-label="Verified attendee reviews" className="space-y-2.5" data-testid="recap-reviews-section">
      {isAdmin && highlightReady && !highlight && !editingHighlight && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setEditingHighlight(true)}
            data-testid="recap-add-highlight-btn"
            className="chrome chrome-gold inline-flex min-h-[36px] items-center gap-1 rounded-full px-3.5 text-xs font-semibold text-brand"
          >
            ★ Add High Energy review
          </button>
        </div>
      )}

      {/* Compact vibe summary strip: average, stars, count, top 3 vibes */}
      {reviewCount > 0 && avgRating != null && (
        <div
          data-testid="recap-rating-summary"
          className="flex items-center justify-between gap-2.5 rounded-2xl border border-white/[0.09] bg-[#121215] px-3.5 py-2.5"
        >
          <div className="flex shrink-0 items-center gap-2.5">
            <p className="font-display text-[28px] font-extrabold leading-none tracking-tight text-white tabular-nums">
              {Number(avgRating).toFixed(1)}
            </p>
            <div>
              <StarRow value={Number(avgRating)} size="lg" />
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {reviewCount} {reviewCount === 1 ? 'review' : 'reviews'}
              </p>
            </div>
          </div>
          {topVibes.length > 0 && (
            <div className="flex flex-wrap justify-end gap-1.5">
              {topVibes.map(([tag, count]) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-full border border-white/[0.09] bg-white/[0.06] px-2 py-1 text-[10.5px] font-semibold text-white/90"
                >
                  {tag} <b className="font-bold text-brand">{count}</b>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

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

      {/* Your review: edit / delete */}
      {canCompose && myReview && !sheetOpen && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/25 bg-brand/5 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-sm">
            <span className="font-semibold text-brand">✓ Your review</span>
            <StarRow value={myReview.rating} />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              data-testid="recap-edit-my-review"
              className="chrome min-h-[36px] rounded-full px-3.5 text-xs font-semibold"
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => handleDelete(myReview.id)}
              disabled={deletingId === myReview.id}
              className="min-h-[36px] rounded-full border border-red-400/30 bg-red-500/10 px-3 text-xs font-semibold text-red-200 hover:bg-red-500/20 disabled:opacity-50"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Gate notice for people who can't review */}
      {schemaReady && isPast && !canReview && (
        <div
          data-testid="recap-review-gate"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-3"
        >
          <p className="text-xs text-muted-foreground">
            Verified attendees with a ticket or reservation can leave a review.
          </p>
          {!uid && (
            <button
              type="button"
              onClick={onRequireSignIn}
              className="chrome chrome-gold min-h-[36px] shrink-0 rounded-full px-3.5 text-xs font-semibold text-brand"
            >
              Sign in
            </button>
          )}
        </div>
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
        <ul className="space-y-2.5" data-testid="recap-reviews-list">
          {visibleReviews.map(rev => {
            const canDelete = !!uid && (rev.user_id === uid || isEventOwner || isAdmin)
            return (
              <li
                key={rev.id}
                data-testid="recap-review-card"
                className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#121215] px-3.5 py-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {rev.reviewer_avatar ? (
                      <img src={rev.reviewer_avatar} alt="" className="h-[30px] w-[30px] shrink-0 rounded-full object-cover ring-1 ring-white/15" />
                    ) : (
                      <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#232329] text-[11px] font-bold uppercase text-white/85">
                        {initials(rev.reviewer_name)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-semibold text-foreground">
                          {rev.reviewer_name || 'Verified Attendee'}
                        </span>
                        <span
                          data-testid="verified-attendee-badge"
                          title="Verified attendee"
                          aria-label="Verified attendee"
                          className="inline-flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full bg-brand/20 text-[9px] font-bold text-brand"
                        >
                          ✓
                        </span>
                        {rev.created_at && (
                          <span className="shrink-0 text-[11px] text-muted-foreground">· {formatReviewDate(rev.created_at)}</span>
                        )}
                      </div>
                      <div className="mt-0.5">
                        <StarRow value={rev.rating} />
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
                        aria-label="Pin as High Energy Highlight"
                        title="Pin as High Energy Highlight"
                        className="chrome chrome-gold inline-flex h-8 min-w-[32px] items-center justify-center rounded-full px-2 text-xs font-semibold text-brand disabled:opacity-50"
                      >
                        {pinningId === rev.id ? '…' : '★'}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDelete(rev.id)}
                        disabled={deletingId === rev.id}
                        aria-label="Delete review"
                        className="rounded-full px-2.5 py-1 text-xs text-muted-foreground hover:bg-red-500/15 hover:text-red-200 disabled:opacity-50"
                      >
                        {deletingId === rev.id ? '…' : 'Delete'}
                      </button>
                    )}
                  </div>
                </div>

                {rev.body && (
                  <p className="whitespace-pre-wrap text-[13px] leading-[1.42] text-foreground/90">{rev.body}</p>
                )}

                {Array.isArray(rev.vibe_tags) && rev.vibe_tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {rev.vibe_tags.map(tag => (
                      <span
                        key={tag}
                        className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[10px] font-semibold text-muted-foreground"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}

      {/* Quick Post sheet: stars, vibe chips, note, Post (existing upsert_event_review) */}
      {showSheet && (
        <FloatSheet
          label={myReview ? 'Edit your review' : 'Add review'}
          testid="recap-review-sheet"
          onClose={() => { if (!saving) setSheetOpen(false) }}
        >
          <form onSubmit={handleSubmit} data-testid="recap-review-form" className="space-y-3.5 pt-1">
            <div>
              <h3 className="font-display text-[19px] font-extrabold tracking-tight text-white">
                {myReview ? 'Edit Review' : 'Add Review'}
              </h3>
              <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                {eventTitle ? eventTitle + ' · ' : ''}Verified attendee
              </p>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-white/[0.08] bg-white/[0.035] px-3.5 py-2">
              <div className="flex items-center gap-1" role="radiogroup" aria-label="Star rating">
                {[1, 2, 3, 4, 5].map(n => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={rating === n}
                    aria-label={n + (n === 1 ? ' star' : ' stars')}
                    data-testid={'review-star-' + n}
                    onClick={() => { setRating(n); setError('') }}
                    className={'flex h-11 w-11 items-center justify-center rounded-xl transition active:scale-95 ' + (n <= rating ? 'text-brand' : 'text-white/25 hover:text-white/50')}
                  >
                    <StarIcon width="28" height="28" />
                  </button>
                ))}
              </div>
              {rating > 0 && (
                <span className="rounded-full bg-brand/15 px-2.5 py-1 text-xs font-bold text-brand tabular-nums">{rating}.0</span>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Vibe</p>
              <div className="flex flex-wrap gap-2">
                {VIBE_TAGS.map(tag => {
                  const active = vibeTags.includes(tag)
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={active}
                      data-testid={'vibe-tag-' + tag.toLowerCase()}
                      onClick={() => toggleTag(tag)}
                      className={(active ? 'chrome-on ' : '') + 'chrome inline-flex min-h-[36px] items-center rounded-full px-3.5 text-[12.5px] font-semibold'}
                    >
                      {tag}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="relative rounded-2xl border border-white/[0.13] bg-[#0a0a0d] px-3.5 pb-6 pt-3">
              <label htmlFor="recap-review-body" className="sr-only">Your review (optional)</label>
              <textarea
                id="recap-review-body"
                rows={3}
                value={body}
                onChange={(e) => setBody(e.target.value.slice(0, REVIEW_MAX_CHARS))}
                placeholder="How was the night?"
                disabled={saving}
                data-testid="recap-review-body"
                className="block w-full resize-none bg-transparent text-[16px] leading-[1.42] text-white placeholder:text-muted-foreground/70 focus:outline-none"
              />
              <span className="absolute bottom-2 right-3 text-[10.5px] text-muted-foreground tabular-nums">{body.length}/{REVIEW_MAX_CHARS}</span>
            </div>

            {error && <p className="text-xs text-red-300" role="alert">{error}</p>}

            <button
              type="submit"
              disabled={saving || rating < 1}
              data-testid="recap-review-submit"
              className="gold flex min-h-[48px] w-full items-center justify-center rounded-full text-[15px] font-extrabold disabled:opacity-50"
            >
              {saving ? 'Saving…' : myReview ? 'Update' : 'Post'}
            </button>
          </form>
        </FloatSheet>
      )}
    </section>
  )
}
