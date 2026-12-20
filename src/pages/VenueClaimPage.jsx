import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { myVenues, usePhase2 } from '../lib/accountApi'
import VenueClaim from '../components/profile/VenueClaim'

// /profile/venue: "Claim your venue". Find the venue (or add it), add its Instagram, send. The owner approves in Admin -> Access -> Venues.
export default function VenueClaimPage() {
  const auth = useAuth()
  const live = usePhase2()
  const [mine, setMine] = useState(null)
  const load = useCallback(() => myVenues().then(setMine, () => setMine({ venues: [], request: null })), [])
  useEffect(() => { if (auth.user) load() }, [auth.user, load])
  if (!auth.ready || (live !== false && !mine)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  return (
    <div className="page-content mx-auto max-w-lg space-y-4" data-testid="venue-claim-page">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Become a verified venue</h1>
        <p className="text-sm text-gray-400">Keep your venue’s page right: address, phone, website, Instagram and About. We approve every request ourselves.</p>
      </div>
      {live === false
        ? <div className="card p-5 text-sm text-gray-400" data-testid="venue-claim-off">Venue pages open for claims soon.</div>
        : <VenueClaim mine={mine} onSent={load} />}
    </div>
  )
}
