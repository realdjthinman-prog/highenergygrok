// Screen 1: Compact Analyse + Animate view with 1-tap Publish (matches Frame 1 mockup).
import { CalendarIcon, MapPinIcon, TicketIcon, LinkIcon } from './Icons'
import { missingPublicFields } from '../lib/publicGate'
import { cardDateLine, minPriceLabel } from '../lib/eventTime'
import { cleanTiers } from '../lib/tiers'
import FlyerCanvasMotion from './FlyerCanvasMotion'

export default function QuickPublishReview({
  preview,
  isVideo = false,
  form,
  tiers = [],
  animateOn = false,
  motionPlan = null,
  motionBusy = false,
  motionError = '',
  loading = false,
  error = '',
  onToggleAnimate,
  onSwapFlyer,
  onPublish,
  onEditDetails,
}) {
  const previewEv = {
    title: form.title,
    event_date: form.event_date,
    start_time: form.start_time,
    venue: form.venue,
    venue_address: form.venue_address, // a street address counts as a venue for the public gate
    ticket_pricing_tiers: cleanTiers(tiers),
    ticket_price_raw: form.ticket_price_raw || null,
  }
  const missing = missingPublicFields(previewEv)
  const isLinkOnly = missing.length > 0
  const dateLabel = form.event_date ? (cardDateLine(previewEv) || form.event_date) : ''
  // Verbatim gathered price/tier summary when printed; plain Reserve when no price was printed (never "Free RSVP").
  const gatheredPrice = minPriceLabel(previewEv) || (form.ticket_price_raw ? String(form.ticket_price_raw).trim() : '')
  const ticketLabel = gatheredPrice || 'Reserve'

  return (
    <div className="mx-auto max-w-md space-y-3.5 pb-6" data-testid="quick-publish-review">
      {/* Flyer preview card with Analysed badge + Swap button + live Canvas motion preview */}
      <div className="relative mx-auto aspect-[4/5] w-full overflow-hidden rounded-[22px] border border-white/10 bg-black shadow-[0_18px_48px_rgb(0_0_0/0.6)]">
        {preview ? (
          isVideo ? (
            <video src={preview} muted loop playsInline autoPlay className="h-full w-full object-contain" />
          ) : (
            <img src={preview} alt={form.title || 'Uploaded flyer'} className="h-full w-full object-contain" />
          )
        ) : (
          <div className="flex h-full w-full items-center justify-center text-sm text-white/40">No flyer</div>
        )}
        {animateOn && motionPlan && !isVideo && (
          <FlyerCanvasMotion plan={motionPlan} active className="absolute inset-0 h-full w-full" />
        )}

        {/* Top-left Analysed badge */}
        <span
          data-testid="analysed-badge"
          className="pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-brand/35 bg-black/75 px-3 py-1.5 text-[12px] font-semibold text-brand backdrop-blur-md"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
            <path d="M12 2l2.1 6.2L20.5 10l-6.4 1.8L12 18l-2.1-6.2L3.5 10l6.4-1.8L12 2z" />
          </svg>
          <span>Analysed</span>
        </span>

        {/* Top-right Swap / re-upload flyer button */}
        <button
          type="button"
          onClick={onSwapFlyer}
          aria-label="Swap flyer"
          data-testid="swap-flyer-btn"
          className="chrome absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full text-white/90 transition active:scale-95"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
        </button>
      </div>

      {/* Compact gathered summary card */}
      <div className="rounded-[20px] border border-white/10 bg-white/[0.04] px-4 py-3.5" data-testid="quick-summary-card">
        <h2 className="truncate font-display text-[20px] font-bold uppercase tracking-wide text-white" data-testid="quick-summary-title">
          {form.title?.trim() ? form.title.trim() : <span className="font-sans text-[16px] font-medium normal-case text-white/45">No title detected</span>}
        </h2>

        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] text-white/80">
          <span className="inline-flex items-center gap-1.5" data-testid="quick-summary-date">
            <CalendarIcon width="15" height="15" className="shrink-0 text-brand" />
            <span className={dateLabel ? '' : 'text-white/45'}>{dateLabel || 'No date detected'}</span>
          </span>
          <span className="inline-flex items-center gap-1.5" data-testid="quick-summary-ticket">
            <TicketIcon width="15" height="15" className="shrink-0 text-white/60" />
            <span>{ticketLabel}</span>
          </span>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-3">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[14px]" data-testid="quick-summary-venue">
            <MapPinIcon width="15" height="15" className="shrink-0 text-brand" />
            <span className={`truncate ${(form.venue?.trim() || form.venue_address?.trim()) ? 'text-white/85' : 'text-white/45'}`}>
              {form.venue?.trim() || form.venue_address?.trim() || 'No venue detected'}
            </span>
          </span>
          {isLinkOnly && (
            <span
              data-testid="quick-link-only-pill"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-brand/40 bg-brand/10 px-2.5 py-1 text-[12px] font-semibold text-brand"
            >
              <LinkIcon width="12" height="12" />
              <span>Link-only</span>
            </span>
          )}
        </div>
      </div>

      {/* Optional Animate flyer toggle card (static image flyers only; video flyers already animate) */}
      {!isVideo && (
      <div className="flex items-center justify-between gap-3 rounded-[20px] border border-white/15 bg-white/[0.04] px-3.5 py-3" data-testid="animate-flyer-card">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-brand ring-1 ring-white/15">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
              <path d="M12 2l2.1 6.2L20.5 10l-6.4 1.8L12 18l-2.1-6.2L3.5 10l6.4-1.8L12 2z" />
            </svg>
          </span>
          <div className="min-w-0">
            <p className="text-[16px] font-bold text-white">Animate flyer</p>
            <p className="truncate text-[13px] text-white/55">
              {motionBusy
                ? 'Planning custom motion…'
                : animateOn && motionPlan
                  ? 'Custom motion ready'
                  : 'Custom motion for this flyer'}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={animateOn}
          aria-label="Animate flyer"
          disabled={loading}
          onClick={() => onToggleAnimate?.(!animateOn)}
          data-testid="animate-flyer-toggle"
          className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition ${animateOn ? 'border-brand/60 bg-brand/20' : 'border-white/20 bg-white/10'}`}
        >
          <span className={`inline-block h-6 w-6 rounded-full transition-transform ${animateOn ? 'translate-x-7 gold' : 'translate-x-1 bg-white/60'}`} />
        </button>
      </div>
      )}
      {!isVideo && motionError && <p className="px-1 text-xs text-amber-300/90" role="status">{motionError}</p>}

      {error && <p className="px-1 text-sm text-red-400" role="alert">{error}</p>}

      {/* Single brushed-gold 1-tap Publish CTA */}
      <div className="pt-1">
        <button
          type="button"
          disabled={loading}
          onClick={onPublish}
          data-testid="quick-publish-btn"
          className="gold flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-[17px] font-bold text-brand-fg shadow-[0_10px_30px_rgb(245_184_46/0.25)] transition active:scale-[0.98] disabled:opacity-70"
        >
          {loading ? (
            <span className="inline-block h-5 w-5 animate-spin rounded-full border-[2.5px] border-black/25 border-t-black" aria-label="Publishing" />
          ) : (
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
            </svg>
          )}
          <span>{loading ? 'Publishing…' : 'Publish'}</span>
        </button>
        <p className="mt-2.5 text-center text-[13px] text-white/45">
          Publishes right away · Edit details anytime
        </p>
        {onEditDetails && (
          <div className="mt-2 text-center">
            <button
              type="button"
              onClick={onEditDetails}
              data-testid="quick-edit-details-link"
              className="text-[12px] font-medium text-white/45 underline underline-offset-4 hover:text-white/75"
            >
              Edit details before publishing
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
