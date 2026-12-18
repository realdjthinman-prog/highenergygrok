import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useOwnedIds } from '../lib/ownedEvents'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { formatDay } from '../lib/eventTime'
import { isPastEvent } from '../lib/recap'
import { getEventReviewHighlight, listEventRecapMedia, listEventReviews } from '../lib/recapApi'
import { CalendarIcon, ClapperboardIcon, MapPinIcon } from '../components/Icons'
import RecapMediaSection from '../components/RecapMediaSection'
import RecapReviewsSection from '../components/RecapReviewsSection'
import ReportButton from '../components/ReportButton'
import SignInSheet from '../components/SignInSheet'

const EMPTY_REVIEWS = {
  avg_rating: null,
  review_count: 0,
  vibe_counts: {},
  is_past: false,
  can_review: false,
  my_review: null,
  reviews: [],
  schemaReady: true,
}

export default function EventRecap() {
  const { id } = useParams()
  const { user, isAdmin } = useAuth()
  const owned = useOwnedIds()
  const [ev, setEv] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [media, setMedia] = useState([])
  const [reviewData, setReviewData] = useState(EMPTY_REVIEWS)
  const [schemaReady, setSchemaReady] = useState(true)
  const [highlight, setHighlight] = useState(null)
  const [highlightReady, setHighlightReady] = useState(true)
  const [signInOpen, setSignInOpen] = useState(false)

  const loadRecapData = useCallback(async () => {
    if (!id) return
    try {
      const [medRes, revRes, hlRes] = await Promise.all([
        listEventRecapMedia(id),
        listEventReviews(id),
        getEventReviewHighlight(id),
      ])
      setMedia(medRes.items)
      setReviewData(revRes)
      setSchemaReady(medRes.schemaReady && revRes.schemaReady)
      setHighlight(hlRes.highlight)
      setHighlightReady(hlRes.highlightReady)
    } catch {
      // Keep current state on transient network errors
    }
  }, [id])

  useEffect(() => {
    let live = true
    setLoading(true)
    setNotFound(false)
    supabase
      .from('events')
      .select('id,title,flyer_url,event_date,end_date,start_time,end_time,venue,venue_address,status')
      .eq('id', id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!live) return
        if (error || !data) {
          setNotFound(true)
          setEv(null)
        } else {
          setEv(data)
        }
        setLoading(false)
      }, () => {
        if (live) { setNotFound(true); setLoading(false) }
      })
    loadRecapData()
    return () => { live = false }
  }, [id, user?.id, loadRecapData])

  const title = ev ? eventTitle(ev) : ''
  const isPast = ev ? isPastEvent(ev) : false
  const isEventOwner = !!ev?.id && owned.has(ev.id)
  const dateLabel = ev?.event_date ? formatDay(ev.event_date) : ''

  if (loading) {
    return (
      <section className="mx-auto max-w-3xl space-y-6 px-4 py-8" data-testid="recap-loading">
        <div className="h-28 animate-pulse rounded-2xl bg-white/[0.04]" />
        <div className="h-44 animate-pulse rounded-2xl bg-white/[0.04]" />
      </section>
    )
  }

  if (notFound || !ev) {
    return (
      <section className="mx-auto max-w-md px-4 py-12 text-center" data-testid="recap-not-found">
        <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
          <ClapperboardIcon width="28" height="28" />
        </span>
        <h1 className="font-display text-xl font-bold uppercase tracking-wide">Event not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">We couldn’t find the recap for this event.</p>
        <Link
          to="/"
          className="mt-6 inline-flex min-h-[44px] items-center rounded-control bg-brand px-5 font-semibold text-brand-fg"
        >
          Back to events
        </Link>
      </section>
    )
  }

  return (
    <main className="mx-auto max-w-3xl space-y-8 px-4 py-6 pb-16" data-testid="event-recap-page">
      {/* Event Header Card */}
      <header className="flex flex-col gap-4 rounded-2xl border border-border bg-white/[0.03] p-4 sm:flex-row sm:items-center sm:p-5">
        {ev.flyer_url ? (
          <Link to={`/e/${encodeURIComponent(ev.id)}`} className="shrink-0 self-start sm:self-center">
            <img
              src={flyerSrc(ev.flyer_url, { w: 320 })}
              alt={title}
              className="h-28 w-24 rounded-xl object-cover shadow-lg ring-1 ring-white/10 sm:h-32 sm:w-28"
            />
          </Link>
        ) : (
          <span className="flex h-24 w-24 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <ClapperboardIcon width="32" height="32" />
          </span>
        )}

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-brand/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-brand">
              <ClapperboardIcon width="12" height="12" /> Event Recap
            </span>
            {reviewData.review_count > 0 && reviewData.avg_rating != null && (
              <span
                data-testid="recap-header-rating"
                className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-brand"
              >
                ★ {Number(reviewData.avg_rating).toFixed(1)}
                <span className="text-muted-foreground">({reviewData.review_count})</span>
              </span>
            )}
          </div>

          <h1 className="font-display text-2xl font-bold leading-tight tracking-tight text-foreground sm:text-3xl" data-testid="recap-title">
            {title}
          </h1>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {dateLabel && (
              <span className="inline-flex items-center gap-1.5">
                <CalendarIcon width="14" height="14" className="text-brand" /> {dateLabel}
              </span>
            )}
            {ev.venue && (
              <span className="inline-flex items-center gap-1.5">
                <MapPinIcon width="14" height="14" className="text-brand" /> {ev.venue}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Link
              to={`/e/${encodeURIComponent(ev.id)}`}
              data-testid="recap-back-to-event"
              className="inline-flex min-h-[38px] items-center rounded-control border border-border bg-white/[0.04] px-3.5 text-xs font-semibold text-foreground hover:border-brand/50"
            >
              ← Back to event
            </Link>
            {user?.id && <ReportButton ev={ev} userId={user.id} />}
          </div>
        </div>
      </header>

      {!schemaReady && (
        <div
          role="status"
          data-testid="recap-schema-notice"
          className="rounded-2xl border border-brand/30 bg-brand/10 px-4 py-3 text-xs text-brand"
        >
          Recap uploads and verified attendee reviews are activating soon. Check back shortly!
        </div>
      )}

      {/* 1. Recap Media Gallery & Direct Uploader */}
      <RecapMediaSection
        eventId={ev.id}
        isPast={isPast}
        items={media}
        user={user}
        isAdmin={isAdmin}
        isEventOwner={isEventOwner}
        schemaReady={schemaReady}
        onUploaded={(row) => setMedia(prev => [row, ...prev])}
        onDeleted={(mediaId) => setMedia(prev => prev.filter(m => m.id !== mediaId))}
        onRequireSignIn={() => setSignInOpen(true)}
      />

      <hr className="border-border/60" />

      {/* 2. Verified-Attendee Reviews */}
      <RecapReviewsSection
        eventId={ev.id}
        isPast={isPast}
        reviewData={reviewData}
        user={user}
        isAdmin={isAdmin}
        isEventOwner={isEventOwner}
        schemaReady={schemaReady}
        highlight={highlight}
        highlightReady={highlightReady}
        onHighlightChanged={(next) => setHighlight(next)}
        onChanged={loadRecapData}
        onRequireSignIn={() => setSignInOpen(true)}
      />

      {/* Future recap comments slot sits cleanly below reviews */}

      {signInOpen && !user && <SignInSheet onClose={() => setSignInOpen(false)} />}
    </main>
  )
}
