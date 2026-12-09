import { useState } from 'react'
import FlagSheet, { ShieldAlertIcon, HourglassIcon, PauseCircleIcon, RulesCheckbox } from './FlagSheet'
import { sheetCopy } from '../lib/contentFlags'
import { CheckIcon } from './Icons'

// The create flow's content sheets. sheet = { kind: 'blocked' | 'review' | 'suspended' | 'rules', strikes? }
//   blocked    the read (or submit_flyer) refused the upload: breaks the content rules; repeat violations remove posting access
//   review     published hidden: "Posted for review"
//   suspended  posting paused (3 strikes or an admin)
//   rules      first upload: agree to the content rules (onAccept)
export default function ContentFlagSheet({ sheet, onClose, onAccept }) {
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!sheet) return null
  const c = sheetCopy(sheet.kind, { strikes: sheet.strikes })
  if (sheet.kind === 'rules') {
    return (
      <FlagSheet testId="flag-sheet" kind="rules" icon={<ShieldAlertIcon width="30" height="30" />} text={c.text} onClose={onClose}
        primary={{ label: busy ? '…' : 'Continue', icon: <CheckIcon width="16" height="16" />, disabled: !agree || busy,
          onClick: async () => { setBusy(true); try { await onAccept?.() } finally { setBusy(false) } } }}>
        <div className="mt-3"><RulesCheckbox checked={agree} onChange={setAgree} /></div>
      </FlagSheet>
    )
  }
  const icon = sheet.kind === 'review' ? <HourglassIcon width="30" height="30" /> : sheet.kind === 'suspended' ? <PauseCircleIcon width="30" height="30" /> : <ShieldAlertIcon width="30" height="30" />
  return (
    <FlagSheet testId="flag-sheet" kind={sheet.kind} icon={icon} text={c.text} note={c.note} onClose={onClose}
      primary={{ label: 'OK', onClick: onClose }} />
  )
}
