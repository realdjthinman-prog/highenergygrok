// Edit -> "Design a flyer with AI": the same designer as Create (src/components/FlyerDesigner.jsx), filled from the saved event.
// A design is only a preview until "Use as main flyer" replaces the event's main flyer (src/lib/aiFlyerSave.js).
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import FlyerDesigner from './FlyerDesigner'
import { useCategoryMeta } from './CategoryPicker'
import { designContext } from '../lib/flyerDesignContext'
import { saveDesignAsMain } from '../lib/aiFlyerSave'
import { serverFingerprint } from '../lib/fingerprintClient'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { showToast } from '../lib/toast'

export default function EditFlyerDesigner({ ev, onChanged }) {
  const auth = useAuth()
  const nav = useNavigate()
  const catMeta = useCategoryMeta()
  const [design, setDesign] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const context = useMemo(() => designContext({
    form: { title: ev.title, event_date: ev.event_date, start_time: ev.start_time, venue: ev.venue, city: ev.city, dress_code: ev.dress_code },
    cats: { genres: ev.genres, occasions: ev.occasions, themes: ev.themes }, catMeta, lineup: ev.performers, genreTags: ev.genre_tags, eventId: ev.id,
  }), [ev, catMeta])

  function designed(d) {
    if (design?.key && design.key !== d.key) supabase.rpc('discard_uploads', { p_paths: [design.key] }).then(() => {}, () => {})
    setDesign(d); setError('')
  }
  async function useIt() {
    if (!design || saving) return
    setSaving(true); setError('')
    try {
      const next = await saveDesignAsMain({ supabase, ev, design, token: auth.accessToken, fingerprint: serverFingerprint })
      onChanged?.(next)
      setDesign(null)
      showToast({ text: next.review ? 'Main flyer replaced. It is being checked before it shows.' : 'Main flyer replaced' })
    } catch (e) { setError(e.message) } finally { setSaving(false) }
  }

  return (
    <div className="space-y-3 p-3" data-testid="edit-designer-panel">
      <FlyerDesigner context={context} design={design} onDesigned={designed} title={null} testid="edit-designer" uploadLabel="Upload my own flyer"
        onUploadOwn={() => nav('/create?event=' + encodeURIComponent(ev.id))} resultActions={design && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={useIt} disabled={saving} data-testid="designer-use"
            className="inline-flex min-h-[44px] items-center rounded-control bg-brand px-4 text-sm font-bold text-brand-fg disabled:opacity-50">{saving ? 'Saving…' : 'Use as main flyer'}</button>
          <button type="button" onClick={() => { if (design?.key) supabase.rpc('discard_uploads', { p_paths: [design.key] }).then(() => {}, () => {}); setDesign(null) }} disabled={saving} className="inline-flex min-h-[44px] items-center rounded-control px-4 text-sm text-white/70 ring-1 ring-white/15" data-testid="designer-discard">Discard</button>
        </div>
      )} />
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <p className="px-1 text-xs text-gray-400">A design is only a preview until you tap “Use as main flyer”.</p>
    </div>
  )
}
