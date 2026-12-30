// Crawler HTML for the landing pages (/dj, /venue, /p, /genre, /this-weekend). Built from the shared model in landing.js.
import { SITE_ORIGIN, SITE_NAME, eventJsonLd, placeLd, absoluteHttps } from './eventSeo.js'
import { esc, eventList, pageHtml, canonicalUrl } from './seoHtml.js'
import { eventTitle } from './text.js'
import { formatDay } from './eventTime.js'
import { flyerOgImage } from './flyer.js'
import { genreBySlug, GENRES } from './genres.js'
import { splitByTime, genreEvents, weekendEvents, weekendRange, genrePages, indexablePages, categoryEvents } from './landing.js'

const SUFFIX = ` · ${SITE_NAME}`
const PAST_LIMIT = 40
const LD_EVENTS = 15

const imageOf = (ev, origin) => (ev?.flyer_url ? absoluteHttps(flyerOgImage(ev.flyer_url, origin), origin) : '')

function itemListLd(events, origin, now) {
  return {
    '@context': 'https://schema.org', '@type': 'ItemList',
    itemListElement: events.slice(0, LD_EVENTS).map((ev, i) => ({
      '@type': 'ListItem', position: i + 1,
      item: (({ '@context': _c, ...rest }) => rest)(eventJsonLd(ev, { pageUrl: canonicalUrl(`/e/${encodeURIComponent(ev.id)}`), image: imageOf(ev, origin), title: eventTitle(ev), now })), // eslint-disable-line no-unused-vars
    })),
  }
}

function listsBody({ h1, sub = '', intro, upcoming, past, now, extra = '' }) {
  return `<h1>${esc(h1)}</h1>
${sub ? `<p class="muted">${sub}</p>\n` : ''}<p>${esc(intro)}</p>
<h2>Upcoming events</h2>
${eventList(upcoming, now, 'No upcoming events listed right now. Check back soon.')}
${past.length ? `<h2>Past events</h2>\n${eventList(past.slice(0, PAST_LIMIT), now)}` : ''}
${extra}`
}

function nextLine(upcoming, now) {
  const ev = upcoming[0]
  if (!ev) return ''
  return `Next: ${formatDay(ev.event_date, now)}, ${eventTitle(ev)}${ev.venue ? ` at ${ev.venue}` : ''}.`
}

// DJ / venue / promoter page.
export function entityPageHtml(entity, { now = new Date(), origin = SITE_ORIGIN, redirect = '' } = {}) {
  const { upcoming, past } = splitByTime(entity.events, now)
  const prefix = entity.kind === 'venue' ? 'venue' : entity.kind === 'promoter' ? 'promoter' : 'dj'
  const path = `/${prefix}/${entity.slug}`
  const url = canonicalUrl(path)
  const city = entity.kind === 'venue' ? (entity.city || 'Detroit') : 'Detroit'
  const ig = entity.ig ? `https://www.instagram.com/${entity.ig}/` : ''
  const sameAs = [ig, entity.venue?.website && absoluteHttps(entity.venue.website)].filter(Boolean)
  let title, intro, entityLd
  if (entity.kind === 'venue') {
    title = `${entity.name} Events · ${city} · Upcoming Parties & Calendar`
    intro = `Every event at ${entity.name}${entity.city ? ` in ${entity.city}` : ''}, in date order: upcoming parties first, then past events.`
    const place = placeLd({ venue: entity.name, venue_info: entity.venue }) || { '@type': 'Place', name: entity.name }
    entityLd = { '@context': 'https://schema.org', ...place, '@type': 'Place', url, ...(sameAs.length ? { sameAs } : {}) }
  } else if (entity.kind === 'promoter') {
    title = `${entity.name} · Upcoming Events & Parties in Detroit`
    intro = `Events presented by ${entity.name}, in date order: upcoming first, then past events.`
    entityLd = { '@context': 'https://schema.org', '@type': 'Organization', name: entity.name, url, ...(sameAs.length ? { sameAs } : {}) }
  } else {
    title = `${entity.name} · ${entity.label} · Upcoming Events in Detroit`
    intro = `Where to catch ${entity.name} next: every event they're billed on, in date order, upcoming first.`
    entityLd = { '@context': 'https://schema.org', '@type': 'MusicGroup', name: entity.name, url, ...(sameAs.length ? { sameAs } : {}) }
  }
  const description = [nextLine(upcoming, now), `${upcoming.length} upcoming and ${past.length} past events${entity.kind === 'venue' ? ` at ${entity.name}` : entity.kind === 'promoter' ? ` by ${entity.name}` : ` with ${entity.name}`}, in date order.`].filter(Boolean).join(' ')
  const sub = [esc(entity.label), entity.kind === 'venue' && entity.venue?.address ? esc(entity.venue.address) : '', ig ? `<a href="${esc(ig)}" rel="me noopener">@${esc(entity.ig)}</a>` : ''].filter(Boolean).join(' · ')
  const body = listsBody({ h1: entity.name, sub, intro, upcoming, past, now })
  const list = upcoming.length ? upcoming : past.slice(0, LD_EVENTS)
  return pageHtml({
    title: title + SUFFIX, description, path, image: imageOf(upcoming[0] || past[0], origin), imageAlt: entity.name,
    ogType: 'profile', jsonLd: [entityLd, list.length ? itemListLd(list, origin, now) : null], body, redirect, robots: entity.indexable ? '' : 'noindex',
  })
}

