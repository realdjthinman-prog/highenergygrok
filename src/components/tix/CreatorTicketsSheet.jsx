// Screen 3: Creator Tickets Sheet (reuses FloatSheet + TierPickerSheet smoked-glass visual language).
// Shows what was gathered from the flyer (verbatim tiers/prices, or plain Reserve when no price was printed — never "Free RSVP"),
// plus the brushed-gold "+ Add / Share tickets" CTA for the creator.
import { useState } from 'react'
import FloatSheet from '../FloatSheet'
import { cleanTiers, tierDisplayName, tierZeroIsFree } from '../../lib/tiers'
import { cardDateLine, formatPrice } from '../../lib/eventTime'
import { eventTitle } from '../../lib/text'
import { eventLink } from '../../lib/shareSource'
import { showToast } from '../../lib/toast'
import { TicketIcon, ChevronRightIcon, PlusIcon, ShareIcon, LinkIcon, CheckIcon, CloseIcon } from '../Icons'

export default function CreatorTicketsSheet({ ev, onClose, onAddTickets, onPreviewReserve }) {
  const [actionOpen, setActionOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const tiers = cleanTiers(ev?.ticket_pricing_tiers)
  const hasPrintedPrice = tiers.length > 0 || (ev?.ticket_price_raw && String(ev.ticket_price_raw).trim() !== '')
  const datePart = cardDateLine(ev)
  const sub = [datePart, 'Tickets'].filter(Boolean).join(' · ')

  async function shareTicketLink() {
    const base = eventLink(ev?.id, 'tickets')
    const url = base.includes('?') ? `${base}&reserve=1` : `${base}?reserve=1`
    try {
      if (navigator.share) {
        await navigator.share({ title: eventTitle(ev), url })
        return
      }
    } catch { /* user cancelled or share unavailable -> fall back to copy */ }
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      showToast({ text: 'Ticket link copied' })
      setTimeout(() => setCopied(false), 2000)
    } catch {
      showToast({ text: url })
    }
  }

  return (
    <FloatSheet label={`Tickets for ${eventTitle(ev)}`} onClose={onClose} testid="creator-tickets-sheet" hideClose>
      {(close) => (
        <div className="px-4 pb-6 pt-3">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate font-display text-[20px] font-bold uppercase tracking-wide text-white">{eventTitle(ev) || 'Untitled event'}</h2>
              {sub && <p className="mt-0.5 text-[13px] text-white/55">{sub}</p>}
            </div>
            <button type="button" onClick={close} aria-label="Close" className="chrome flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/80 transition active:scale-95">
              <CloseIcon width="18" height="18" />
            </button>
          </div>

          <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">
            Active on this event
          </p>

          {tiers.length > 0 ? (
            <div className="space-y-2" data-testid="creator-tiers-list">
              {tiers.map((t, i) => {
                const priceText = typeof t.price === 'number' ? (t.price === 0 && !tierZeroIsFree(t) ? '' : formatPrice(t.price)) : ''
                return (
                  <button
                    key={t.id || i}
                    type="button"
                    onClick={() => { close(); onAddTickets?.() }}
                    className="flex w-full items-center gap-3 rounded-2xl border border-white/15 bg-white/[0.04] px-3.5 py-3 text-left transition active:scale-[0.99]"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-brand ring-1 ring-white/10">
                      <TicketIcon width="20" height="20" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold text-white">
                        {tierDisplayName(t.name) || priceText || 'Ticket'}
                      </span>
                      {(t.notes || (t.name && priceText)) && (
                        <span className="block truncate text-[13px] text-white/55">
                          {[t.name && priceText ? priceText : '', t.notes].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </span>
                    {!t.name && priceText ? null : priceText ? (
                      <span className="shrink-0 text-[15px] font-semibold text-brand">{priceText}</span>
                    ) : null}
                    <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/40" />
                  </button>
                )
              })}
            </div>
          ) : hasPrintedPrice ? (
            <button
              type="button"
              onClick={() => { close(); onAddTickets?.() }}
              data-testid="creator-raw-price-row"
              className="flex w-full items-center gap-3 rounded-2xl border border-white/15 bg-white/[0.04] px-3.5 py-3 text-left transition active:scale-[0.99]"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-brand ring-1 ring-white/10">
                <TicketIcon width="20" height="20" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-semibold text-white">{ev.ticket_price_raw}</span>
                <span className="block truncate text-[13px] text-white/55">Gathered from flyer</span>
              </span>
              <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/40" />
            </button>
          ) : (
            <div data-testid="creator-reserve-default">
              <button
                type="button"
                onClick={() => { close(); (onPreviewReserve || onAddTickets)?.() }}
                className="flex w-full items-center gap-3 rounded-2xl border border-white/15 bg-white/[0.04] px-3.5 py-3.5 text-left transition active:scale-[0.99]"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-brand ring-1 ring-white/15">
                  <TicketIcon width="22" height="22" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] font-bold text-white">Reserve</span>
                  <span className="block text-[13px] text-white/55">Show interest · hold a spot</span>
                </span>
                <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/40" />
              </button>
              <p className="mt-2.5 flex items-center gap-1.5 text-[12px] text-white/45" data-testid="creator-reserve-note">
                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-white/30 text-[10px]" aria-hidden="true">i</span>
                <span>No price printed on flyer · defaults to Reserve</span>
              </p>
            </div>
          )}

          <div className="mt-5">
            {!actionOpen ? (
              <>
                <button
                  type="button"
                  onClick={() => setActionOpen(true)}
                  data-testid="creator-add-share-tickets"
                  className="gold flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-[16px] font-bold text-brand-fg transition active:scale-[0.98]"
                >
                  <PlusIcon width="18" height="18" />
                  <span>Add / Share tickets</span>
                  <ShareIcon width="17" height="17" />
                </button>
                <p className="mt-2 text-center text-[12px] text-white/45">
                  Add paid tiers or share a ticket link
                </p>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2.5" data-testid="creator-ticket-actions">
                <button
                  type="button"
                  onClick={() => { close(); onAddTickets?.() }}
                  data-testid="creator-action-add-tiers"
                  className="gold flex h-13 items-center justify-center gap-1.5 rounded-2xl px-3 text-[15px] font-bold text-brand-fg transition active:scale-[0.98]"
                >
                  <PlusIcon width="17" height="17" />
                  <span>Add tiers</span>
                </button>
                <button
                  type="button"
                  onClick={shareTicketLink}
                  data-testid="creator-action-share-link"
                  className="chrome flex h-13 items-center justify-center gap-1.5 rounded-2xl px-3 text-[15px] font-semibold text-white transition active:scale-[0.98]"
                >
                  {copied ? <CheckIcon width="17" height="17" className="text-brand" /> : <LinkIcon width="17" height="17" className="text-brand" />}
                  <span>{copied ? 'Copied' : 'Share link'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </FloatSheet>
  )
}
