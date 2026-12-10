import assert from 'node:assert/strict'
import { signUpWithPassword } from './authCore.js'

// The confirmation email for a new account comes back to /signin?next=<page>, so signing up from the reserve page returns there.
const run = async (next) => {
  let called
  const client = { auth: { signUp: async (a) => { called = a; return { data: { user: { identities: [{}] }, session: null } } } } }
  await signUpWithPassword(client, 'new@example.com', 'Secret12', 'https://preview.example/', next)
  return called.options.emailRedirectTo
}
assert.equal(await run(undefined), 'https://preview.example/signin', 'unchanged when there is no page to return to')
assert.equal(await run('/reserve/abc'), 'https://preview.example/signin?next=%2Freserve%2Fabc')
assert.equal(await run('https://evil.example/'), 'https://preview.example/signin?next=%2F', 'only same-site paths')
console.log('signup next tests passed')
