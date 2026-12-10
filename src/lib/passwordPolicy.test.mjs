import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PASSWORD_MIN_LENGTH, PASSWORD_RULES, PASSWORD_HINT,
  passwordChecks, passwordMeetsRules, passwordProblem, joinWords,
} from './passwordPolicy.js'
import {
  MIN_PASSWORD_LENGTH, friendlyAuthError, isWeakPasswordError, weakPasswordMessage,
  signUpWithPassword, updatePassword, signInWithPassword, passwordFieldProps,
} from './authCore.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (p) => readFileSync(join(root, p), 'utf8')

// ---- rules ----
assert.equal(PASSWORD_MIN_LENGTH, 8)
assert.equal(MIN_PASSWORD_LENGTH, 8)
assert.deepEqual(PASSWORD_RULES.map((r) => r.id), ['length', 'lower', 'upper', 'digit'])

const ok = (p) => Object.fromEntries(passwordChecks(p).map((c) => [c.id, c.ok]))
assert.deepEqual(ok(''), { length: false, lower: false, upper: false, digit: false })
assert.deepEqual(ok('abcdefg1'), { length: true, lower: true, upper: false, digit: true })
assert.deepEqual(ok('ABCDEFG1'), { length: true, lower: false, upper: true, digit: true })
assert.deepEqual(ok('Abcdefgh'), { length: true, lower: true, upper: true, digit: false })
assert.deepEqual(ok('Abc123'), { length: false, lower: true, upper: true, digit: true })
assert.deepEqual(ok('Abcdefg1'), { length: true, lower: true, upper: true, digit: true })
assert.equal(passwordMeetsRules('Abcdefg1'), true)
assert.equal(passwordMeetsRules('abcdefg1'), false)
assert.equal(passwordMeetsRules('Abcdefg!'), false)
assert.equal(passwordMeetsRules(null), false)
assert.equal(passwordMeetsRules(undefined), false)

assert.equal(passwordProblem('Abcdefg1'), '')
assert.equal(passwordProblem(''), 'Your password needs at least 8 characters, a lowercase letter, an uppercase letter and a number.')
assert.equal(passwordProblem('abcdefgh'), 'Your password needs an uppercase letter and a number.')
assert.equal(passwordProblem('ABCDEFG1'), 'Your password needs a lowercase letter.')
assert.equal(joinWords(['a']), 'a')
assert.equal(joinWords(['a', 'b']), 'a and b')
assert.equal(joinWords(['a', 'b', 'c']), 'a, b and c')
assert.match(PASSWORD_HINT, /at least 8 characters, with a lowercase letter, an uppercase letter and a number/)

// new-password fields carry minLength 8; sign-in (current password) does not, so older shorter passwords still work
assert.equal(passwordFieldProps('new').minLength, 8)
assert.equal('minLength' in passwordFieldProps('current'), false)

// ---- server-side fallback: weak_password / AuthWeakPasswordError ----
const weak = (reasons, message = 'Password is known to be weak and easy to guess, please choose a different one.') =>
  Object.assign(new Error(message), { name: 'AuthWeakPasswordError', code: 'weak_password', status: 422, reasons })

assert.equal(isWeakPasswordError(weak(['length'])), true)
assert.equal(isWeakPasswordError({ code: 'weak_password' }), true)
assert.equal(isWeakPasswordError({ message: 'Invalid login credentials' }), false)
assert.equal(isWeakPasswordError(null), false)

assert.equal(friendlyAuthError(weak(['length'])), 'Your password needs at least 8 characters.')
assert.equal(friendlyAuthError(weak(['characters'])), 'Your password needs a lowercase letter, an uppercase letter and a number.')
assert.equal(friendlyAuthError(weak(['length', 'characters'])), 'Your password needs at least 8 characters and a lowercase letter, an uppercase letter and a number.')
assert.equal(friendlyAuthError(weak(['pwned'], 'Password is known to be weak')), 'That password has appeared in a data breach. Choose a different one.')
assert.equal(friendlyAuthError(weak(['length', 'pwned'])), 'Your password needs at least 8 characters. That password has appeared in a data breach. Choose a different one.')
// no reasons array: read the server message
assert.equal(
  weakPasswordMessage({ code: 'weak_password', message: 'Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789.' }),
  'Your password needs a lowercase letter, an uppercase letter and a number.',
)
assert.equal(weakPasswordMessage({ code: 'weak_password', message: 'Password should be at least 10 characters.' }), 'Your password needs at least 10 characters.')
assert.equal(weakPasswordMessage({ code: 'weak_password', message: '' }), `That password doesn’t meet the requirements. ${PASSWORD_HINT}`)

