import { useState } from 'react'
import { createPortal } from 'react-dom'
import FlagSheet, { FlagIcon } from './FlagSheet'
import { CATEGORY_LABEL, REPORT_REASONS, sheetCopy } from '../lib/contentFlags'
import { reportEvent } from '../lib/contentFlagsApi'
import { parseErrorCode } from '../lib/errorCodes'
import { isOwnEvent } from '../lib/eventPerms'
import { useOwnedIds } from '../lib/ownedEvents'

// Small flag on an event card (signed-in users, not on their own events). Tap -> gold sheet with optional reason chips and one
// gold "Report" button. One report per user per event (the database keeps it so); at 3 different reporters the event hides
// until an admin reviews it (report_event, migration 20261222000000).
export default function ReportButton({ ev, userId }) {
  const owned = useOwnedIds()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState(null)
  const [state, setState] = useState('idle') // idle | sending | done | error
  const [err, setErr] = useState('')
  if (!userId || !ev?.id || isOwnEvent(ev, userId, owned)) return null
  async function send() {
    setState('sending'); setErr('')
    try { await reportEvent(ev.id, reason); setState('done') }
    catch (e) {
      const c = parseErrorCode(e)
      setState(c === 'own_event' ? 'idle' : 'error')
      setErr(c === 'too_many' ? 'Too many reports today.' : c === 'sign_in' ? 'Sign in to report.' : 'Couldn’t send. Try again.')
    }
  }
  const done = state === 'done'
  const close = () => { setOpen(false); if (state === 'error') setState('idle') }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={done ? 'Reported' : 'Report this event'} title={done ? 'Reported' : 'Report'} data-testid="report-event"
        className={`inline-flex h-9 w-9 items-center justify-center rounded-full ${done ? 'text-primary' : 'text-muted-foreground/60 hover:text-foreground'}`}>
        <FlagIcon width="15" height="15" fill={done ? 'currentColor' : 'none'} />
      </button>
      {open && createPortal(
        done ? (
          <FlagSheet testId="report-sheet" kind="reported" icon={<FlagIcon width="28" height="28" fill="currentColor" />} text={sheetCopy('reported').text} onClose={close} backdrop
            primary={{ label: 'OK', onClick: close }} />
        ) : (
          <FlagSheet testId="report-sheet" kind="report" icon={<FlagIcon width="28" height="28" />} text="Report this event?" onClose={close} backdrop
            primary={{ label: state === 'sending' ? '…' : 'Report', icon: <FlagIcon width="16" height="16" />, onClick: send, disabled: state === 'sending' }}>
            <div className="mt-3 flex flex-wrap justify-center gap-2" role="radiogroup" aria-label="Reason (optional)">
              {REPORT_REASONS.map(r => {
                const on = reason === r
                return (
                  <button key={r} type="button" role="radio" aria-checked={on} onClick={() => setReason(on ? null : r)} data-testid={`reason-${r}`}
                    className={`min-h-[36px] rounded-full px-3 text-[13px] ring-1 ${on ? 'bg-[rgb(232_186_48/0.92)] font-semibold text-[#17120a] ring-transparent' : 'bg-white/[0.06] text-[#f6ecd0] ring-[rgb(232_186_48/0.35)]'}`}>
                    {CATEGORY_LABEL[r]}
                  </button>
                )
              })}
            </div>
            {err && <p className="mt-2 text-[12px] text-red-300" role="alert">{err}</p>}
          </FlagSheet>
        ),
        document.body,
      )}
    </>
  )
}
