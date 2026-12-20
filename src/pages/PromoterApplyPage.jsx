import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { myPromoterRequest, useProfile } from '../lib/profileApi'
import PromoterApply from '../components/profile/PromoterApply'

// /profile/promoter: "Become a verified promoter". Find your promoter page (or start one), add optional socials, send.
export default function PromoterApplyPage() {
  const auth = useAuth()
  const st = useProfile()
  const [mine, setMine] = useState(undefined)
  const load = useCallback(() => myPromoterRequest().then(setMine, () => setMine(null)), [])
  useEffect(() => { if (auth.user) load() }, [auth.user, load])
  if (!auth.ready || mine === undefined) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  return (
    <div className="page-content mx-auto max-w-lg space-y-4" data-testid="promoter-apply-page">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Become a verified promoter</h1>
        <p className="text-sm text-gray-400">Post events at any venue, under your promoter name, with a verified mark. We approve every request ourselves.</p>
      </div>
      {mine === null
        ? <div className="card p-5 text-sm text-gray-400" data-testid="promoter-apply-off">Promoter pages open for claims soon.</div>
        : <PromoterApply mine={mine} onSent={load} profile={st.profile} />}
    </div>
  )
}
