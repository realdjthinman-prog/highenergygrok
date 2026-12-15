import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useProfile } from '../lib/profileApi'
import { WelcomeFlow } from '../components/profile/WelcomeSheet'

// /welcome: the welcome steps as a page (the sheet opens on its own elsewhere). Without the profile migration it just says so.
export default function Welcome() {
  const auth = useAuth()
  const st = useProfile()
  const nav = useNavigate()
  if (!auth.ready || (auth.user && st.available === null)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.user) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Sign in first. <Link to="/signin?next=%2Fwelcome" className="text-primary">Sign in</Link></div>
  if (st.available !== true || !st.profile) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Profiles are coming soon. <Link to="/profile" className="text-primary">Back to your profile</Link></div>
  return (
    <div className="page-content mx-auto max-w-lg" data-testid="welcome-page">
      <div className="card p-5">
        <WelcomeFlow mode="welcome" inline user={auth.user} profile={st.profile} saveContact={auth.saveContact} onClose={() => nav('/profile')} />
      </div>
    </div>
  )
}
