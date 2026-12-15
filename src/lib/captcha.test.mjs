import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  captchaEnabled, captchaOptions, friendlyAuthError, CAPTCHA_WAIT, CAPTCHA_LOAD_FAILED,
  signInWithPassword, signUpWithPassword, requestPasswordReset,
} from './authCore.js'
import { loadTurnstile, TURNSTILE_SCRIPT } from './captcha.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (f) => readFileSync(join(root, f), 'utf8')

// the site key switch: unset / blank = no widget and no token
assert.equal(captchaEnabled(undefined), false)
assert.equal(captchaEnabled(''), false)
assert.equal(captchaEnabled('   '), false)
assert.equal(captchaEnabled('short'), false)
assert.equal(captchaEnabled('0x4AAAAAAABkMYinukE8nzYS'), true)
assert.deepEqual(captchaOptions(''), {})
assert.deepEqual(captchaOptions(undefined), {})
assert.deepEqual(captchaOptions('tok'), { captchaToken: 'tok' })

const client = (calls) => ({ auth: {
  signInWithPassword: async (a) => { calls.in = a; return {} },
  signUp: async (a) => { calls.up = a; return { data: { user: { identities: [{}] }, session: null } } },
  resetPasswordForEmail: async (e, o) => { calls.reset = { e, o }; return {} },
} })

// the token reaches every supabase-js auth call as options.captchaToken
{
  const c = {}
  await signInWithPassword(client(c), 'a@b.co', 'secret1', 'T1')
  assert.deepEqual(c.in, { email: 'a@b.co', password: 'secret1', options: { captchaToken: 'T1' } })
  await signUpWithPassword(client(c), 'a@b.co', 'Secret12', 'https://x.app', undefined, 'T2')
  assert.equal(c.up.options.captchaToken, 'T2'); assert.equal(c.up.options.emailRedirectTo, 'https://x.app/signin')
  await requestPasswordReset(client(c), 'a@b.co', 'https://x.app', 'T3')
  assert.deepEqual(c.reset, { e: 'a@b.co', o: { redirectTo: 'https://x.app/reset-password', captchaToken: 'T3' } })
}
// no site key = no token = the calls are exactly what they were before
{
  const c = {}
  await signInWithPassword(client(c), 'a@b.co', 'secret1')
  assert.deepEqual(c.in, { email: 'a@b.co', password: 'secret1' })
  await signUpWithPassword(client(c), 'a@b.co', 'Secret12', 'https://x.app')
  assert.equal('captchaToken' in c.up.options, false)
  assert.equal('data' in c.up.options, false, 'no marketing choice = nothing extra is sent')
  await signUpWithPassword(client(c), 'a@b.co', 'Secret12', 'https://x.app', undefined, undefined, false)
  assert.equal('data' in c.up.options, false, 'unticked = nothing stored')
  await signUpWithPassword(client(c), 'a@b.co', 'Secret12', 'https://x.app', undefined, undefined, true)
  assert.equal(c.up.options.data.marketing_opt_in, true, 'ticked = kept on the account until the first session saves it')
  await requestPasswordReset(client(c), 'a@b.co', 'https://x.app')
  assert.deepEqual(c.reset.o, { redirectTo: 'https://x.app/reset-password' })
}
assert.match(friendlyAuthError({ message: 'captcha protection: request disallowed (timeout-or-duplicate)' }), /human check/)
assert.match(friendlyAuthError({ message: 'captcha verification process failed' }), /human check/)
assert.match(CAPTCHA_WAIT, /human/); assert.match(CAPTCHA_LOAD_FAILED, /ad blocker/)

// the form: widget only with a key, token sent on all three actions, fresh widget after a failure, new widget per mode
const panel = read('src/components/SignInPanel.jsx')
assert.match(panel, /captchaEnabled\(TURNSTILE_SITE_KEY\)/)
assert.match(panel, /\{captchaOn && <Captcha key=\{mode\}/)
assert.match(panel, /auth\.signInWithPassword\(email, password, captchaToken \|\| undefined\)/)
assert.match(panel, /auth\.signUp\(email, password, next !== '\/' \? next : undefined, captchaToken \|\| undefined, marketing\)/)
assert.match(panel, /auth\.resetPassword\(email, captchaToken \|\| undefined\)/)
assert.match(panel, /catch \(err\) \{\s*setError\(err\.message\)\s*freshCaptcha\(\)/, 'a failed attempt resets the widget')
assert.match(panel, /if \(captchaOn && !captchaToken\) return setError\(CAPTCHA_WAIT\)/)
const widget = read('src/components/Captcha.jsx')
assert.match(widget, /import\.meta\.env\.VITE_TURNSTILE_SITE_KEY/)
assert.match(widget, /turnstile\?\.reset\(wid\.current\)/)
assert.match(widget, /'expired-callback'/)
const ctx = read('src/lib/auth.jsx')
for (const m of ['signInWithPassword(email, password, captchaToken)', 'signUp(email, password, next, captchaToken, marketing)', 'resetPassword(email, captchaToken)']) assert.ok(ctx.includes(m), m)
// the new-password page (updateUser) and OAuth need no token; no other form calls sign-up / sign-in / reset
for (const f of ['src/pages/ResetPassword.jsx', 'src/pages/SignIn.jsx']) assert.doesNotMatch(read(f), /signInWithPassword|signUp\(|resetPassword\(/)

// the loader adds the script once, only when asked, and fails cleanly when it is blocked
{
  const added = []
  const win = { document: { createElement: () => ({ remove() {} }), head: { appendChild: (s) => { added.push(s) } } } }
  const p = loadTurnstile(win); const p2 = loadTurnstile(win)
  assert.equal(added.length, 1); assert.equal(added[0].src, TURNSTILE_SCRIPT)
  win.turnstile = { render() {} }; added[0].onload()
  assert.equal(await p, win.turnstile); assert.equal(await p2, win.turnstile)
  assert.equal(await loadTurnstile(win), win.turnstile, 'already loaded: no second script'); assert.equal(added.length, 1)
}
console.log('captcha.test.mjs ok')
