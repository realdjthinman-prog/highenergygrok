import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { RECAP_REPORT_REASONS, REPORT_DETAILS_MAX_CHARS, validateRecapReportInput } from '../lib/recap'
import { reportRecapMedia } from '../lib/recapApi'
import { showToast } from '../lib/toast'

export default function RecapMediaReportSheet({ item, onClose, onReported }) {
  const [reason, setReason] = useState('')
  const [details, setDetails] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!item) return null

  async function handleSubmit(e) {
    e.preventDefault()
    if (submitting) return
    const check = validateRecapReportInput({ reason, details })
    if (!check.ok) {
      setError(check.error)
      return
    }
    setSubmitting(true)
    setError('')
    try {
      await reportRecapMedia({
        mediaId: item.id,
        reason: check.value.reason,
        details: check.value.details,
      })
      showToast({ text: "Thanks — we've flagged this for review" })
      onReported?.(item.id)
      onClose?.()
    } catch (err) {
      const msg = String(err?.message || 'Could not submit report.')
      if (/already_reported/i.test(msg)) {
        setError('You already reported this item. Our team will review it.')
      } else {
        setError(msg.replace(/^[a-z_]+:\s*/i, ''))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Report recap media"
      data-testid="recap-report-sheet"
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md space-y-4 rounded-t-3xl border border-brand/30 bg-[#12100d] p-5 text-foreground shadow-2xl sm:rounded-3xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-bold uppercase tracking-wide text-foreground">
              Report Recap Media
            </h3>
            <p className="text-xs text-muted-foreground">
              Tell us why this photo or video shouldn’t be here.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report sheet"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-sm text-white hover:bg-white/20"
          >
            ✕
          </button>
        </div>

        <div className="space-y-2" role="radiogroup" aria-label="Report reason">
          {RECAP_REPORT_REASONS.map(r => {
            const active = reason === r.id
            return (
              <button
                key={r.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`recap-report-reason-${r.id}`}
                onClick={() => { setReason(r.id); setError('') }}
                className={`flex min-h-[42px] w-full items-center justify-between rounded-xl border px-3.5 text-left text-sm font-medium transition ${
                  active
                    ? 'border-brand bg-brand/15 text-brand'
                    : 'border-border bg-white/[0.03] text-foreground/90 hover:border-white/25'
                }`}
              >
                <span>{r.label}</span>
                <span className={active ? 'text-brand' : 'text-white/20'}>{active ? '●' : '○'}</span>
              </button>
            )
          })}
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
            <label htmlFor="recap-report-details">Additional details (optional)</label>
            <span className="tabular-nums">{details.length}/{REPORT_DETAILS_MAX_CHARS}</span>
          </div>
          <textarea
            id="recap-report-details"
            rows={2}
            value={details}
            onChange={(e) => setDetails(e.target.value.slice(0, REPORT_DETAILS_MAX_CHARS))}
            placeholder="Any helpful context for our team…"
            disabled={submitting}
            className="w-full rounded-control border border-border bg-black/35 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:border-brand focus:outline-none"
          />
        </div>

        {error && <p className="text-xs text-red-300" role="alert">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="min-h-[42px] rounded-control px-4 text-sm text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!reason || submitting}
            data-testid="recap-report-submit"
            className="inline-flex min-h-[42px] items-center rounded-control bg-brand px-5 text-sm font-semibold text-brand-fg disabled:opacity-50"
          >
            {submitting ? 'Submitting…' : 'Submit report'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
