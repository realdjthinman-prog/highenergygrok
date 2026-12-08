import { useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useState } from 'react'
import SignInPanel from './SignInPanel'
import { ImportErrorNote } from './ConnectBox'
import { captureReturn, clearStash, returnBanner } from '../lib/importReturn'

// Gate: shows the sign-in panel in place of the page until there is a session.
export default function RequireAuth({ children, title, blurb }) {
  const { ready, user } = useAuth()
  const loc = useLocation()
  // Stash an OAuth return (?connected / ?error / ?skipped) straight away, so it survives this gate and any remount.
  const [ret] = useState(() => (loc.pathname === '/import' ? captureReturn(loc.search) : null))
  const [note, setNote] = useState(() => returnBanner(ret))
  const returnNote = note ? <div className="mb-4"><ImportErrorNote code={note} onDismiss={() => { setNote(''); clearStash() }} /></div> : null
  if (!ready) {
    return (
      <div className="mx-auto max-w-xl p-6">
        {returnNote}
        <p className="text-sm text-gray-400" role="status">Checking sign-in…</p>
      </div>
    )
  }
  if (!user) return <div className="mx-auto max-w-xl">{returnNote}<SignInPanel next={loc.pathname + loc.search} title={title} blurb={blurb} /></div>
  return children
}
