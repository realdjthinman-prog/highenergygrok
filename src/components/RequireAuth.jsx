import { useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import SignInPanel from './SignInPanel'

// Gate: shows the sign-in panel in place of the page until there is a session.
export default function RequireAuth({ children, title, blurb }) {
  const { ready, user } = useAuth()
  const loc = useLocation()
  if (!ready) return <p className="mx-auto max-w-xl p-6 text-sm text-gray-400" role="status">Checking sign-in…</p>
  if (!user) return <div className="mx-auto max-w-xl"><SignInPanel next={loc.pathname + loc.search} title={title} blurb={blurb} /></div>
  return children
}
