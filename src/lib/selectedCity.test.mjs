import assert from 'node:assert/strict'

const KEY = 'he_landing_city_v1'

function memoryStorage(initial = {}, fail = false) {
  const m = new Map(Object.entries(initial))
  return {
    getItem(k) { return m.has(k) ? m.get(k) : null },
    setItem(k, v) { if (fail) throw new Error('blocked'); m.set(k, String(v)) },
    removeItem(k) { m.delete(k) },
  }
}

function fakeWindow({ local = {}, session = {}, url = '/', blocked = false } = {}) {
  const target = new EventTarget()
  const w = {
    localStorage: memoryStorage(local, blocked),
    sessionStorage: memoryStorage(session),
    location: new URL(url, 'https://highenergy.app'),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    replacements: 0,
  }
  w.history = {
    state: { key: 'entry' },
    replaceState(state, _, next) {
      w.replacements++
      w.history.state = state
      w.location = new URL(next, 'https://highenergy.app')
    },
  }
  return w
}

function storageEvent(w, newValue, key = KEY, area = w.localStorage) {
  const e = new Event('storage')
  Object.assign(e, { key, newValue, storageArea: area })
  w.dispatchEvent(e)
}

const leamington = {
  id: 'g1', title: 'Party', event_date: '2027-01-23', start_time: '22:00',
  venue: 'Hall', venue_address: '100 Main St, Leamington, ON', status: 'active',
}

const { parseCityParam, cityResolver, matchesCity } = await import('./categoryLanding.js')
const { createCityStore, CITY_STORAGE_KEY } = await import('./selectedCityStore.js')
const tick = () => new Promise(r => setTimeout(r, 0))

assert.equal(CITY_STORAGE_KEY, KEY)

// Parameter parsing
for (const [input, expected] of [
  ['chicago', 'Chicago'], ['Chicago', 'Chicago'], [' CHICAGO ', 'Chicago'],
  ['detroit', 'Detroit'], ['all', 'all'], ['ALL', 'all'], ['all-cities', 'all'],
  ['new-york', 'New York'], ['New York', 'New York'], ['chicago, IL', 'Chicago'],
  ['toledo', 'Detroit'], ['farmington-hills', 'Detroit'], ['Farmington Hills', 'Detroit'],
  ['redford-twp', 'Detroit'], ['upper-darby', 'Philadelphia'],
  ['atlantis', null], ['', null], ['   ', null], [null, null],
  ['__proto__', null], ['chicago, Nowhere', null],
]) assert.equal(parseCityParam(input), expected, String(input))
assert.equal(parseCityParam('grandville'), 'Grand Rapids')
assert.equal(parseCityParam('grandville', ['Grandville']), 'Grand Rapids')
assert.equal(parseCityParam('leamington'), null)
assert.equal(parseCityParam('leamington', ['Leamington']), 'Leamington')

const events = [
  { id: 'd', title: 'D', venue_address: '1 Main St, Detroit, MI 48201' },
  { id: 't', title: 'T', venue_address: '1 Main St, Toledo, OH 43604' },
  { id: 'f', title: 'F', venue_address: '1 Main St, Farmington Hills, MI 48331' },
  { id: 'r', title: 'R', venue_address: '1 Main St, Redford Township, MI 48239' },
  { id: 'c', title: 'C', venue_address: '1 Main St, Chicago, IL 60601' },
]
const resolve = cityResolver(events)
const ids = city => events.filter(e => matchesCity(e, city, resolve)).map(e => e.id)
assert.deepEqual(ids('Detroit'), ['d', 't', 'f', 'r'])
assert.deepEqual(ids('Chicago'), ['c'])
assert.deepEqual(ids('all'), ['d', 't', 'f', 'r', 'c'])

