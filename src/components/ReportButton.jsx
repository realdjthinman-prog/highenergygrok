import { useState } from 'react'
import { createPortal } from 'react-dom'
import FlagSheet, { FlagIcon } from './FlagSheet'
import { supabase } from '../lib/supabase'
import { isOwnEvent } from '../lib/eventPerms'
import { useOwnedIds } from '../lib/ownedEvents'

export const EVENT_REPORT_REASONS = [
  ['wrong_date', 'Wrong date'],
  ['cancelled', 'Cancelled'],
  ['not_afro_caribbean', 'Not Afro-Caribbean'],
  ['duplicate', 'Duplicate'],
  ['other', 'Other'],
]

// Small, unobtrusive "Report this event" button on an event page / card.
// Works signed out or signed in (never shown on a signed-in user's own event).
// Calls POST /api/social/report-event -> public.submit_event_report RPC; auto-hides after 2 distinct reports.
export default function ReportButton({ ev, userId, compact = false }) {
  const owned = useOwnedIds()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [state, setState] = useState('idle') // idle | sending | done | error
  const [err, setErr] = useState('')

  if (!ev?.id || (userId && isOwnEvent(ev, userId, owned))) return null

  async function send() {
    if (!reason) {
      setErr('Pick a reason first.')
      return
    }
    setState('sending')
    setErr('')
    try {
      const headers = { 'content-type': 'application/json' }
      const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }))
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`
      const r = await fetch('/api/social/report-event', {
        method: 'POST',
        headers,
        body: JSON.stringify({ event_id: ev.id, reason, note: note.trim() || undefined }),
      })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) {
        setState('error')
        setErr(
          r.status === 429 || data?.error === 'too_many_reports'
            ? 'Too many reports today. Try again later.'
            : 'Couldn’t send report. Try again.',
        )
        return
      }
      setState('done')
    } catch {
      setState('error')
      setErr('Couldn’t send report. Try again.')
    }
  }

  const done = state === 'done'
  const close = () => {
    setOpen(false)
    if (state === 'error') setState('idle')
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={done ? 'Reported' : 'Report this event'}
        title={done ? 'Reported' : 'Report this event'}
        data-testid="report-event"
        className={
          compact
            ? `inline-flex h-9 w-9 items-center justify-center rounded-full ${done ? 'text-primary' : 'text-muted-foreground/60 hover:text-foreground'}`
            : `inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs ${done ? 'text-primary' : 'text-muted-foreground/70 hover:text-foreground'}`
        }
      >
        <FlagIcon width="14" height="14" fill={done ? 'currentColor' : 'none'} />
        {!compact && <span>{done ? 'Reported' : 'Report this event'}</span>}
      </button>
      {open && createPortal(
        done ? (
          <FlagSheet
            testId="report-sheet"
            kind="reported"
            icon={<FlagIcon width="28" height="28" fill="currentColor" />}
            text="Thanks. We’ll take a look."
            onClose={close}
            backdrop
            primary={{ label: 'OK', onClick: close }}
          />
        ) : (
          <FlagSheet
            testId="report-sheet"
            kind="report"
            icon={<FlagIcon width="28" height="28" />}
            text="Report this event"
            onClose={close}
            backdrop
            primary={{
              label: state === 'sending' ? '…' : 'Send report',
              icon: <FlagIcon width="16" height="16" />,
              onClick: send,
              disabled: state === 'sending' || !reason,
            }}
          >
            <div className="mt-3 flex flex-wrap justify-center gap-2" role="radiogroup" aria-label="Reason">
              {EVENT_REPORT_REASONS.map(([key, label]) => {
                const on = reason === key
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => { setReason(on ? '' : key); setErr('') }}
                    data-testid={`reason-${key}`}
                    className={`min-h-[36px] rounded-full px-3 text-[13px] ring-1 ${on ? 'bg-[rgb(232_186_48/0.92)] font-semibold text-[#17120a] ring-transparent' : 'bg-white/[0.06] text-[#f6ecd0] ring-[rgb(232_186_48/0.35)]'}`}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
            <textarea
              value={note}
              onChange={e => setNote(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder="Optional note (e.g. correct date or link)"
              aria-label="Optional note"
              data-testid="report-note"
              className="mt-3 w-full rounded-xl bg-white/[0.06] px-3 py-2 text-left text-[13px] text-[#f6ecd0] placeholder:text-[#f6ecd0]/45 ring-1 ring-white/15 focus:outline-none focus:ring-[rgb(232_186_48/0.6)]"
            />
            {err && <p className="mt-2 text-[12px] text-red-300" role="alert">{err}</p>}
          </FlagSheet>
        ),
        document.body,
      )}
    </>
  )
}
