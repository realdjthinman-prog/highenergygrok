import { useEffect, useState } from 'react'
import { chipRow } from '../lib/roles'
import { myBadges, standardBadges } from '../lib/rolesApi'
import VerifiedMark from './VerifiedMark'
import BadgeSheet from './BadgeSheet'

// Profile: verified roles (gold, check) then self-added badges (outlined), up to 3, then "+N", then "+ Add".
export default function BadgeRow({ roles = [] }) {
  const [badges, setBadges] = useState(null)
  const [standard, setStandard] = useState(undefined)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    myBadges().then(b => { if (live) setBadges(b) }, () => { if (live) setBadges([]) })
    standardBadges().then(s => { if (live) setStandard(s) }, () => {})
    return () => { live = false }
  }, [])
  const { shown, more } = chipRow(roles, badges || [])
  return (
    <>
      <div className="mt-3.5 flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden" data-testid="badge-row" aria-label="Badges">
        {shown.map(c => c.verified ? (
          <span key={c.key} className="he-chip he-chip-role"><VerifiedMark roles={[c.key.slice(5)]} size={13} />{c.label}</span>
        ) : (
          <span key={c.key} className="he-chip he-chip-badge">{c.label}</span>
        ))}
        {more > 0 && <button type="button" onClick={() => setOpen(true)} className="he-chip he-chip-badge" aria-label={`${more} more badges`}>+{more}</button>}
        {badges !== null && (
          <button type="button" onClick={() => setOpen(true)} aria-label="Add badges" data-testid="badge-add"
            className={`he-chip he-chip-add relative after:absolute after:-inset-2 after:content-[''] ${more > 0 ? '!w-7 !px-0 justify-center' : ''}`}>
            {more > 0 ? '+' : shown.length ? '+ Add' : '+ Add badges'}
          </button>
        )}
      </div>
      {open && <BadgeSheet badges={badges || []} standard={standard} onClose={() => setOpen(false)} onSaved={setBadges} />}
    </>
  )
}