// ---- other common sign-up errors, by code and by message ----
assert.match(friendlyAuthError({ code: 'user_already_exists', message: 'User already registered' }), /already exists/)
assert.match(friendlyAuthError({ code: 'email_exists', message: 'x' }), /already exists/)
assert.match(friendlyAuthError({ message: 'User already registered' }), /already exists/)
assert.match(friendlyAuthError({ code: 'email_address_invalid', message: 'Unable to validate email address: invalid format' }), /doesn’t look right/)
assert.match(friendlyAuthError({ code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' }), /Too many tries/)
assert.match(friendlyAuthError({ code: 'over_request_rate_limit', message: 'Request rate limit reached' }), /Too many tries/)
assert.match(friendlyAuthError({ message: 'For security purposes, you can only request this after 51 seconds.' }), /Too many tries/)
assert.match(friendlyAuthError({ code: 'signup_disabled', message: 'Signups not allowed for this instance' }), /switched off/)
assert.match(friendlyAuthError({ message: 'Failed to fetch' }), /couldn’t reach the server/)
// never raw objects
assert.equal(friendlyAuthError({}), 'Something went wrong. Please try again.')
assert.equal(friendlyAuthError({ message: { nested: true } }), 'Something went wrong. Please try again.')
assert.equal(friendlyAuthError('{"error":"x"}'), 'Something went wrong. Please try again.')
assert.equal(friendlyAuthError(undefined), 'Something went wrong. Please try again.')
assert.equal(friendlyAuthError({ message: 'Some new plain sentence.' }), 'Some new plain sentence.')

// ---- wrappers: client rules first, then server fallback mapped ----
function mockClient(auth = {}) {
  return { auth: { signInWithPassword: async () => ({}), signUp: async () => ({ data: { session: { user: {} }, user: { identities: [{}] } } }), resetPasswordForEmail: async () => ({}), updateUser: async () => ({}), ...auth } }
}
let serverCalled = false
await assert.rejects(
  () => signUpWithPassword(mockClient({ signUp: async () => { serverCalled = true; return {} } }), 'a@b.co', 'abcdefg1', 'https://x'),
  /Your password needs an uppercase letter\./,
)
assert.equal(serverCalled, false, 'client check stops a weak password before it reaches Supabase')

await assert.rejects(
  () => signUpWithPassword(mockClient({ signUp: async () => ({ error: weak(['characters']) }) }), 'a@b.co', 'Abcdefg1', 'https://x'),
  (e) => e.message === 'Your password needs a lowercase letter, an uppercase letter and a number.',
)
await assert.rejects(
  () => updatePassword(mockClient({ updateUser: async () => ({ error: weak(['length', 'pwned']) }) }), 'Abcdefg1'),
  /needs at least 8 characters\. That password has appeared in a data breach/,
)
await assert.rejects(() => updatePassword(mockClient(), 'abcdefg1'), /needs an uppercase letter\.$/)
// sign-in does not apply the new-password rules
{
  let called
  await signInWithPassword(mockClient({ signInWithPassword: async (a) => { called = a; return {} } }), 'a@b.co', 'old')
  assert.equal(called.password, 'old')
}
// email confirmation on: sign-up returns no session
{
  const r = await signUpWithPassword(mockClient({ signUp: async () => ({ data: { user: { identities: [{}] }, session: null } }) }), 'a@b.co', 'Abcdefg1', 'https://x')
  assert.equal(r.needsEmailConfirm, true)
}

// ---- UI wiring ----
const panel = read('src/components/SignInPanel.jsx')
const reset = read('src/pages/ResetPassword.jsx')
const checklist = read('src/components/PasswordChecklist.jsx')
assert.match(panel, /mode === 'signup' && <PasswordChecklist password=\{password\}/)
assert.match(panel, /disabled=\{busy \|\| \(mode === 'signup' && !passwordMeetsRules\(password\)\)\}/)
assert.match(panel, /needsEmailConfirm/)
assert.match(reset, /<PasswordChecklist password=\{password\}/)
assert.match(reset, /disabled=\{busy \|\| !passwordMeetsRules\(password\)\}/)
assert.match(checklist, /aria-live="polite"/)

console.log('passwordPolicy tests ok')
