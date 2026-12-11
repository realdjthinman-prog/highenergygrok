// How sure was the flyer reading? Drives the Edit screen's accordion: a section whose fields were read with high accuracy starts collapsed;
// one with a doubtful field starts open with a subtle amber mark on exactly the rows to check. Pure (node-tested in editAccuracy.test.mjs).
//
// What exists today (checked against the live data and the analyse-flyer function):
//   - the analysis returns a 0..1 `confidence` per key (title, date_info, venue, address, ticket_url, ticket_pricing_tiers, ...; the
//     people keys promoters / entertainers / hosts / sponsors come from organizerMarks), plus year_inferred, needs_review and warnings;
//   - but only events.needs_review (a boolean, true only for a doubtful DATE) is stored with the event. The confidence map is NOT stored:
//     primary_extracted.ai holds just the form values that were posted.
// So the screen reads primary_extracted.ai_meta = { confidence, year_inferred, needs_review } when it exists (the proposal: CreateEvent
// adds that one key to the p_extracted it already sends; no migration, no api file) and falls back to events.needs_review alone.
export const LOW_CONF = 0.7

// which row of the Edit screen each analysis key belongs to
export const ROW_OF_CONF = {
  title: 'title', date_info: 'when', event_date: 'when', venue: 'venue', address: 'venue', promoters: 'promoter', promoter: 'promoter',
  entertainers: 'lineup', ticket_url: 'link', ticket_pricing_tiers: 'tiers',
}
// Same six sections, same order as Create: Title, Date & time, Venue, Lineup, Tickets, Details (anything not listed here lives in Details).
export const SECTION_OF_ROW = { title: 'title', when: 'when', venue: 'venue', promoter: 'lineup', lineup: 'lineup', link: 'tickets', tiers: 'tickets', rsvp: 'tickets', sell: 'tickets' }

// -> { known, marks: { rowId: 'low' | 'year' | 'review' } }.  known = some signal exists for this event (otherwise nothing is marked).
export function accuracyOf(ev, low = LOW_CONF) {
  const meta = ev?.primary_extracted?.ai_meta
  const conf = meta && typeof meta.confidence === 'object' && meta.confidence ? meta.confidence : {}
  const marks = {}
  for (const [k, v] of Object.entries(conf)) {
    const row = ROW_OF_CONF[k]
    if (row && typeof v === 'number' && v < low) marks[row] = 'low'
  }
  if (meta?.year_inferred === true) marks.when = 'year'
  else if ((ev?.needs_review === true || meta?.needs_review === true) && !marks.when) marks.when = 'review'
  return { known: !!meta || ev?.needs_review === true, marks }
}

export const sectionMarked = (marks, section) => Object.keys(marks || {}).some(r => SECTION_OF_ROW[r] === section)

// which accordion sections start open: any with a mark (minus rows the person already looked at), or with a problem
export function openSections({ marks = {}, reviewed = new Set(), problems = new Set() } = {}) {
  const open = { title: false, when: false, venue: false, lineup: false, tickets: false, details: false }
  for (const r of Object.keys(marks)) if (!reviewed.has(r) && SECTION_OF_ROW[r]) open[SECTION_OF_ROW[r]] = true
  for (const r of problems) open[SECTION_OF_ROW[r] || 'details'] = true
  return open
}
