import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useProfile } from '../lib/profileApi'
import DjApply from '../components/profile/DjApply'

// /profile/dj: "Become a DJ". Find your page among the people already on the site (or start one), add your Instagram, send.
export default function DjApplyPage() {
  const auth = useAuth()
  const st = useProfile()
  if (!auth.ready || st.available === null) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  return (
    <div className="page-content mx-auto max-w-lg space-y-4" data-testid="dj-apply-page">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Become a verified DJ</h1>
        <p className="text-sm text-gray-400">Claim your DJ page: your events, your Instagram and a verified mark. We approve every request ourselves.</p>
      </div>
      {st.available !== true || !st.profile
        ? <div className="card p-5 text-sm text-gray-400">DJ pages open for claims soon.</div>
        : <DjApply profile={st.profile} />}
    </div>
  )
}
