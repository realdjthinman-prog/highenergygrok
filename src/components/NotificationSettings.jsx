import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getAlertSettings, setEmailAlerts, devicePushState, currentDeviceSubscribed, enablePush, disablePush, recentAlerts, markAlertsRead } from '../lib/alertsApi'
import { alertsNotReady } from '../lib/pushSupport'

function Switch({ on, onClick, disabled, label, testid }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} onClick={onClick} disabled={disabled} data-testid={testid}
      className="touch shrink-0 rounded-full px-1 disabled:opacity-50">
      <span className={`relative block h-6 w-11 rounded-full transition-colors ${on ? 'bg-primary' : 'bg-white/15'}`} aria-hidden="true">
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
    </button>
  )
}

const PUSH_HINT = {
  'ios-install': 'On iPhone, add High Energy to your Home Screen first (Share → Add to Home Screen), then turn this on from the app.',
  denied: 'Notifications are blocked for this site. Allow them in your browser settings, then try again.',
  unsupported: 'This browser can’t show phone alerts. Try Chrome, or the app from your Home Screen.',
}

// Profile → Notifications: alerts when a DJ, venue or promoter you follow gets a new event or joins a lineup.
export default function NotificationSettings() {
  const [s, setS] = useState(null)          // { email_alerts, push_alerts, push_devices, email_ready }
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [device, setDevice] = useState(false)
  const [alerts, setAlerts] = useState([])
  const pstate = devicePushState()

  useEffect(() => {
    let live = true
    getAlertSettings().then(d => { if (live) setS(d) }, e => { if (live) { if (alertsNotReady(e)) setHidden(true); else setMsg('Could not load your notification settings.') } })
    currentDeviceSubscribed().then(v => { if (live) setDevice(v) })
    recentAlerts(5).then(rows => {
      if (!live) return
      setAlerts(rows)
      const unread = rows.filter(r => !r.read_at).map(r => r.id)
      if (unread.length) markAlertsRead(unread)
    })
    return () => { live = false }
  }, [])

  if (hidden) return null

  async function toggleEmail() {
    setBusy('email'); setMsg('')
    try { setS(await setEmailAlerts(!s.email_alerts)) } catch { setMsg('Could not save. Try again.') }
    setBusy('')
  }
  async function togglePush() {
    setBusy('push'); setMsg('')
    const on = s.push_alerts && device
    try {
      if (on) { setS(await disablePush()); setDevice(false) }
      else { setS(await enablePush()); setDevice(true) }
    } catch (e) {
      const m = String(e?.message || '')
      setMsg(m === 'denied' ? PUSH_HINT.denied : m === 'dismissed' ? 'Phone alerts stay off.' : 'Could not turn on phone alerts on this device.')
    }
    setBusy('')
  }

  const pushOn = !!(s?.push_alerts && device)
  return (
    <section aria-label="Notifications" data-testid="notification-settings">
      <h2 className="mb-2 px-1 text-lg font-semibold">Notifications</h2>
      <div className="card overflow-hidden">
        <p className="px-4 pt-4 text-sm text-gray-400">Get a heads-up when a DJ, venue or promoter you follow has a new event or joins a lineup. You always see them here too.</p>
        <div className="flex items-center justify-between gap-3 px-4 py-3 min-h-[56px]">
          <div className="min-w-0">
            <p className="font-medium">Email alerts</p>
            {s && !s.email_ready && <p className="text-xs text-gray-400">Confirm your email address to get these.</p>}
          </div>
          <Switch on={s?.email_alerts} onClick={toggleEmail} disabled={!s || !!busy} label="Email alerts" testid="email-alerts-switch" />
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-4 py-3 min-h-[56px]">
          <div className="min-w-0">
            <p className="font-medium">Phone alerts</p>
            <p className="text-xs text-gray-400">{pstate === 'available' ? (pushOn ? 'On for this device' : 'Off on this device') : PUSH_HINT[pstate]}</p>
          </div>
          {pstate === 'available' && <Switch on={pushOn} onClick={togglePush} disabled={!s || !!busy} label="Phone alerts" testid="push-alerts-switch" />}
        </div>
        {msg && <p className="border-t border-white/10 px-4 py-3 text-sm text-amber-300" role="status">{msg}</p>}
        {alerts.length > 0 && (
          <ul className="border-t border-white/10" aria-label="Recent alerts" data-testid="recent-alerts">
            {alerts.map(a => (
              <li key={a.id} className="border-t border-white/10 first:border-t-0">
                <Link to={a.event_id ? `/e/${encodeURIComponent(a.event_id)}` : '/'} className="flex min-h-[44px] items-start gap-2 px-4 py-2.5">
                  {!a.read_at && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="New" />}
                  <span className="min-w-0 text-sm text-gray-200">{a.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
