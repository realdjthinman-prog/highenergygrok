import { useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { SHARE_MOCK, MOCK_STATES, shareMockState, setShareMockState } from '../../lib/socialShareApi'
import { shareSelection, useShareSelection, useShareStatus } from '../../lib/shareStore'
import { parseReturn } from '../../lib/socialImport'

// ?shareMock=1 only: a small picker for the preview scenario (left side, so it never covers the other preview bars).
// Also resumes the Share sheet after the trip to Facebook (?share=1 with picks kept in sessionStorage), handling the
// callback's ?connected=n / ?skipped=account_taken / ?error=code.
const HIDE = typeof window !== 'undefined' && /[?&]shareBar=0\b/.test(window.location.search)
export default function ShareHost() {
  const [params, setParams] = useSearchParams()
  const sel = useShareSelection()
  const resume = params.get('share') === '1'
  const [ret] = useState(() => parseReturn(window.location.search)) // read once; the URL is cleaned right after
  const [done, setDone] = useState(false)
  const status = useShareStatus(resume)
  const { pathname } = useLocation()
  // selecting only lives on My events: leaving it ends select mode (the picks stay until cleared or posted)
  useEffect(() => { if (pathname !== '/me/events' && shareSelection.get().selecting) shareSelection.stop() }, [pathname])
  useEffect(() => {
    if (!resume || done) return
    if (status === undefined || status === null) return // wait for /status so a share-off app doesn't pop the sheet
    setDone(true)
    if (status.enabled && sel.items.length) {
      shareSelection.open()
      // back from Meta's dialog: connected=n (toast), skipped=account_taken or error=code (note in the sheet)
      shareSelection.setReturnConnected(ret.connected)
      shareSelection.setReturnError(ret.error || (ret.skipped.includes('account_taken') ? 'account_taken' : ''))
    }
    const next = new URLSearchParams(params); for (const k of ['share', 'connected', 'skipped', 'error']) next.delete(k); setParams(next, { replace: true })
  }, [resume, done, status]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!SHARE_MOCK || HIDE) return null
  return (
    <div className="fixed left-2 top-[calc(env(safe-area-inset-top)+4.5rem)] z-50 flex items-center gap-1.5 rounded-full border border-primary/40 bg-ink/90 py-1 pl-3 pr-1 text-[11px] text-primary shadow-lg backdrop-blur" data-testid="share-mock-bar">
      <span className="font-semibold">Share</span>
      <select value={shareMockState()} onChange={e => setShareMockState(e.target.value)} aria-label="Share preview state" className="min-h-[32px] rounded-full bg-raised px-2 text-[11px] text-foreground">
        {MOCK_STATES.map(s => <option key={s} value={s}>{s}</option>)}
      </select>
    </div>
  )
}
