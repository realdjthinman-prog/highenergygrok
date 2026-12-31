// Initial Cities filter for Build a post. The public city picker's saved choice wins, then the signed-in admin's
// profile city / region. Neither -> no city (the public picker's own default of Detroit is not a saved choice).
import { cityBucket } from './categoryLanding.js'
import { slugForMetro, isUnitFragmentCity } from './cityPages.js'
import { stateCode } from './venueAddress.js'

const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

// A picker name or profile city -> metro slug ("Toledo" -> "detroit", "Laurel, MD" -> "baltimore"), or ''.
export function cityChoiceSlug(value, region = '') {
  const text = clean(value)
  if (!text || text.length > 100) return ''
  const parts = text.split(',').map(clean)
  if (parts.length > 2) return ''
  let city = parts[0]
  let area = parts.length === 2 ? parts[1] : clean(region)
  if (!city || /^(all|all[ -]cities)$/i.test(city) || ['__proto__', 'constructor', 'prototype'].includes(city)) return ''
  if (isUnitFragmentCity(city)) return ''
  area = stateCode(area)
  // A state code is not itself a city.
  if (/^[A-Za-z]{2}$/.test(city) && stateCode(city) && stateCode(city) !== 'DC') return ''
  if (/^(dc|d\.c\.|washington[ -]d\.?c\.?)$/i.test(city)) return 'washington-dc'
  const b = cityBucket({ city, state: area })
  return slugForMetro(b.city, b.state)
}

// Returns { cities, source: 'picker' } when the public picker has a usable saved choice, else null.
export function pickerDefaultCities(choice) {
  const c = clean(choice)
  if (!c) return null
  if (/^(all|all[ -]cities)$/i.test(c)) return { cities: [], source: 'picker' }
  const slug = cityChoiceSlug(c)
  return slug ? { cities: [slug], source: 'picker' } : null
}

export function profileDefaultCities(profile) {
  const city = cityChoiceSlug(profile?.city, profile?.region)
  if (city) return { cities: [city], source: 'profile' }
  // With no city, the region can still name a city or metro ("Detroit metro"). A bare state is not a city.
  const region = clean(profile?.region).replace(/\s+(metro(politan)?( area)?|area)$/i, '')
  const slug = region && !stateCode(region) ? cityChoiceSlug(region) : ''
  return slug ? { cities: [slug], source: 'profile' } : { cities: [], source: 'none' }
}

export async function resolveDefaultCities({ choice, loadProfile }) {
  const picked = pickerDefaultCities(choice)
  if (picked) return picked
  try {
    return profileDefaultCities(await loadProfile())
  } catch {
    return { cities: [], source: 'none' }
  }
}