// Default, then apply and remove the URL parameter
{
  const w = fakeWindow({ url: '/calendar?city=chicago&utm_source=post#day' })
  const s = createCityStore(() => w, async () => [leamington])
  assert.equal(s.getSnapshot(), 'Detroit')
  assert.equal(w.localStorage.getItem(KEY), null)
  assert.equal(s.consumeUrl(), '?utm_source=post')
  assert.equal(s.getSnapshot(), 'Chicago')
  assert.equal(w.localStorage.getItem(KEY), 'Chicago')
  assert.equal(w.location.pathname + w.location.search + w.location.hash, '/calendar?utm_source=post#day')
  assert.deepEqual(w.history.state, { key: 'entry' })
  assert.equal(s.consumeUrl(), null)
  assert.equal(createCityStore(() => w).getSnapshot(), 'Chicago')

  w.location = new URL('https://highenergy.app/?city=atlantis')
  s.consumeUrl()
  await tick()
  assert.equal(s.getSnapshot(), 'Chicago')
  assert.equal(w.localStorage.getItem(KEY), 'Chicago')

  s.consumeUrl('?city=leamington')
  await tick()
  assert.equal(s.getSnapshot(), 'Leamington')

  s.consumeUrl('?city=all')
  assert.equal(s.getSnapshot(), 'all')
}

// A manual choice wins over a still-loading URL lookup
{
  const w = fakeWindow()
  let finish
  const s = createCityStore(() => w, () => new Promise(r => { finish = r }))
  s.consumeUrl('?city=leamington')
  await tick()
  s.set('Detroit')
  finish([leamington])
  await tick()
  assert.equal(s.getSnapshot(), 'Detroit')
}

// Existing session choice migrates; newest shared choice is not overwritten
{
  const w = fakeWindow({ session: { [KEY]: 'Chicago' } })
  assert.equal(createCityStore(() => w).getSnapshot(), 'Chicago')
  assert.equal(w.localStorage.getItem(KEY), 'Chicago')
  assert.equal(w.sessionStorage.getItem(KEY), null)

  const other = fakeWindow({ local: { [KEY]: 'all' }, session: { [KEY]: 'Chicago' } })
  assert.equal(createCityStore(() => other).getSnapshot(), 'all')
}

// Blocked storage still keeps the choice for the current page
{
  const w = fakeWindow({ blocked: true })
  const s = createCityStore(() => w)
  s.set('Chicago')
  assert.equal(s.getSnapshot(), 'Chicago')
  const off = s.subscribe(() => {})
  assert.equal(s.getSnapshot(), 'Chicago')
  off()
}

// Hook: two mounted consumers share updates, and other tabs sync through storage events.
process.env.NODE_ENV ||= 'development'
const React = (await import('react')).default
const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher
const w = fakeWindow()
globalThis.window = w
const { useSelectedCity } = await import('./useSelectedCity.js')

function mount() {
  const c = { city: null, set: null, renders: 0, off: null }
  const render = () => {
    const prev = internals.current
    internals.current = {
      useSyncExternalStore(subscribe, getSnapshot) {
        if (!c.off) c.off = subscribe(() => { c.renders++; render() })
        return getSnapshot()
      },
    }
    try { [c.city, c.set] = useSelectedCity() } finally { internals.current = prev }
  }
  render()
  return c
}
const landing = mount()
const calendar = mount()
assert.equal(landing.city, 'Detroit')
assert.equal(calendar.city, 'Detroit')
calendar.set('Chicago')
assert.equal(landing.city, 'Chicago')
assert.equal(calendar.city, 'Chicago')
landing.set('all')
assert.equal(calendar.city, 'all')

w.localStorage.setItem(KEY, 'Detroit')
storageEvent(w, 'Detroit')
assert.equal(landing.city, 'Detroit')
assert.equal(calendar.city, 'Detroit')

storageEvent(w, 'Chicago', 'another-key')
storageEvent(w, 'Chicago', KEY, w.sessionStorage)
assert.equal(landing.city, 'Detroit')

w.localStorage.removeItem(KEY)
landing.set('Chicago')
w.localStorage.removeItem(KEY)
storageEvent(w, null, null)
assert.equal(calendar.city, 'Detroit')

calendar.off()
calendar.off = null
const before = calendar.city
landing.set('Chicago')
assert.equal(calendar.city, before)
assert.equal(landing.city, 'Chicago')
landing.off()

console.log('selectedCity tests passed')
