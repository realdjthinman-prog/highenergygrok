import assert from 'node:assert/strict'
import fs from 'node:fs'
import middleware from '../../middleware.js'

const id = '552742ab-024b-4184-9423-0a79ceb35ddf'
const read = p => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8')
for (const ua of ['Mozilla/5.0 (iPhone)', 'facebookexternalhit/1.1']) {
  for (const [from, to] of [
    ['/event/' + id, '/e/' + id],
    ['/event/' + id + '/?reserve=1&utm_source=email', '/e/' + id + '?reserve=1&utm_source=email'],
    ['/event/' + id + '/birthday?src=qr', '/e/' + id + '/birthday?src=qr'],
  ]) {
    const res = await middleware(new Request('https://highenergy.app' + from, { headers: { 'user-agent': ua } }))
    assert.equal(res.status, 302)
    assert.equal(res.headers.get('location'), 'https://highenergy.app' + to)
  }
}
const app = read('src/App.jsx')
assert.ok(app.includes('path="/event/:id"'))
assert.ok(app.includes('location.search + location.hash'))
assert.ok(!read('api/_lib/dailyReport.js').includes("'/event/'"))
for (const p of ['src/components/BuyPill.jsx', 'src/components/EventSwiper.jsx', 'src/pages/EventPage.jsx']) {
  assert.ok(!read(p).includes('Buy tickets'), p + ' keeps Reserve')
  assert.ok(read(p).includes('Reserve'), p)
}
assert.ok(read('src/components/tix/TierPickerSheet.jsx').includes('data-testid="picker-reserve"'))
assert.ok(read('src/components/tix/TierPickerSheet.jsx').includes('data-testid="picker-pay"'))
console.log('eventRouteAlias tests passed')
