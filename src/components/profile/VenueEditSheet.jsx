// "Edit venue page" (user profiles phase 2): the venue's managers and admins. Same fields and rules as the claim form (VenueFields).
import { useState } from 'react'
import FloatSheet from '../FloatSheet'
import VenueFields from './VenueFields'
import { updateVenue } from '../../lib/accountApi'
import { VENUE_COPY, venueForm, venueProblems } from '../../lib/account'
import { profileErrorCode, profileErrorText } from '../../lib/profile'

export default function VenueEditSheet({ venue, onClose, onSaved }) {
  const [form, setForm] = useState(() => venueForm(venue))
  const [problems, setProblems] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    const p = venueProblems(form); setProblems(p)
    if (Object.keys(p).length) return setError('Check the fields marked in red.')
    setBusy(true); setError('')
    try { const v = await updateVenue(venue.venue_id, form); onSaved?.(v); onClose() }
    catch (err) {
      const c = profileErrorCode(err) || err?.code
      if (c && c.startsWith('venue_')) setProblems({ [c === 'venue_ig' ? 'instagram' : c.replace('venue_', '')]: c })
      setError(VENUE_COPY[c] || profileErrorText(err))
    } finally { setBusy(false) }
  }
  return (
    <FloatSheet label="Edit venue page" onClose={onClose} testid="venue-edit-sheet">
      <form onSubmit={save} className="space-y-3 p-4" noValidate>
        <h2 className="text-lg font-semibold">Edit venue page</h2>
        <VenueFields form={form} onChange={f => { setForm(f); if (Object.keys(problems).length) setProblems(venueProblems(f)) }} problems={problems} idPrefix="venue-edit" />
        {form.name.trim() && venue?.name && form.name.trim() !== venue.name && <p className="text-[12px] text-gray-400">The old name stays searchable, so events listed under it still find the venue.</p>}
        {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="min-h-[48px] flex-1 rounded-control bg-raised font-semibold">Cancel</button>
          <button type="submit" disabled={busy} className="min-h-[48px] flex-1 rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60" data-testid="venue-save">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </FloatSheet>
  )
}
