// One place for the password rules, shared by the sign-up form, the reset-password page and the Supabase wrappers.
// Must match the Supabase dashboard: Authentication -> Sign In / Providers -> Email ->
//   Minimum password length 8, Password requirements "Lowercase, uppercase letters and digits".

export const PASSWORD_MIN_LENGTH = 8

export const PASSWORD_RULES = [
  { id: 'length', label: `At least ${PASSWORD_MIN_LENGTH} characters`, short: `at least ${PASSWORD_MIN_LENGTH} characters`, test: (p) => p.length >= PASSWORD_MIN_LENGTH },
  { id: 'lower', label: 'A lowercase letter', short: 'a lowercase letter', test: (p) => /[a-z]/.test(p) },
  { id: 'upper', label: 'An uppercase letter', short: 'an uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { id: 'digit', label: 'A number', short: 'a number', test: (p) => /[0-9]/.test(p) },
]

export const PASSWORD_HINT = `Use at least ${PASSWORD_MIN_LENGTH} characters, with a lowercase letter, an uppercase letter and a number.`

// [{ id, label, ok }] for the live checklist.
export function passwordChecks(password) {
  const p = String(password ?? '')
  return PASSWORD_RULES.map(({ id, label, test }) => ({ id, label, ok: test(p) }))
}

export const passwordMeetsRules = (password) => passwordChecks(password).every((c) => c.ok)

// "a, b and c"
export function joinWords(list) {
  const a = list.filter(Boolean)
  if (a.length <= 1) return a[0] || ''
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`
}

// Client-side message for a password that breaks the rules ('' when it passes).
export function passwordProblem(password) {
  const missing = PASSWORD_RULES.filter((r) => !r.test(String(password ?? ''))).map((r) => r.short)
  return missing.length ? `Your password needs ${joinWords(missing)}.` : ''
}
