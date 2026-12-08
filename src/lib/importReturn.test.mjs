import assert from 'node:assert/strict'
import { captureReturn, clearStash, hasReturn, readStash, returnBanner, stripReturnParams, RETURN_STASH_KEY } from './importReturn.js'

const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) } }
let n = 0
const t = (name, fn) => { fn(); n++; console.log('ok', name) }

t('URL return is captured and stashed before the URL is cleaned', () => {
  const s = mem()
  const r = captureReturn('?connected=2&importMock=1', s)
  assert.equal(r.connected, 2); assert.equal(r.fromUrl, true)
  assert.ok(s.getItem(RETURN_STASH_KEY))
})

t('remount after the URL was cleaned still finds the stashed return', () => {
  const s = mem()
  captureReturn('?connected=1', s)
  const again = captureReturn('', s) // URL already cleaned, component mounted again
  assert.equal(again.connected, 1); assert.equal(again.fromUrl, false)
})

t('error and account_taken survive a remount and map to a banner', () => {
  const s = mem()
  captureReturn('?error=access_denied', s)
  assert.equal(returnBanner(captureReturn('', s)), 'access_denied')
  const s2 = mem()
  captureReturn('?connected=1&skipped=account_taken', s2)
  assert.equal(returnBanner(captureReturn('', s2)), 'account_taken')
})

t('a new URL return replaces an older stash', () => {
  const s = mem()
  captureReturn('?error=meta_error', s)
  const r = captureReturn('?connected=3', s)
  assert.equal(r.connected, 3); assert.equal(r.error, '')
  assert.equal(readStash(s).connected, 3)
})

t('clearing the stash ends it', () => {
  const s = mem()
  captureReturn('?connected=1', s)
  clearStash(s)
  assert.equal(hasReturn(captureReturn('', s)), false)
})

t('a stale stash (older than 10 minutes) is ignored and removed', () => {
  const s = mem()
  captureReturn('?connected=1', s, 1000)
  assert.equal(readStash(s, 1000 + 9 * 60 * 1000).connected, 1)
  assert.equal(readStash(s, 1000 + 11 * 60 * 1000), null)
  assert.equal(s.getItem(RETURN_STASH_KEY), null)
})

t('no return anywhere gives an empty result', () => {
  const r = captureReturn('?tab=drafted', mem())
  assert.deepEqual([r.connected, r.error, r.skipped.length], [0, '', 0])
})

t('junk in storage is ignored', () => {
  const s = mem()
  s.setItem(RETURN_STASH_KEY, '{not json')
  assert.equal(readStash(s), null)
})

t('stripReturnParams keeps other params', () => {
  assert.equal(stripReturnParams('?connected=1&error=x&skipped=y&importMock=1&tab=new').toString(), 'importMock=1&tab=new')
})

console.log(`importReturn: ${n} tests passed`)
