// The venue fields, shared by "Claim your venue" (a venue that isn't listed yet) and "Edit venue page": the same fields, labels and rules
// (account.js venueProblems mirrors he_venue_clean in the database), so editing always matches creating.
import { fieldCls } from './ProfileFields'
import { VENUE_BIO_MAX, VENUE_COPY } from '../../lib/account'

const ROWS = [
  ['name', 'Venue name', 'Spot Lounge', { autoComplete: 'organization', maxLength: 80 }],
  ['address', 'Street address', '100 Woodward Ave', { autoComplete: 'street-address', maxLength: 200 }],
]
export default function VenueFields({ form, onChange, problems = {}, idPrefix = 'venue' }) {
  const set = (k) => (e) => onChange({ ...form, [k]: e.target.value })
  const err = (k) => problems[k] && <p className="text-[12px] text-red-400" id={idPrefix + '-' + k + '-err'}>{VENUE_COPY[problems[k]]}</p>
  const input = (k, label, ph, extra = {}) => (
    <div className="space-y-1" key={k}>
      <label className="block text-sm text-gray-300" htmlFor={idPrefix + '-' + k}>{label}</label>
      <input id={idPrefix + '-' + k} value={form[k] || ''} onChange={set(k)} placeholder={ph} className={fieldCls + (problems[k] ? ' ring-red-400/70' : '')}
        aria-invalid={!!problems[k]} aria-describedby={problems[k] ? idPrefix + '-' + k + '-err' : undefined} data-testid={idPrefix + '-' + k} {...extra} />
      {err(k)}
    </div>
  )
  return (
    <div className="space-y-3" data-testid={idPrefix + '-fields'}>
      {ROWS.map(([k, l, ph, x]) => input(k, l, ph, x))}
      <div className="grid grid-cols-[1fr_5.5rem_6.5rem] gap-2">
        {input('city', 'City', 'Detroit', { autoComplete: 'address-level2', maxLength: 80 })}
        {input('state', 'State', 'MI', { autoComplete: 'address-level1', maxLength: 40 })}
        {input('zip', 'ZIP', '48226', { autoComplete: 'postal-code', inputMode: 'numeric', maxLength: 10 })}
      </div>
      {input('phone', 'Phone (optional)', '(313) 555-0100', { type: 'tel', autoComplete: 'tel', maxLength: 24 })}
      {input('website', 'Website (optional)', 'spotlounge.com', { type: 'url', inputMode: 'url', autoCapitalize: 'none', maxLength: 200 })}
      {input('instagram', 'Instagram (optional)', '@spotlounge', { autoCapitalize: 'none', autoComplete: 'off', maxLength: 60 })}
      <div className="space-y-1">
        <label className="block text-sm text-gray-300" htmlFor={idPrefix + '-bio'}>About (optional)</label>
        <textarea id={idPrefix + '-bio'} value={form.bio || ''} onChange={e => onChange({ ...form, bio: e.target.value.slice(0, VENUE_BIO_MAX + 20) })} rows={3}
          className={fieldCls + ' py-2'} placeholder="What nights you host, dress code, parking" data-testid={idPrefix + '-bio'} />
        <p className="text-right text-[11px] text-gray-500">{(form.bio || '').length}/{VENUE_BIO_MAX}</p>
        {err('bio')}
      </div>
    </div>
  )
}
