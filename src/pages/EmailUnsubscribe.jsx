import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { unsubscribeByToken } from '../lib/emailApi'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The link at the bottom of every promo e-mail (/email/unsubscribe?t=...). Opening it unsubscribes right away, no sign-in: the token only switches promo e-mail off.
// (Mail scanners that open links only GET the redirect; the unsubscribe itself is a POST from this page.)
export default function EmailUnsubscribe() {
  const [params] = useSearchParams()
  const token = params.get('t') || ''
  const [state, setState] = useState(UUID.test(token) ? 'working' : 'bad')
  useEffect(() => {
    if (!UUID.test(token)) return
    let live = true
    unsubscribeByToken(token).then(() => { if (live) setState('done') }, (e) => { if (live) setState(e?.status === 404 || e?.code === 'not_found' ? 'bad' : 'error') })
    return () => { live = false }
  }, [token])
  useEffect(() => { const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m); return () => m.remove() }, [])
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Event e-mails</h1>
      <section className="card p-5 text-sm" role="status" data-testid="email-unsub-state">
        {state === 'working' && <p className="text-gray-300">Unsubscribing…</p>}
        {state === 'done' && <p className="text-gray-200">You’re unsubscribed. You won’t get promo e-mails from High Energy anymore. Reminders about events you book can still reach you.</p>}
        {state === 'bad' && <p className="text-gray-300">This link isn’t valid anymore. You can turn promo e-mails off in your profile.</p>}
        {state === 'error' && <p className="text-amber-300">Something went wrong. Open the link again, or turn promo e-mails off in your profile.</p>}
      </section>
      <Link to="/profile" className="flex min-h-[48px] items-center justify-center rounded-control bg-raised font-semibold">Profile</Link>
    </div>
  )
}
