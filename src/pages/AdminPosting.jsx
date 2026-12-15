import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { connectForPosting, isMissing, listPostingTargets, setPostingTarget } from '../lib/postingTargetsApi'
import { callbackNotice, groupTargets, summaryOf } from '../lib/postingTargets'

// Admin posting accounts: log in with Facebook on the site, then pick which of the Pages / Instagram accounts it shares get
// the admin posts. Tokens stay on the server (sealed in he_private.social_tokens); this page only sees flags.
export default function AdminPosting() {
  const auth = useAuth()
  const location = useLocation()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [notDeployed, setNotDeployed] = useState(false)
  const [busy, setBusy] = useState('')
  const notice = callbackNotice(location.search)
  const admin = auth.isAdmin

  const load = useCallback(async () => {
    setError('')
    try { setRows(await listPostingTargets() || []) } catch (e) {
      if (isMissing(e)) { setNotDeployed(true); setRows([]) } else { setError(e?.message || 'Could not load posting accounts'); setRows([]) }
    }
  }, [])
  useEffect(() => { if (admin) load() }, [admin, load])

  const connect = async () => {
    setBusy('connect'); setError('')
    try { await connectForPosting() } catch (e) { setError(e?.message || 'Could not start the Facebook login'); setBusy('') }
  }
  const toggle = async (t) => {
    setBusy(t.id); setError('')
    try { await setPostingTarget(t.id, !t.enabled); await load() } catch (e) { setError(e?.message || 'Could not save') }
    setBusy('')
  }

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!admin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>
  const g = groupTargets(rows)
  const sum = summaryOf(rows)

  return (
    <div className="page-content mx-auto space-y-4" data-testid="admin-posting">
      <div>
        <div className="flex items-center justify-between gap-2">
          <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
          <Link to="/admin/share" className="text-sm font-semibold text-primary" data-testid="posting-create-link">Create IG post →</Link>
        </div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Posting accounts</h1>
        <p className="mt-1 text-sm text-gray-400">Admin posts go to the Facebook Pages and Instagram accounts you turn on here. Log in with Facebook and allow posting; your Pages and their linked Instagram accounts show up below.</p>
      </div>
      {notice && <p className={`card p-3 text-sm ${notice.tone === 'ok' ? 'text-green-300' : 'text-red-400'}`} role="status">{notice.text}</p>}
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {notDeployed && <p className="card p-3 text-sm text-amber-300" role="status">Posting accounts are not set up in the database yet (migration 20261231200000_admin_posting_targets.sql). Posting uses the server env settings until then.</p>}
      <button type="button" onClick={connect} disabled={busy === 'connect'} data-testid="connect-for-posting"
        className="touch w-full rounded-control bg-brand px-4 font-bold text-brand-fg disabled:opacity-50">
        {busy === 'connect' ? 'Opening Facebook…' : rows?.length ? 'Reconnect Facebook for posting' : 'Connect Facebook for posting'}
      </button>
      {rows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p> : (
        <>
          <p className="text-sm text-gray-400" data-testid="posting-summary">
            {sum.posting ? `Posting to ${sum.facebook} Facebook Page${sum.facebook === 1 ? '' : 's'} and ${sum.instagram} Instagram account${sum.instagram === 1 ? '' : 's'}.` : 'No posting account turned on yet.'}
            {sum.blocked > 0 && ` ${sum.blocked} turned-on account${sum.blocked === 1 ? ' needs' : 's need'} posting permission: reconnect above.`}
          </p>
          <Group title="Facebook Pages" list={g.facebook} busy={busy} onToggle={toggle} />
          <Group title="Instagram accounts" list={g.instagram} busy={busy} onToggle={toggle} />
        </>
      )}
    </div>
  )
}

function Group({ title, list, busy, onToggle }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-gray-300">{title}</h2>
      {list.length === 0 ? <div className="card p-4 text-sm text-gray-400">None connected.</div> : (
        <ul className="space-y-2">
          {list.map(t => (
            <li key={t.id} className="card flex items-center gap-3 p-3" data-testid="posting-target">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{t.name}{!t.owner_is_me && <span className="ml-2 text-xs text-gray-500">another admin</span>}</p>
                <p className={`text-xs ${t.state.tone === 'ok' ? 'text-green-300' : t.state.tone === 'warn' ? 'text-amber-300' : 'text-gray-400'}`}>{t.state.label}</p>
                {t.state.hint && <p className="text-xs text-gray-500">{t.state.hint}</p>}
              </div>
              <button type="button" role="switch" aria-checked={!!t.enabled} aria-label={`Post to ${t.name}`} disabled={busy === t.id}
                onClick={() => onToggle(t)}
                className={`min-h-[40px] shrink-0 rounded-full px-4 text-sm font-semibold disabled:opacity-50 ${t.enabled ? 'bg-primary text-primary-foreground' : 'bg-raised text-gray-300'}`}>
                {t.enabled ? 'On' : 'Off'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
