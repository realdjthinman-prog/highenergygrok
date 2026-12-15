import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getMyPasses, getPassSettings, engineOn } from '../../lib/ticketApi'
import { GiftIcon, ChevronRightIcon } from '../Icons'

// Small pieces that point at the promoter passes screens from the rest of the app. Both stay silent (render nothing) when the ticket engine is off,
// the passes SQL is not applied yet (the API answers 503 not_ready) or the account has nothing to show.

let settingsOnce = null
export function usePassAccess() {
  const [can, setCan] = useState(false)
  useEffect(() => {
    if (!engineOn()) return undefined
    let live = true
    ;(settingsOnce ||= getPassSettings().catch(() => null)).then((s) => { if (live) setCan(!!s?.can_create) })
    return () => { live = false }
  }, [])
  return can
}

// "You have 4 passes to send": a banner at the top of My Tickets for a person holding a batch (like the Birthday Package line).
export default function MyPassesBanner({ className = '' }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!engineOn()) return undefined
    let live = true
    getMyPasses().then((r) => { if (live) setN((r.batches || []).reduce((a, b) => a + b.units.filter((u) => u.state === 'held').length, 0)) }, () => {})
    return () => { live = false }
  }, [])
  if (n < 1) return null
  return (
    <Link to="/me/passes" className={'flex items-center gap-3 rounded-2xl border border-brand/35 bg-brand/[0.06] p-3 ' + className} data-testid="my-passes-banner">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand text-brand-fg"><GiftIcon width="20" height="20" /></span>
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">You have {n} pass{n === 1 ? '' : 'es'} to send</span><span className="block text-[12.5px] text-white/55">Send each one to a guest</span></span>
      <ChevronRightIcon width="18" height="18" className="text-white/50" />
    </Link>
  )
}
