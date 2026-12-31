import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCityStore, CITY_STORAGE_KEY } from './selectedCityStore.js'
import { cityChoiceSlug, pickerDefaultCities, profileDefaultCities, resolveDefaultCities } from './adminShareDefaultCity.js'
import { normalizeFilter, presetFilter, toggleId } from './adminShareFilters.js'

function memory(initial = {}, fail = false) {
  const m = new Map(Object.entries(initial))
  return {
    getItem(k) { if (fail) throw new Error('blocked'); return m.has(k) ? m.get(k) : null },
    setItem(k, v) { if (fail) throw new Error('blocked'); m.set(k, String(v)) },
    removeItem(k) { if (fail) throw new Error('blocked'); m.delete(k) },
  }
}
const store = (local = {}, session = {}, fail = false) => { const w = { localStorage: memory(local, fail), sessionStorage: memory(session, fail) }; return createCityStore(() => w) }

// Only an actual picker choice counts; the public picker's Detroit default does not.
{
  const s = store()
  assert.equal(s.getSnapshot(), 'Detroit')
  assert.equal(s.savedChoice(), null)
  s.set('Chicago')
  assert.equal(s.savedChoice(), 'Chicago')
  assert.equal(store({}, { [CITY_STORAGE_KEY]: 'Baltimore' }).savedChoice(), 'Baltimore')
  const blocked = store({}, {}, true)
  assert.equal(blocked.savedChoice(), null)
  blocked.set('Cleveland')
  assert.equal(blocked.savedChoice(), 'Cleveland')
  assert.equal(createCityStore(() => null).savedChoice(), null)
}

// Mapping through the site's metro grouping.
for (const [city, region, slug] of [
  ['Detroit', 'MI', 'detroit'], ['Toledo', 'OH', 'detroit'], ['Farmington Hills', 'Michigan', 'detroit'],
  ['Redford Twp.', 'MI', 'detroit'], ['Windsor', 'ON', 'detroit'], ['Leamington', 'Ontario', 'detroit'],
  ['Laurel', 'MD', 'baltimore'], ['Laurel, MD', '', 'baltimore'], ['Laurel', 'MS', 'laurel'],
  ['Chicago', 'IL', 'chicago'], ['Takoma Park', 'MD', 'washington-dc'], ['Washington', 'DC', 'washington-dc'],
  ['Washington D.C.', '', 'washington-dc'], ['Washington', 'OR', 'washington'],
  ['Upper Darby', 'PA', 'philadelphia'], ['Grand Rapids', '', 'grand-rapids'], ['Kingston', 'ON', 'kingston'],
  ['', 'MI', ''], [null, null, ''], ['__proto__', '', ''],
]) assert.equal(cityChoiceSlug(city, region), slug, city + ' / ' + region)

let calls = 0
const profile = (p) => async () => { calls++; return p }

// Picker wins and doesn't load the profile.
assert.deepEqual(await resolveDefaultCities({ choice: store({ [CITY_STORAGE_KEY]: 'Chicago' }).savedChoice(), loadProfile: profile({ city: 'Detroit', region: 'MI' }) }),
  { cities: ['chicago'], source: 'picker' })
assert.equal(calls, 0)
// An explicit "all cities" choice stays all cities.
assert.deepEqual(await resolveDefaultCities({ choice: 'all', loadProfile: profile({ city: 'Detroit' }) }), { cities: [], source: 'picker' })
assert.equal(calls, 0)

// No picker choice -> profile city / region.
assert.deepEqual(await resolveDefaultCities({ choice: store().savedChoice(), loadProfile: profile({ city: 'Laurel', region: 'MD' }) }),
  { cities: ['baltimore'], source: 'profile' })
assert.deepEqual(profileDefaultCities({ city: '', region: 'Chicago metro' }), { cities: ['chicago'], source: 'profile' })
assert.deepEqual(profileDefaultCities({ city: '', region: 'MI' }), { cities: [], source: 'none' })
assert.deepEqual(await resolveDefaultCities({ choice: '   ', loadProfile: profile({ city: 'Chicago', region: 'IL' }) }),
  { cities: ['chicago'], source: 'profile' })

// Neither -> no city, including when the profile can't be loaded.
assert.deepEqual(await resolveDefaultCities({ choice: null, loadProfile: profile(null) }), { cities: [], source: 'none' })
assert.deepEqual(await resolveDefaultCities({ choice: null, loadProfile: profile({ city: null, region: null }) }), { cities: [], source: 'none' })
assert.deepEqual(await resolveDefaultCities({ choice: null, loadProfile: async () => { throw new Error('offline') } }), { cities: [], source: 'none' })

// The starting city is an ordinary filter the admin can change.
{
  const start = { ...presetFilter('2026-12-31', 'weekend'), cities: pickerDefaultCities('Chicago').cities }
  assert.deepEqual(normalizeFilter(start).cities, ['chicago'])
  assert.deepEqual(toggleId(start, 'cities', 'detroit').cities, ['chicago', 'detroit'])
  assert.deepEqual(toggleId(start, 'cities', 'chicago').cities, [])
}

// Weekly automatic roundup still defaults to Detroit, independent of the admin's city.
const sql = readFileSync(new URL('../../supabase/migrations/20270209000000_admin_share_city_filter.sql', import.meta.url), 'utf8')
const weekly = sql.slice(sql.indexOf('create or replace function public.social_roundup_ensure'))
assert.ok(weekly.includes("'cities', jsonb_build_array('detroit')"))
console.log('adminShareDefaultCity tests passed')
