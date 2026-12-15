// Checks the schema.org Event JSON-LD a crawler gets for public events against Google's Event structured-data fields.
// Usage: node scripts/validate-event-jsonld.mjs [eventUrl ...]   (no args: every URL in https://highenergy.app/sitemap-upcoming.xml)
// Fetches with a Googlebot user agent, exactly like the middleware's crawler path. Read-only. Exit 1 if a REQUIRED field is wrong.
const UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
const ORIGIN = process.env.SITE_ORIGIN || 'https://highenergy.app'
const get = async (u) => { const r = await fetch(u, { headers: { 'user-agent': UA } }); return { status: r.status, text: await r.text(), robots: r.headers.get('x-robots-tag') || '' } }
const urls = process.argv.slice(2).length ? process.argv.slice(2) : [...(await get(ORIGIN + '/sitemap-upcoming.xml')).text.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1])
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2}))?$/
let bad = 0
for (const url of urls) {
  const { status, text, robots } = await get(url)
  const errors = [], warnings = []
  const blocks = [...text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => { try { return JSON.parse(m[1]) } catch { errors.push('JSON-LD does not parse'); return null } })
  const ev = blocks.find(b => b && b['@type'] === 'Event')
  if (status !== 200) errors.push('HTTP ' + status)
  if (/noindex/i.test(robots) || /<meta[^>]+noindex/i.test(text)) errors.push('page is noindex')
  if (!ev) errors.push('no Event JSON-LD in the HTML')
  else {
    // required
    if (!ev.name) errors.push('name')
    if (!ev.startDate || !ISO.test(ev.startDate)) errors.push('startDate (ISO 8601)')
    else if (ev.startDate.length > 10 && !/(Z|[+-]\d{2}:\d{2})$/.test(ev.startDate)) errors.push('startDate has no UTC offset')
    const loc = ev.location
    if (!loc) errors.push('location')
    else if (!loc.address || (typeof loc.address === 'object' && !loc.address.streetAddress && !loc.address.addressLocality)) errors.push('location.address')
    // recommended
    if (!ev.endDate) warnings.push('endDate')
    if (!ev.eventStatus) warnings.push('eventStatus')
    if (!ev.eventAttendanceMode) warnings.push('eventAttendanceMode')
    if (!ev.image || !ev.image.length) warnings.push('image')
    if (!ev.description) warnings.push('description')
    if (!ev.performer) warnings.push('performer')
    if (!ev.organizer) warnings.push('organizer')
    if (loc && !loc.name) warnings.push('location.name')
    const a = loc?.address
    if (a && typeof a === 'object') for (const k of ['streetAddress', 'addressLocality', 'addressRegion', 'postalCode', 'addressCountry']) if (!a[k]) warnings.push('location.address.' + k)
    const offers = ev.offers ? [].concat(ev.offers) : []
    if (!offers.length) warnings.push('offers (price/currency/availability/url)')
    for (const o of offers) for (const k of ['url', 'price', 'priceCurrency', 'availability']) if (o[k] === undefined) warnings.push('offers.' + k)
  }
  if (errors.length) bad++
  console.log((errors.length ? 'FAIL ' : 'PASS ') + url + (ev ? '  "' + ev.name + '"' : ''))
  if (errors.length) console.log('   required problems: ' + errors.join(', '))
  if (warnings.length) console.log('   recommended missing: ' + [...new Set(warnings)].join(', '))
}
process.exit(bad ? 1 : 0)
