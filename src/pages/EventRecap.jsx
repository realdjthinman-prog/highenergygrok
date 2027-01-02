import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useOwnedIds } from '../lib/ownedEvents'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { formatDay } from '../lib/eventTime'
import { isPastEvent } from '../lib/recap'
import { getEventReviewHighlight, listEventRecapMedia, listEventReviews } from '../lib/recapApi'
import { loadExtraRecapMedia } from '../lib/recapCounts'
import { shareLink } from '../lib/share'
import { showToast } from '../lib/toast'
import { ClapperboardIcon, ImageIcon, ShareIcon, StarIcon } from '../components/Icons'
import RecapMediaSection from '../components/RecapMediaSection'
import RecapReviewsSection from '../components/RecapReviewsSection'
import RecapCommentsSection from '../components/RecapCommentsSection'
import { recapSocialOn } from '../lib/recapSocial'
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
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab') === 'reviews' ? 'reviews' : 'media'
  const [ev, setEv] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [media, setMedia] = useState([])
  const [reviewData, setReviewData] = useState(EMPTY_REVIEWS)
  const [schemaReady, setSchemaReady] = useState(true)
  const [highlight, setHighlight] = useState(null)
  const [highlightReady, setHighlightReady] = useState(true)
  const [signInOpen, setSignInOpen] = useState(false)
  const [mediaComposerOpen, setMediaComposerOpen] = useState(false)
  const [reviewSheetOpen, setReviewSheetOpen] = useState(false)

  const setTab = (next) => {
    const params = new URLSearchParams(searchParams)
    if (next === 'reviews') params.set('tab', 'reviews'); else params.delete('tab')
    setSearchParams(params, { replace: true })
  }

  const loadRecapData = useCallback(async () => {
    if (!id) return
    try {
      const [medRes, revRes, hlRes] = await Promise.all([
        listEventRecapMedia(id),
        listEventReviews(id),
        getEventReviewHighlight(id),
      ])
      // Plus approved live media and recaps on a duplicate listing of the same event (lib/recapCounts.js),
      // so the Media count matches the recap badge on the card.
      const extra = await loadExtraRecapMedia(id, medRes.items)
      setMedia(extra.length ? [...medRes.items, ...extra] : medRes.items)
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

  async function shareRecap() {
    if (!ev) return
    const url = window.location.origin + '/events/' + encodeURIComponent(ev.id) + '/recap'
    const r = await shareLink({ title: title + ' · Recap', text: 'Recap: ' + title, url })
    if (r === 'copied') showToast({ text: 'Recap link copied' })
    else if (r === 'failed') showToast({ text: 'Couldn’t share this recap' })
  }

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

  const uid = user?.id || null
  const canAddMedia = isPast && schemaReady
  const canReview = schemaReady && isPast && reviewData.can_review

  return (
    <main className="mx-auto max-w-3xl px-3.5 pb-28 pt-1 sm:px-4" data-testid="event-recap-page">
      {/* Compact event header: back · flyer · title + date/venue · share */}
      <header className="flex items-center gap-2.5 py-1.5">
        <Link
          to={'/e/' + encodeURIComponent(ev.id)}
          data-testid="recap-back-to-event"
          aria-label="Back to event"
          className="chrome inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </Link>
        {ev.flyer_url ? (
          <Link to={'/e/' + encodeURIComponent(ev.id)} className="shrink-0" aria-label={title}>
            <img
              src={flyerSrc(ev.flyer_url, { w: 160 })}
              alt=""
              className="h-[46px] w-[38px] rounded-lg object-cover ring-1 ring-white/15"
            />
          </Link>
        ) : null}
        <div className="min-w-0 flex-1">
          <h1 className="min-w-0 truncate font-display text-[15px] font-extrabold leading-tight tracking-tight text-white" data-testid="recap-title">
            {title}
          </h1>
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-[11px] text-muted-foreground">
            {dateLabel && <span className="shrink-0">{dateLabel}</span>}
            {dateLabel && ev.venue && <span aria-hidden="true">·</span>}
            {ev.venue && <span className="truncate">{ev.venue}</span>}
          </p>
          {reviewData.review_count > 0 && reviewData.avg_rating != null && (
            <span className="sr-only" data-testid="recap-header-rating">
              {Number(reviewData.avg_rating).toFixed(1)} ({reviewData.review_count})
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={shareRecap}
          data-testid="recap-share-header"
          aria-label="Share recap"
          className="chrome inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full"
        >
          <ShareIcon width="17" height="17" />
        </button>
      </header>

      {/* Media | Reviews segmented switch */}
      <div className="chrome-track mt-1.5 grid grid-cols-2 gap-1 rounded-full p-[3px]" role="tablist" aria-label="Recap sections" data-testid="recap-tabs">
        {[
          { key: 'media', label: 'Media', count: media.length, Icon: ImageIcon },
          { key: 'reviews', label: 'Reviews', count: reviewData.review_count, Icon: StarIcon },
        ].map(({ key, label, count, Icon }) => {
          const active = tab === key
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={'recap-tab-' + key}
              onClick={() => setTab(key)}
              className={(active ? 'chrome-on ' : '') + 'inline-flex h-9 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold ' + (active ? '' : 'text-white/65')}
            >
              <Icon width="15" height="15" />
              <span>{label}</span>
              <span className={'rounded-full px-1.5 py-px text-[11px] font-bold tabular-nums ' + (active ? 'bg-brand/20 text-brand' : 'bg-white/[0.08] text-white/75')}>
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {!schemaReady && (
        <div
          role="status"
          data-testid="recap-schema-notice"
          className="mt-3 rounded-2xl border border-brand/30 bg-brand/10 px-4 py-3 text-xs text-brand"
        >
          Recap uploads and verified attendee reviews are activating soon. Check back shortly!
        </div>
      )}

      <div className="mt-3" role="tabpanel">
        {tab === 'media' ? (
          <RecapMediaSection
            eventId={ev.id}
            isPast={isPast}
            items={media}
            user={user}
            isAdmin={isAdmin}
            isEventOwner={isEventOwner}
            schemaReady={schemaReady}
            composerOpen={mediaComposerOpen}
            onComposerOpenChange={setMediaComposerOpen}
            hideAddButton
            onUploaded={(row) => setMedia(prev => [row, ...prev])}
            onDeleted={(mediaId) => setMedia(prev => prev.filter(m => m.id !== mediaId))}
            onRefresh={loadRecapData}
            onRequireSignIn={() => setSignInOpen(true)}
          />
        ) : (
          <RecapReviewsSection
            eventId={ev.id}
            eventTitle={title}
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
            sheetOpen={reviewSheetOpen}
            onSheetOpenChange={setReviewSheetOpen}
          />
        )}
      </div>

      {/* Hidden feature: recap comments (flag off by default, see lib/recapSocial.js) */}
      {recapSocialOn() && (
        <RecapCommentsSection
          eventId={ev.id}
          isPast={isPast}
          user={user}
          isAdmin={isAdmin}
          isEventOwner={isEventOwner}
          onRequireSignIn={() => setSignInOpen(true)}
        />
      )}

      {/* Floating bottom action bar */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-[#080808] via-[#080808]/90 to-transparent pt-10" data-testid="recap-bottom-bar">
        <div className="pointer-events-auto mx-auto flex max-w-3xl items-center gap-2.5 px-3.5 pb-[calc(env(safe-area-inset-bottom)+14px)]">
          {tab === 'media' ? (
            <>
              {canAddMedia && (
                uid ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMediaComposerOpen(o => !o)
                      if (!mediaComposerOpen) window.scrollTo({ top: 0, behavior: 'smooth' })
                    }}
                    data-testid="recap-add-media-btn"
                    className="gold inline-flex h-[46px] flex-1 items-center justify-center gap-2 rounded-full text-sm font-bold"
                  >
                    {mediaComposerOpen ? (
                      <span>Cancel</span>
                    ) : (
                      <>
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>
                        <span>Add media</span>
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSignInOpen(true)}
                    data-testid="recap-signin-media-btn"
                    className="gold inline-flex h-[46px] flex-1 items-center justify-center gap-2 rounded-full text-sm font-bold"
                  >
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>
                    <span>Sign in to add</span>
                  </button>
                )
              )}
              <button
                type="button"
                onClick={shareRecap}
                data-testid="recap-share-bottom"
                className={'chrome inline-flex h-[46px] items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold ' + (canAddMedia ? '' : 'flex-1')}
              >
                <ShareIcon width="16" height="16" />
                <span>Share</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={shareRecap}
                data-testid="recap-share-bottom"
                aria-label="Share recap"
                className={'chrome inline-flex h-[46px] items-center justify-center gap-2 rounded-full text-sm font-semibold ' + (canReview ? 'w-[46px]' : 'flex-1')}
              >
                <ShareIcon width="16" height="16" />
                {!canReview && <span>Share</span>}
              </button>
              {canReview && (
                <button
                  type="button"
                  onClick={() => setReviewSheetOpen(true)}
                  data-testid="recap-review-cta"
                  className="gold inline-flex h-[46px] flex-1 items-center justify-center gap-2 rounded-full text-sm font-bold"
                >
                  <StarIcon width="15" height="15" />
                  <span>{reviewData.my_review ? 'Edit review' : 'Review'}</span>
                </button>
              )}
              {!canReview && !uid && schemaReady && isPast && (
                <button
                  type="button"
                  onClick={() => setSignInOpen(true)}
                  className="chrome chrome-gold inline-flex h-[46px] flex-1 items-center justify-center rounded-full text-sm font-semibold text-brand"
                >
                  Sign in
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {signInOpen && !user && <SignInSheet onClose={() => setSignInOpen(false)} />}
    </main>
  )
}
