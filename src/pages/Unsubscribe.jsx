import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { unsubscribeEmail } from '../lib/alertsApi'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The link at the bottom of every alert email. No sign-in needed: the token only ever switches alert emails off.
export default function Unsubscribe() {
  const [params] = useSearchParams()
  const token = params.get('t') || ''
  const [state, setState] = useState(UUID.test(token) ? 'working' : 'bad')
  useEffect(() => {
    if (!UUID.test(token)) return
    let live = true
    unsubscribeEmail(token).then(ok => { if (live) setState(ok ? 'done' : 'bad') }, () => { if (live) setState('error') })
    return () => { live = false }
  }, [token])
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Alert emails</h1>
      <section className="card p-5 text-sm" role="status" data-testid="unsubscribe-state">
        {state === 'working' && <p className="text-gray-300">Turning off alert emails…</p>}
        {state === 'done' && <p className="text-gray-200">Done. You won’t get alert emails anymore. You’ll still see alerts in the app, and you can turn emails back on in your profile.</p>}
        {state === 'bad' && <p className="text-gray-300">This link isn’t valid anymore. You can manage alert emails in your profile.</p>}
        {state === 'error' && <p className="text-amber-300">Something went wrong. Try the link again, or turn alert emails off in your profile.</p>}
      </section>
      <Link to="/profile" className="flex min-h-[48px] items-center justify-center rounded-control bg-raised font-semibold">Notification settings</Link>
    </div>
  )
}
