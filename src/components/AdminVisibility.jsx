import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { adminVisibilityActions, applyVisibility } from '../lib/eventVisibility'

// Admin-only Hide / Unhide and Archive / Unarchive, shown in the Edit sheet's Status section. Saves at once on its own (it is not part
// of edit_event, which owners use). The database refuses anyone who is not an admin (admin_set_event_visibility -> he_require_admin),
// so hiding this block from non-admins is only about clutter. onChanged(nextEvent) keeps the page behind the sheet up to date.
export default function AdminVisibility({ ev, onChanged }) {
  const { isAdmin } = useAuth()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [cur, setCur] = useState(ev)
  useEffect(() => { setCur(ev) }, [ev])
  if (!isAdmin) return null
  const actions = adminVisibilityActions(cur)
  if (!actions.length) return null
  async function run(a) {
    setBusy(a.key); setError('')
    const { data, error: err } = await supabase.rpc('admin_set_event_visibility', { p_event_id: cur.id, p_reason: null, ...a.args })
    setBusy('')
    if (err) return setError(/42501|admins only/i.test(`${err.code} ${err.message}`) ? 'Only admins can hide or archive an event.' : err.message || 'Could not change it')
    const next = applyVisibility(cur, data)
    setCur(next)
    onChanged?.(next)
  }
  return (
    <div className="space-y-2 border-t border-white/10 pt-3" data-testid="admin-visibility">
      <p className="text-xs font-medium text-gray-400">Admin: visibility</p>
      {actions.map(a => (
        <div key={a.key} className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-xs text-gray-400">{a.hint}</p>
          <button type="button" disabled={!!busy} onClick={() => run(a)} aria-pressed={a.on} data-testid={`admin-${a.key}`}
            className={`touch shrink-0 rounded-control px-4 text-sm disabled:opacity-50 ${a.on ? 'bg-brand font-semibold text-brand-fg' : 'bg-raised'}`}>
            {busy === a.key ? '…' : a.label}
          </button>
        </div>
      ))}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </div>
  )
}