export function genrePageHtml(slug, events, { now = new Date(), origin = SITE_ORIGIN, redirect = '' } = {}) {
  const g = genreBySlug(slug)
  const { upcoming, past } = splitByTime(genreEvents(events, slug) || [], now)
  const others = genrePages(events).filter(x => x.slug !== g.slug)
  const extra = `<h2>More</h2>\n<ul>\n<li><a href="/this-weekend">This weekend in Detroit</a></li>\n${others.map(o => `<li><a href="${o.path}">${esc(o.label)}</a></li>`).join('\n')}\n</ul>`
  const title = `${g.name} Parties & Events in Detroit · Upcoming ${g.name} Nights`
  const description = [nextLine(upcoming, now), `${upcoming.length} upcoming ${g.name.toLowerCase()} events in Detroit and nearby, in date order, plus ${past.length} past ones.`].filter(Boolean).join(' ')
  const body = listsBody({ h1: `${g.name} in Detroit`, intro: g.intro, upcoming, past, now, extra })
  const collection = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${g.name} events in Detroit`, url: canonicalUrl(`/genre/${g.slug}`), about: g.name }
  return pageHtml({ title: title + SUFFIX, description, path: `/genre/${g.slug}`, image: imageOf(upcoming[0] || past[0], origin), jsonLd: [collection, upcoming.length ? itemListLd(upcoming, origin, now) : null], body, redirect })
}

// /occasion/<slug> and /type/<slug> (categories SQL). item = { slug, label } from event_occasions / event_types.
export function categoryPageHtml(kind, item, events, { now = new Date(), origin = SITE_ORIGIN, redirect = '' } = {}) {
  const { upcoming, past } = splitByTime(categoryEvents(events, kind, item.slug), now)
  const path = `/${kind}/${item.slug}`
  const name = item.label
  const intro = kind === 'occasion' ? `${name} parties and events in Detroit and nearby: every upcoming date in order, with past ones below.` : `${name} events in Detroit and nearby: every upcoming date in order, with past ones below.`
  const extra = `<h2>More</h2>\n<ul>\n<li><a href="/this-weekend">This weekend in Detroit</a></li>\n${genrePages(events).map(o => `<li><a href="${o.path}">${esc(o.label)}</a></li>`).join('\n')}\n</ul>`
  const title = kind === 'occasion' ? `${name} Parties & Events in Detroit` : `${name} Events in Detroit`
  const description = [nextLine(upcoming, now), `${upcoming.length} upcoming ${name} events in Detroit and nearby, in date order, plus ${past.length} past ones.`].filter(Boolean).join(' ')
  const body = listsBody({ h1: `${name} in Detroit`, intro, upcoming, past, now, extra })
  const collection = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${name} events in Detroit`, url: canonicalUrl(path), about: name }
  return pageHtml({ title: title + SUFFIX, description, path, image: imageOf(upcoming[0] || past[0], origin), jsonLd: [collection, upcoming.length ? itemListLd(upcoming, origin, now) : null], body, redirect })
}

