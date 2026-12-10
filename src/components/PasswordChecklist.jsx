import { passwordChecks } from '../lib/passwordPolicy'

// Live checklist of the new-password rules (sign-up and reset-password). Updates as the user types.
export default function PasswordChecklist({ password, id }) {
  const checks = passwordChecks(password)
  const met = checks.filter((c) => c.ok).length
  return (
    <div className="mt-1" data-testid="password-checklist">
      <ul id={id} className="space-y-0.5 text-sm" aria-label="Password requirements">
        {checks.map((c) => (
          <li key={c.id} className={`flex items-center gap-2 ${c.ok ? 'text-brand' : 'text-gray-400'}`} data-ok={c.ok ? 'true' : 'false'}>
            <span aria-hidden="true" className="inline-block w-4 text-center">{c.ok ? '✓' : '○'}</span>
            <span>{c.label}</span>
            <span className="sr-only">{c.ok ? '(met)' : '(not met yet)'}</span>
          </li>
        ))}
      </ul>
      <span className="sr-only" aria-live="polite">{met} of {checks.length} password requirements met</span>
    </div>
  )
}
