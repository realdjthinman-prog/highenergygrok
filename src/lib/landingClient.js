// Browser-side data for the landing / link-in-bio pages: the same public REST load the crawler HTML uses
// (explicit public columns only), cached for the session so moving between pages is instant.
import { loadLandingData } from './seoData.js'
import { buildEntities } from './landing.js'

let cache = null
export function getLandingData() {
  if (!cache) {
    cache = loadLandingData({ fresh: true })
      .then(d => ({ ...d, entities: buildEntities(d.events, d.peopleRows) }))
      .catch(err => { cache = null; throw err })
  }
  return cache
}
export function peekLandingData() { return cache }
