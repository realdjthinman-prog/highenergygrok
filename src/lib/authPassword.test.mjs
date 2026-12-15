import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MIN_PASSWORD_LENGTH,
  emailFieldProps, passwordFieldProps,
  friendlyAuthError, passwordResetRedirectUrl, authRedirectUrl,
  signInWithPassword, signUpWithPassword, requestPasswordReset, updatePassword,
  recoveryReady,
} from './authCore.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const signInSrc = readFileSync(join(root, 'src/components/SignInPanel.jsx'), 'utf8')
const resetSrc = readFileSync(join(root, 'src/pages/ResetPassword.jsx'), 'utf8')
const supabaseSrc = readFileSync(join(root, 'src/lib/supabase.js'), 'utf8')

assert.equal(MIN_PASSWORD_LENGTH, 8) // matches Supabase Auth: min 8, lower + upper + digit

assert.deepEqual(emailFieldProps, {
  id: 'email', name: 'email', type: 'email', autoComplete: 'username', inputMode: 'email',
})
assert.deepEqual(passwordFieldProps('current'), {
  id: 'password', name: 'password', type: 'password', autoComplete: 'current-password',
})
assert.deepEqual(passwordFieldProps('new'), {
  id: 'password', name: 'password', type: 'password', autoComplete: 'new-password', minLength: 8,
})

// Sign-in form uses the password-manager attributes and signInWithPassword.
assert.match(signInSrc, /emailFieldProps/)
assert.match(signInSrc, /passwordKind = mode === 'signup' \? 'new' : 'current'/)
assert.match(signInSrc, /passwordFieldProps\(passwordKind\)/)
assert.match(signInSrc, /auth\.signInWithPassword/)
assert.match(signInSrc, /auth\.signUp/)
assert.match(signInSrc, /auth\.resetPassword/)
assert.match(signInSrc, /Forgot password\?/)
assert.match(signInSrc, /Create an account/)
assert.match(signInSrc, /type="submit"/)
assert.doesNotMatch(signInSrc, /Email me a sign-in link/)
assert.match(signInSrc, /<SocialSignIn /) // Google / Facebook / Apple / X buttons: read at runtime from Supabase, see socialAuth.test.mjs
assert.equal(passwordResetRedirectUrl('https://highenergygrok.vercel.app/'), 'https://highenergygrok.vercel.app/reset-password')

// Recovery page uses new-password and updatePassword.
assert.match(resetSrc, /passwordFieldProps\('new'\)/)
assert.match(resetSrc, /auth\.updatePassword/)
assert.match(resetSrc, /PASSWORD_RECOVERY|recoveryReady/)

// Session is persisted in the browser.
assert.match(supabaseSrc, /persistSession:\s*true/)
assert.match(supabaseSrc, /autoRefreshToken:\s*true/)
assert.match(supabaseSrc, /detectSessionInUrl:\s*true/)

assert.equal(friendlyAuthError({ message: 'Invalid login credentials' }), 'Wrong email or password.')
assert.match(friendlyAuthError({ message: 'Email not confirmed' }), /confirm/i)
assert.match(friendlyAuthError({ message: 'User already registered' }), /already exists/i)
assert.match(friendlyAuthError({ message: 'Password should be at least 6 characters' }), /doesn’t meet the requirements/)
assert.equal(authRedirectUrl('https://example.com', '/profile'), 'https://example.com/signin?next=%2Fprofile')

assert.equal(recoveryReady({ hashError: 'expired' }), 'error')
assert.equal(recoveryReady({ event: 'PASSWORD_RECOVERY', session: { user: {} } }), 'ready')
assert.equal(recoveryReady({ session: { user: {} } }), 'ready')
assert.equal(recoveryReady({}), 'waiting')

function mockClient(auth = {}) {
  return { auth: { signInWithPassword: async () => ({}), signUp: async () => ({ data: { session: { user: {} }, user: { identities: [{}] } } }), resetPasswordForEmail: async () => ({}), updateUser: async () => ({}), ...auth } }
}

{
  let called
  const client = mockClient({
    signInWithPassword: async (args) => { called = args; return { error: null } },
  })
  await signInWithPassword(client, '  admin@example.com ', 'secret1')
  assert.deepEqual(called, { email: 'admin@example.com', password: 'secret1' })
}

await assert.rejects(() => signInWithPassword(mockClient(), 'not-an-email', 'x'), /email/i)
await assert.rejects(() => signInWithPassword(mockClient(), 'a@b.co', ''), /password/i)
await assert.rejects(
  () => signInWithPassword(mockClient({ signInWithPassword: async () => ({ error: { message: 'Invalid login credentials' } }) }), 'a@b.co', 'nope'),
  /Wrong email or password/,
)
await assert.rejects(
  () => signInWithPassword(mockClient({ signInWithPassword: async () => ({ error: { message: 'Email not confirmed' } }) }), 'a@b.co', 'nope'),
  /confirm/i,
)

{
  let called
  const client = mockClient({
    signUp: async (args) => { called = args; return { data: { user: { identities: [{}] }, session: null } } },
  })
  const result = await signUpWithPassword(client, 'new@example.com', 'Secret12', 'https://preview.example/')
  assert.equal(result.needsEmailConfirm, true)
  assert.equal(called.email, 'new@example.com')
  assert.equal(called.password, 'Secret12')
  assert.equal(called.options.emailRedirectTo, 'https://preview.example/signin')
}
await assert.rejects(() => signUpWithPassword(mockClient(), 'a@b.co', '123'), /needs at least 8 characters, a lowercase letter and an uppercase letter/)
await assert.rejects(
  () => signUpWithPassword(mockClient({ signUp: async () => ({ data: { user: { identities: [] }, session: null } }) }), 'a@b.co', 'Secret12', 'https://x'),
  /already exists/,
)

{
  let called
  const client = mockClient({
    resetPasswordForEmail: async (email, opts) => { called = { email, opts }; return {} },
  })
  await requestPasswordReset(client, 'a@b.co', 'https://highenergygrok-git-feat-r2-media-team.vercel.app')
  assert.deepEqual(called, {
    email: 'a@b.co',
    opts: { redirectTo: 'https://highenergygrok-git-feat-r2-media-team.vercel.app/reset-password' },
  })
}

{
  let called
  await updatePassword(mockClient({ updateUser: async (args) => { called = args; return {} } }), 'NewSecret1')
  assert.deepEqual(called, { password: 'NewSecret1' })
}
await assert.rejects(() => updatePassword(mockClient(), 'short'), /needs at least 8 characters, an uppercase letter and a number/)

console.log('authPassword.test.mjs ok')
