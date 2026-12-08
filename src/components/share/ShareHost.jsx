import { useEffect } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { SHARE_MOCK, MOCK_STATES, shareMockState, setShareMockState } from '../../lib/socialShareApi'
import { shareSelection, useShareSelection } from '../../lib/shareStore'

// ?shareMock=1 only: a small picker for the preview scenario (left side, so it never covers the other preview bars).
// Also resumes the Share sheet after the trip to Facebook (?share=1 with picks kept in sessionStorage).
const HIDE = typeof window !== 'undefined' && /[?&]shareBar=0\b/.test(window.location.search)
export default function ShareHost() {
  const [params, setParams] = useSearchParams()
  const sel = useShareSelection()
  const resume = params.get('share') === '1'
  const { pathname } = useLocation()
  // selecting only lives on My events: leaving it ends select mode (the picks stay until cleared or posted)
  useEffect(() => { if (pathname !== '/me/events' && shareSelection.get().selecting) shareSelection.stop() }, [pathname])
  useEffect(() => {
    if (!resume) return
    if (sel.items.length) shareSelection.open()
    const next = new URLSearchParams(params); next.delete('share'); setParams(next, { replace: true })
  }, [resume]) // eslint-disable-line react-hooks/exhaustive-deps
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