export function weekendPageHtml(events, { now = new Date(), origin = SITE_ORIGIN, redirect = '' } = {}) {
  const list = weekendEvents(events, now)
  const r = weekendRange(now)
  const range = r ? `${formatDay(r.from, now)} – ${formatDay(r.to, now)}` : ''
  const genreLinks = genrePages(events).map(o => `<li><a href="${o.path}">${esc(o.label)}</a></li>`).join('\n')
  const body = `<h1>This weekend in Detroit</h1>
<p class="muted">${esc(range)}</p>
<p>African and Caribbean parties this weekend (Friday to Sunday): afrobeats, dancehall, soca, reggae and more, in date order.</p>
${eventList(list, now, 'Nothing listed for this weekend yet. Check back soon.')}
<h2>By genre</h2>\n<ul>\n${genreLinks}\n</ul>`
  const description = list.length ? `${list.length} African & Caribbean event${list.length > 1 ? 's' : ''} in Detroit this weekend (${range}): ${list.slice(0, 3).map(eventTitle).join(', ')}${list.length > 3 ? ' and more' : ''}.` : `African & Caribbean events in Detroit this weekend (${range}).`
  const collection = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'This weekend in Detroit', url: canonicalUrl('/this-weekend') }
  return pageHtml({ title: `Caribbean & African Events This Weekend in Detroit${SUFFIX}`, description, path: '/this-weekend', image: imageOf(list[0], origin), jsonLd: [collection, list.length ? itemListLd(list, origin, now) : null], body, redirect })
}

// "Browse" links for the home page.
export function browseLinks(events, entities) {
  const p = indexablePages(entities)
  return [
    { path: '/this-weekend', label: 'This weekend in Detroit' },
    ...genrePages(events).map(g => ({ path: g.path, label: g.label })),
    ...p.venues.slice(0, 10).map(v => ({ path: v.path, label: `Events at ${v.label}` })),
    ...p.djs.slice(0, 15).map(v => ({ path: v.path, label: `${v.label} (upcoming gigs)` })),
    ...p.promoters.slice(0, 10).map(v => ({ path: v.path, label: `${v.label} events` })),
  ]
}

export const KNOWN_GENRES = GENRES.map(g => g.slug)


export function cityPageHtml(city, allCities = [], { now = new Date(), origin = SITE_ORIGIN, redirect = '' } = {}) {
  const path = city.path
  const title = `${city.displayName} African & Caribbean Events · Upcoming & Past Parties${SUFFIX}`
  const next = nextLine(city.upcoming, now)
  const description = `Afrobeats, dancehall, soca, and reggae parties in ${city.displayName}. ${city.upcoming.length} upcoming and ${city.past.length} past events.${next ? ' ' + next : ''}`
  const image = imageOf(city.upcoming[0] || city.past[0], origin)
  const otherLinks = allCities
    .filter((c) => c.slug !== city.slug)
    .slice(0, 10)
    .map((c) => `<a href="${esc(c.path)}">${esc(c.name)}</a>`)
    .join(' · ')
  const body = listsBody({
    h1: `${city.displayName} African & Caribbean Events`,
    sub: `${city.upcoming.length} upcoming · ${city.past.length} past events`,
    intro: `Upcoming and past Afrobeats, dancehall, soca, and reggae parties in ${city.displayName}, in date order.`,
    upcoming: city.upcoming,
    past: city.past,
    now,
    extra: otherLinks ? `<p class="muted">More cities: ${otherLinks}</p>` : '',
  })
  const jsonLd = city.upcoming.length ? [itemListLd(city.upcoming, origin, now)] : []
  return pageHtml({ title, description, path, image, jsonLd, body, redirect })
}

export function citiesIndexHtml(cities = [], { origin = SITE_ORIGIN, redirect = '' } = {}) {
  const title = `African & Caribbean Events by City${SUFFIX}`
  const description = 'Browse upcoming and past Afrobeats, dancehall, soca, and reggae parties by city across Detroit, Chicago, Baltimore, Washington DC, Philadelphia, and more.'
  const items = cities
    .map((c) => `<li><a href="${esc(c.path)}">${esc(c.displayName)}</a> <span class="muted">(${c.upcomingCount} upcoming, ${c.count} total)</span></li>`)
    .join('\n')
  const body = `<h1>Events by City</h1>\n<p>${esc(description)}</p>\n<ul>${items}</ul>`
  return pageHtml({ title, description, path: '/cities', body, redirect })
}
