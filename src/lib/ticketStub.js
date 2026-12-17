// DEV / TEST ONLY: an in-memory ticket engine shaped exactly like docs/ticketing/API_CONTRACT.md (feat/ticketing-engine), so the screens
// can be built and screenshot before the real engine is deployed. Loaded by ticketApi.js only on the dev server with ?tixStub=1.
// All names and amounts are example data (the approved mockups' "Best of the Best" sample), never shown in production.
// Handy dev switches (query string): tixScan=<result> picks what the next door scan returns (admit, reentry, not_paid, code_stale, wrong_event,
// not_found, not_staff, offline); tixViewer=guest|holder|other_account; tixClaim=open|claimed|revoked|expired|over|own_ticket|already_entered;
// tixSeat=refunded|void|postponed|cancelled|ended changes how the example seats read; tixRefund=inperson makes `refund` answer not_stripe;
// tixManual=<code> refuses the offline manual admit (not_paid | refunded | void | expired | not_admissible | wrong_event | conflict), =replay answers replayed:true;
// tixTier=vip|bday|ga puts the example seat on that tier at AFRO Plus Dancehall; tixWrong=noflyer makes the wrong_event scan result carry flyer_url: null.
const FLYER = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/legacy/objects/uploads/f97ed0f9-4e16-4251-b6fa-bef121770fa5.jpeg'
const EV = {
  id: 'bff966c7-1ce9-45fc-ba5b-8e015f48eb87', title: 'BEST OF THE BEST 2026', event_date: '2026-12-12', end_date: null, start_time: '21:00', end_time: null,
  event_tz: 'America/Detroit', venue: 'Club Caribbean', venue_address: '15331 Fenkell Ave', status: 'active', is_hidden: false, ended: false, flyer_url: FLYER, ends_at: '2026-12-13T09:00:00Z',
}
const TIERS = [
  { id: 'tga001', name: 'GA', notes: 'General', price_cents: 2000, discount_cents: 500, due_cents: 1500 },
  { id: 'tvip01', name: 'VIP', notes: 'Fast entry', price_cents: 4000, discount_cents: 0, due_cents: 4000 },
]
const SECRET = 'q3Jx1mJbL9cE4yVdZ0aP7sT2uW5nK8hG6fR1oI3eQ0A'   // example 32-byte key, base64url
// dev switches survive in-app navigation: the ones present when the page first loaded, overridden by the current URL
const BOOT = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams()
const q = () => { const m = new URLSearchParams(BOOT); if (typeof window !== 'undefined') new URLSearchParams(window.location.search).forEach((v, k) => m.set(k, v)); return m }
const iso = (ms) => new Date(ms).toISOString()

function seat(over) {
  const s = {
    seat_id: 'seat-1', view_id: '7Fq2Lm9xKp0ZaBcDeFgHiJ', order_id: 'order-1', kind: 'event', seat_no: 1, seat_count: 2, seat_label: '1 of 2',
    status: 'paid', price_cents: 2000, discount_cents: 500, due_cents: 1500, paid_cents: 1500, owes_cents: 0, paid_via: 'stripe', paid_at: '2026-12-09T19:14:00Z',
    tier: { id: 'tga001', name: 'GA', notes: 'General' }, holder_short: 'Jordan D.',
    entry: { state: 'never', entries: 0, first_at: null, last_at: null }, transfer: { state: 'none', expires_at: null, counterpart_short: null }, hops: 0,
    actions: { pay: false, send: true, revoke: false, show_qr: true, cancel: false }, view_path: '/t/7Fq2Lm9xKp0ZaBcDeFgHiJ', receipt_no: 'HE-7F3K2Q', event: EV, link: null,
    list_state: 'held', ...over,
  }
  s.view_path = `/t/${s.view_id}`
  return s
}

// ?tixSeat=… : the same example seat in another state (refunded / void / postponed / cancelled / ended), for screenshots and tests
// ?tixTier=vip|bday|ga : the example seat on that tier at AFRO Plus Dancehall (the tier-coloured QR frame), for screenshots
const AFRO_EV = { id: '6a718b46-53f1-43d3-9efb-83a51376f364', flyer_url: 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/1797270177150-prrwcsnb.jpg', title: 'AFRO Plus Dancehall', venue: 'The Office Ultra Lounge', venue_address: '20143 Livernois, Detroit, MI', event_date: '2027-01-07', start_time: '21:00', ended: false, ends_at: '2027-01-08T07:00:00Z', end_time: '02:00' }
function tierVariant(s) {
  const t = q().get('tixTier')
  const tier = t === 'vip' ? { id: 'tvip01', name: 'VIP', notes: 'Fast entry' } : t === 'bday' ? { id: 'tpkg01', name: 'Birthday Package', notes: 'Party of 6' } : t === 'ga' ? { id: 'tga001', name: 'GA', notes: 'General' } : null
  return tier && s.seat_id === 'seat-1' ? { ...s, tier, event: { ...s.event, ...AFRO_EV } } : s
}
function variant(s0) {
  const s = tierVariant(s0)
  const v = q().get('tixSeat')
  if (!v || s.seat_id !== 'seat-1') return s
  const ev = { ...s.event }
  const out = { ...s, event: ev }
  if (v === 'free') Object.assign(out, { status: 'free', price_cents: 0, discount_cents: 0, due_cents: 0, paid_cents: 0, owes_cents: 0, paid_via: null, paid_at: null, tier: { id: null, name: null, notes: null }, actions: { pay: false, send: true, revoke: false, show_qr: true, cancel: true } })
  // a promoter pass ticket (free, claimed from highenergy.app/afro-jan7): pass = the claimer holding it with a forward left; passfwd = the sender after it
  // went on (Forwarded); passrecv = the friend who got it (can't be sent again); passoffer = the link is out
  else if (v === 'pass' || v === 'passfwd' || v === 'passrecv' || v === 'passoffer') {
    Object.assign(ev, { title: 'AFRO Plus Dancehall', venue: 'The Office Ultra Lounge', venue_address: '20143 Livernois, Detroit, MI', event_date: '2027-01-07', start_time: '21:00', ended: false, ends_at: '2027-01-08T07:00:00Z', end_time: '02:00' })
    Object.assign(out, { status: 'comp', price_cents: 0, discount_cents: 0, due_cents: 0, paid_cents: 0, owes_cents: 0, paid_via: null, paid_at: null, seat_count: 1, seat_no: 1, seat_label: '1 of 1', tier: null,
      pass: { id: 'pass-1', label: 'AFRO Jan 7', kind: 'multi', due_cents: 0, face_cents: 0, pct_off: 0, from_short: null },
      actions: { pay: false, send: true, revoke: false, show_qr: true, cancel: false } })
    if (v === 'passfwd') Object.assign(out, { list_state: 'sent_out', transfer: { state: 'sent', expires_at: null, counterpart_short: 'K. M.' }, actions: { pay: false, send: false, revoke: false, show_qr: false, cancel: false } })
    if (v === 'passrecv') Object.assign(out, { hops: 1, holder_short: 'Kofi M.', transfer: { state: 'received', expires_at: null, counterpart_short: 'J. D.' }, actions: { pay: false, send: false, revoke: false, show_qr: true, cancel: false } })
    if (v === 'passoffer') Object.assign(out, { transfer: { state: 'offered', expires_at: '2027-01-06T20:00:00Z', counterpart_short: null }, actions: { pay: false, send: false, revoke: true, show_qr: false, cancel: false } })
  }
  else if (v === 'refunded') Object.assign(out, { status: 'refunded', refunded_cents: 1500, refunded_at: '2026-12-10T15:00:00Z', actions: { pay: false, send: false, revoke: false, show_qr: false, cancel: false } })
  else if (v === 'void') Object.assign(out, { status: 'void', actions: { pay: false, send: false, revoke: false, show_qr: false, cancel: false } })
  else if (v === 'postponed' || v === 'cancelled') ev.status = v
  else if (v === 'ended') { ev.ended = true; ev.ends_at = '2026-12-10T09:00:00Z'; Object.assign(out, { entry: { state: 'in', entries: 1, first_at: '2026-12-13T03:42:00Z', last_at: '2026-12-13T03:42:00Z' }, actions: { pay: false, send: false, revoke: false, show_qr: false, cancel: false } }) }
  return out
}

// ?tixEvent=jeans : an event shaped like the live JEANS & BLAZERS once it is reserve-only (one ADM $20 tier, card checkout off,
// reserve on, RSVP on): the picker offers Reserve only, My Tickets reads "Pay $20 at the door", the door shows "Owes $20".
// The stub's seat still says actions.pay = true (what the server sends today), so the UI is proven not to need the server change.
const JEANS = () => q().get('tixEvent') === 'jeans'
function applyJeans() {
  Object.assign(EV, { id: 'c0d6f0ca-6d25-4b95-9a76-852880eebfab', title: 'JEANS & BLAZERS', venue: '876 Community Center', venue_address: '15743 James Couzens Fwy', event_date: '2026-12-12', start_time: '21:00' })
  TIERS.length = 0
  TIERS.push({ id: 't85eefc', name: 'ADM', notes: null, price_cents: 2000, discount_cents: 0, due_cents: 2000 })
}

// ?tixEvent=afro : AFRO Plus Dancehall (Jan 7) the way it is live: no free tier, ONE Birthday Package tier (1 per person, tier id trgwxs7), and the guest holds
// one free RSVP seat. The held-ticket sheet must still offer "Get more tickets" (the package) and "Cancel my ticket". Pair it with a patch of the
// event row's ticket_pricing_tiers (the package block) in the screenshot script.
const AFRO = () => q().get('tixEvent') === 'afro'
function applyAfro() {
  Object.assign(EV, { title: 'AFRO Plus Dancehall', venue: 'The Office Ultra Lounge', venue_address: '20143 Livernois, Detroit, MI', event_date: '2027-01-07', start_time: '21:00', end_time: '02:00', ends_at: '2027-01-08T07:00:00Z' })
  TIERS.length = 0
  TIERS.push({ id: 'trgwxs7', name: 'Birthday Package', notes: 'Includes: Custom Flyer, Booth, 6 Passes', price_cents: 12000, discount_cents: 0, due_cents: 12000 })
  // ?tixFree=1 : the $0 Free RSVP tier next to the package (what AFRO has once the free tier is added)
  if (q().get('tixFree')) TIERS.unshift({ id: 'tfree01', name: 'Free RSVP', notes: null, price_cents: 0, discount_cents: 0, due_cents: 0 })
}

export function createStub() {
  const jeans = JEANS()
  const afro = AFRO()
  if (jeans) applyJeans()
  if (afro) applyAfro()
  const seats = afro ? [
    seat({ seat_id: 'seat-a', view_id: 'Aq2Lm9xKp0ZaBcDeFgHiJ1', seat_no: 1, seat_count: 1, seat_label: '1 of 1', status: 'free', price_cents: 0, discount_cents: 0, due_cents: 0, paid_cents: 0, owes_cents: 0, paid_via: null, paid_at: null,
      tier: null, actions: { pay: false, send: true, revoke: false, show_qr: true, cancel: true }, receipt_no: 'HE-AF7K2Q' }),
  ] : jeans ? [
    seat({ seat_id: 'seat-1', view_id: '7Fq2Lm9xKp0ZaBcDeFgHiJ', seat_no: 1, seat_count: 1, seat_label: '1 of 1', status: 'reserved', price_cents: 2000, discount_cents: 0, due_cents: 2000, paid_cents: 0, owes_cents: 2000,
      paid_via: null, paid_at: null, tier: { id: 't85eefc', name: 'ADM', notes: null }, pay_at_door: true, actions: { pay: false, send: false, revoke: false, show_qr: true, cancel: true }, receipt_no: 'HE-7F3K2Q' }),
  ] : [
    seat({}),
    seat({ seat_id: 'seat-2', view_id: '8Gr3Mn0yLq1AbCdEfGhIjK', seat_no: 2, seat_label: '2 of 2', status: 'reserved', paid_cents: 0, owes_cents: 1500, paid_via: null, paid_at: null,
      actions: { pay: true, send: false, revoke: false, show_qr: true, cancel: true }, receipt_no: 'HE-7F3K2R' }),
  ]
  const offers = {}
  // ?tixMine=many : several upcoming tickets across real events (paid, reserved, pay-at-door, pending) plus two past ones, for the
  // My Tickets list screenshots. ?tixMine=one : a single upcoming ticket. ?tixMine=none : nothing. Dev stub only.
  const mineMode = q().get('tixMine')
  const R2 = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/'
  const evOf = (id, title, venue, date, time, flyer, extra = {}) => ({ ...EV, id, title, venue, event_date: date, start_time: time, flyer_url: R2 + flyer, ended: false, ends_at: null, ...extra })
  const EVS = {
    jeans: evOf('c0d6f0ca-6d25-4b95-9a76-852880eebfab', 'JEANS & BLAZERS', '876 Community Center', '2026-12-12', null, 'u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/1796652446347-heiuius3.jpeg', { sell_tickets: false }),
    dominoes: evOf('71505914-f515-4ecc-ae56-cc159355706b', 'DOMINOES GAME and OLDIES MUSIC', 'CLUB CARIBBEAN', '2026-12-13', '15:00', 'u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/1796981341673-7wi8bqg5.jpeg'),
    ugly: evOf('260d8f04-5b91-42c2-b026-50285667d775', 'UGLY SWEATER DANCEHALL PARTY', '', '2026-12-19', '21:00', 'u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/1796678065371-fbe8hrgc.jpeg'),
    leslie: evOf('001a7f06-9bc9-45c6-aec9-358ca6a4c984', "LESLIE'S 60TH BIRTHDAY CELEBRATION", 'Club Caribbean', '2027-01-16', '22:00', 'u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/1796884679418-cdxrlgp8.jpeg'),
    afro: evOf('6d0f3f9b-aaf0-4c01-96ab-1207a1be5fac', 'AFRO Plus Dancehall CHRISTMAS BASH', 'The Office Ultra Lounge', '2026-12-03', '21:00', 'legacy/objects/uploads/a4412a3c-5c00-4fa0-96f3-c302d55c6012.jpeg', { ended: true }),
    gvo: evOf('5c8d8c09-9926-486a-8f32-1b057f5f346d', 'GOOD VYBZ ONLY OLD SKOOL VS NEW SKOOL', 'Club Caribbean', '2026-11-14', '20:00', 'legacy/objects/uploads/275e5a49-4624-47f2-9d2f-9e8027425cde.jpeg', { ended: true }),
  }
  const many = {
    upcoming: [
      seats[0],
      seat({ seat_id: 'seat-2', view_id: '8Gr3Mn0yLq1AbCdEfGhIjK', seat_no: 2, seat_label: '2 of 2', status: 'reserved', paid_cents: 0, owes_cents: 1500, paid_via: null, paid_at: null, actions: { pay: true, send: false, revoke: false, show_qr: true, cancel: true } }),
      seat({ seat_id: 'seat-j', view_id: 'Jq2Lm9xKp0ZaBcDeFgHiJ1', seat_no: 1, seat_count: 1, seat_label: '1 of 1', status: 'reserved', price_cents: 2000, discount_cents: 0, due_cents: 2000, paid_cents: 0, owes_cents: 2000, paid_via: null, paid_at: null, tier: { id: 't85eefc', name: 'ADM', notes: null }, pay_at_door: true, actions: { pay: false, send: false, revoke: false, show_qr: true, cancel: true }, event: EVS.jeans }),
      seat({ seat_id: 'seat-d', view_id: 'Dq2Lm9xKp0ZaBcDeFgHiJ2', seat_no: 1, seat_count: 1, seat_label: '1 of 1', status: 'pending', paid_cents: 0, owes_cents: 0, paid_via: null, paid_at: null, tier: { id: null, name: null }, actions: { pay: false, send: false, revoke: false, show_qr: true, cancel: true }, event: EVS.dominoes }),
      seat({ seat_id: 'seat-u', view_id: 'Uq2Lm9xKp0ZaBcDeFgHiJ3', seat_no: 1, seat_count: 1, seat_label: '1 of 1', status: 'paid', price_cents: 500, discount_cents: 0, due_cents: 500, paid_cents: 500, tier: { id: null, name: null }, event: EVS.ugly }),
      seat({ seat_id: 'seat-l', view_id: 'Lq2Lm9xKp0ZaBcDeFgHiJ4', seat_no: 2, seat_count: 2, seat_label: '2 of 2', status: 'paid', price_cents: 3000, discount_cents: 0, due_cents: 3000, paid_cents: 3000, tier: { id: null, name: null }, event: EVS.leslie }),
    ],
    past: [
      seat({ seat_id: 'seat-a', view_id: 'Aq2Lm9xKp0ZaBcDeFgHiJ5', seat_no: 1, seat_count: 1, seat_label: '1 of 1', status: 'paid', price_cents: 500, discount_cents: 0, due_cents: 500, paid_cents: 500, tier: { id: null, name: null }, actions: { pay: false, send: false, revoke: false, show_qr: false, cancel: false }, event: EVS.afro }),
      seat({ seat_id: 'seat-g', view_id: 'Gq2Lm9xKp0ZaBcDeFgHiJ6', seat_no: 1, seat_count: 2, seat_label: '1 of 2', status: 'reserved', paid_cents: 0, owes_cents: 1500, paid_via: null, paid_at: null, actions: { pay: false, send: false, revoke: false, show_qr: false, cancel: false }, event: EVS.gvo }),
    ],
  }
  // view / code-key look seats up by id: include the extra tixMine seats so their /t/ pages open in the stub.
  if (mineMode === 'many') for (const s of [...many.upcoming, ...many.past]) if (!seats.some(x => x.seat_id === s.seat_id)) seats.push(s)
  const links = [
    { id: 'link-1', slug: 'vip-table', title: 'VIP table deposit', description: 'Bottle service for 4 at Best of the Best. Balance due at the venue.', price_cents: 5000, quantity_total: 20, quantity_left: 8, max_per_payer: 2, date: '2026-12-12', admits_entry: false, status: 'open', url: 'https://highenergy.app/pay/vip-table', paid_count: 12, paid_cents: 60000 },
    { id: 'link-2', slug: 'booking-fee', title: 'Artist booking fee', description: '', price_cents: 5000, quantity_total: 10, quantity_left: 0, max_per_payer: 1, date: null, admits_entry: false, status: 'sold_out', url: 'https://highenergy.app/pay/booking-fee', paid_count: 10, paid_cents: 50000 },
    { id: 'link-3', slug: 'sponsor-dec', title: 'Sponsor package', description: '', price_cents: 7000, quantity_total: 5, quantity_left: 3, max_per_payer: 1, date: null, admits_entry: false, status: 'closed', url: 'https://highenergy.app/pay/sponsor-dec', paid_count: 2, paid_cents: 14000 },
  ]
  const counts = { in: 42, reentries: 3, paid: 118, reserved: 14 }
  const find = (id) => seats.find(s => s.seat_id === id || s.view_id === id)
  const err = (status, code, message) => { const e = new Error(message || code); e.code = code; e.status = status; throw e }
  const scanResult = (result, extra = {}) => {
    const s = seats[0]
    const base = { scan_id: `scan-${Date.now()}`, result, seat: { seat_id: s.seat_id, view_id: s.view_id, seat_label: jeans ? '1 of 1' : '2 of 4', status: s.status, paid_via: 'stripe', tier: jeans ? { id: 't85eefc', name: 'ADM' } : { id: 'tga001', name: 'GA' } },
      holder_short: 'Jordan D.', holder_photo_url: null, entry: { state: 'in', entries: 1, first_at: null, last_at: null, minutes_since_last: null }, counts, context: { kind: 'event', id: EV.id, title: EV.title }, legacy_seats: null }
    const T = {
      admit: { tone: 'green', title: 'Checked in', subtitle: 'Entry #1', deal: { kind: 'paid_discount', line: 'Paid $15', detail: '$5 reservation discount · GA $20', owes_cents: 0 }, actions: ['next'] },
      reentry: { tone: 'amber', title: 'Already inside', subtitle: 'since 10:42 PM · scanned 3 min ago', deal: { kind: 'paid', line: 'Paid $15', detail: 're-entry #2', owes_cents: 0 }, actions: ['admit', 'refuse'] },
      not_paid: { tone: 'red', title: 'Not paid yet', subtitle: jeans ? 'Reserved · pay at the door' : 'Reserved · pay on phone or in person', deal: jeans ? { kind: 'reserved_owes', line: 'Owes $20', detail: 'ADM $20', owes_cents: 2000 } : { kind: 'reserved_owes', line: 'Owes $15', detail: '$5 off applied · GA $20', owes_cents: 1500 }, actions: ['collect', 'recheck'], seat: { ...base.seat, status: 'reserved' } },
      admit_collected: { tone: 'green', title: 'Checked in', subtitle: 'Collected in person', deal: jeans ? { kind: 'collected', line: 'Collected $20 in person', detail: 'ADM $20', owes_cents: 0 } : { kind: 'collected', line: 'Collected $15 in person', detail: '$5 off applied', owes_cents: 0 }, actions: ['next', 'undo'] },
      reentry_admitted: { tone: 'green', title: 'Welcome back', subtitle: 'Re-entry #2', deal: { kind: 'paid', line: 'Paid $15', detail: '', owes_cents: 0 }, actions: ['next', 'undo'] },
      wrong_event: { tone: 'red', title: 'Ticket is for another event', subtitle: 'Reggae Sunday Brunch · Sun Dec 13 · 2 PM', deal: null, actions: ['next'], seat: null, holder_short: null, event: { id: 'other-1', kind: 'event', title: 'Reggae Sunday Brunch', event_date: '2026-12-13', flyer_url: q().get('tixWrong') === 'noflyer' ? null : FLYER } },
      code_stale: { tone: 'amber', title: 'Old code', subtitle: 'Screenshot? Ask the guest to open the live ticket', deal: null, actions: ['admit', 'refuse'] },
      not_found: { tone: 'red', title: 'Not a High Energy ticket', subtitle: '', deal: null, actions: ['next'], seat: null, holder_short: null },
      not_staff: { tone: 'red', title: 'You can’t scan for this event', subtitle: '', deal: null, actions: ['next'], seat: null, holder_short: null },
    }
    return { ...base, ...(T[result] || { tone: '', title: '', subtitle: '', deal: null, actions: null }), ...extra }
  }
  let scanCount = 0
  const admitKeys = new Map()
  const h = {
    config: () => ({ payments: true, mode: 'test' }),
    quote: () => ({ event: EV, rsvp_enabled: true, reserve_pay_later: true, sell_tickets: !jeans, ...(afro ? { party_packages: true } : {}), payments: true, capacity: jeans ? null : 100, spots_left: jeans ? null : 37, tiers: q().get('tixSoldOut') === 'all' ? TIERS.map(t => ({ ...t, sold_out: true })) : q().get('tixSoldOut') ? TIERS.map((t, i) => (i === TIERS.length - 1 ? { ...t, sold_out: true } : t)) : TIERS }),
    book: ({ body }) => {
      const items = (body.items || []).filter(i => i.qty > 0)
      if (jeans && body.mode === 'pay') err(409, 'closed', 'Ticket sales are off for this event')   // what the engine does today when sell_tickets is off
      if (!items.length) err(400, 'validation', 'Pick at least one ticket')
      if (q().get('tixSoldOut') === 'book') err(409, 'tier_sold_out', 'That ticket is sold out')
      const total = items.reduce((n, i) => n + (TIERS.find(t => t.id === i.tier_id)?.due_cents || 0) * i.qty, 0)
      return { ok: true, order_id: 'order-2', mode: body.mode, seats: [seats[seats.length - 1]], total_due_cents: total, checkout_url: null, ticket_path: seats[seats.length - 1].view_path }
    },
    pay: ({ body }) => jeans ? err(409, 'not_payable', 'Pay at the door') : ({ ok: true, checkout_url: null, amount_cents: 1500, seats: (body.seat_ids || []).map(find).filter(Boolean) }),
    cancel: () => ({ ok: true }),
    'party-request': ({ body }) => { if (!(body.guests >= 5)) err(400, 'validation', 'A party request is for 5 to 500 guests'); return { ok: true, id: 'party-1', status: 'new', guests: body.guests } },
    'party-requests': () => ({ requests: [
      { id: 'p1', status: 'new', guests: 8, note: 'Step-free entry for one guest', name: 'Jordan D.', email: 'jordan@example.com', created_at: '2026-12-10T05:10:00Z', event: { id: EV.id, title: EV.title, event_date: EV.event_date, start_time: EV.start_time } },
      { id: 'p2', status: 'new', guests: 12, note: 'Birthday, a cake at 11', name: 'Kim M.', email: 'kim@example.com', created_at: '2026-12-10T04:30:00Z', event: { id: EV.id, title: EV.title, event_date: EV.event_date, start_time: EV.start_time } },
      { id: 'p3', status: 'quoted', guests: 6, note: '', name: 'Tre R.', email: 'tre@example.com', admin_note: '$420 for 6', created_at: '2026-12-09T22:00:00Z', event: { id: EV.id, title: EV.title, event_date: EV.event_date, start_time: EV.start_time } }] }),
    'party-request-set': ({ body }) => ({ ok: true, id: body.id, status: body.status, admin_note: body.admin_note || null }),
    mine: ({ query } = {}) => mineMode === 'many' ? { seats: query?.when === 'past' ? many.past : many.upcoming, orders: [] } : mineMode === 'one' ? { seats: [variant(seats[0])], orders: [] } : mineMode === 'none' || q().get('tixHeld') === 'none' ? { seats: [], orders: [] } : ({ seats: seats.map(variant).map(s => (offers[s.seat_id] ? { ...s, transfer: offers[s.seat_id], actions: { ...s.actions, send: false, revoke: true, show_qr: false } } : s)), orders: [{ order_id: 'order-1', kind: 'event', status: 'mixed', created_at: '2026-12-09T19:10:00Z', seat_ids: seats.map(s => s.seat_id) }] }),
    view: ({ query }) => {
      const s = find(query.view_id)
      if (!s) err(404, 'not_found', 'Ticket not found')
      const viewer = q().get('tixViewer') || 'holder'
      const cur = h.mine().seats.find(x => x.seat_id === s.seat_id)
      const r = { view_id: s.view_id, receipt_no: s.receipt_no, kind: 'event', status: cur.status, status_label: cur.status.toUpperCase(), item_label: s.seat_label, tier_name: s.tier.name,
        price_cents: s.price_cents, discount_cents: s.discount_cents, paid_cents: s.paid_cents, owes_cents: s.owes_cents, paid_at: s.paid_at, paid_via: s.paid_via,
        card: s.paid_via === 'stripe' ? { brand: 'visa', last4: '4242' } : null, refunded_cents: cur.refunded_cents || 0, refunded_at: cur.refunded_at || null, holder_short: s.holder_short, sold_by: 'High Energy', on_behalf_of: null,
        entry: cur.entry, event: cur.event, link: null, viewer }
      return viewer === 'holder' ? { ...r, seat: cur } : r
    },
    'code-key': () => ({ keys: seats.map(s => ({ seat_id: s.seat_id, view_id: s.view_id, qr_secret: SECRET, secret_version: 1 })), server_time_ms: Date.now() }),
    transfer: ({ body }) => {
      const s = find(body.seat_id)
      if (!s) err(404, 'not_found')
      if (s.status !== 'paid' && s.status !== 'free') err(409, 'unpaid', 'Pay first to send. Unpaid tickets can’t be sent')
      offers[s.seat_id] = { state: 'offered', expires_at: iso(Date.now() + 47.5 * 3600e3), counterpart_short: null }
      const url = `${location.origin}/claim/stubclaimtoken0001`
      return { ok: true, seat_id: s.seat_id, claim_url: url, expires_at: offers[s.seat_id].expires_at, share: { title: `Your ticket · ${EV.title}`, text: `Jordan sent you a ticket: ${EV.title}, Sat Dec 12 · 9PM`, url }, seat: h.mine().seats.find(x => x.seat_id === s.seat_id) }
    },
    revoke: ({ body }) => { delete offers[body.seat_id]; return { ok: true, seat: find(body.seat_id) } },
    claim: ({ method }) => (method === 'POST'
      ? (q().get('tixClaim') === 'already_used' ? err(409, 'already_used', 'Ticket already used') : { ok: true, seat: seat({ seat_id: 'seat-9', view_id: '9Hs4No1zMr2BcDeFgHiJkL', holder_short: 'Kim M.', hops: 1, transfer: { state: 'received', expires_at: null, counterpart_short: 'J. D.' }, actions: { pay: false, send: false, revoke: false, show_qr: true } }), view_path: '/t/9Hs4No1zMr2BcDeFgHiJkL' })
      : { state: ({ over: 'expired' })[q().get('tixClaim')] || q().get('tixClaim') || 'open', claimed_at: '2026-12-10T20:20:00Z', used_at: q().get('tixClaim') === 'already_used' ? '2026-12-13T03:42:00Z' : null, from_short: 'J. D.', seat_label: 'Ticket 1 of 2', tier: { id: 'tga001', name: 'GA' }, status: 'paid', hops_after: 1, expires_at: iso(Date.now() + 47 * 3600e3), event: q().get('tixClaim') === 'over' ? { ...EV, ended: true, end_date: '2026-12-13' } : EV }),
    scan: () => {
      scanCount++
      const pick = q().get('tixScan')
      if (pick === 'offline') err(0, 'network', 'No connection')
      if (pick === 'not_staff') { const e = new Error('forbidden'); e.code = 'forbidden'; e.status = 403; e.body = { error: 'forbidden', result: 'not_staff', scan: scanResult('not_staff') }; throw e }   // v1.1: 403 carries scan.result
      return scanResult(pick || ['admit', 'reentry', 'not_paid'][(scanCount - 1) % 3])
    },
    // `admit` (§6.9). Offline manual admit (v1.2): { seat_id, offline: true, idempotency_key, at } and no scan_id.
    // ?tixManual=<code> makes it refuse: not_paid | refunded | void | expired | not_admissible | wrong_event | conflict. ?tixManual=replay answers replayed:true.
    admit: ({ body }) => {
      if (body.scan_id || !body.offline) return scanResult('reentry_admitted')
      if (!body.seat_id) err(400, 'validation', 'seat_id required')
      const mode = q().get('tixManual')
      const refuse = { not_paid: [409, 'not_paid', 'Not paid yet. Use Collected in person'], refunded: [409, 'refunded', 'Refunded'], void: [409, 'void', 'Cancelled'], expired: [410, 'expired', 'Expired'],
        not_admissible: [409, 'not_admissible', 'Not an entry ticket'], wrong_event: [409, 'wrong_event', 'Wrong event'], conflict: [409, 'conflict', 'This key was used for another seat'] }
      if (refuse[mode]) err(...refuse[mode])
      const seen = admitKeys.get(body.idempotency_key)
      if (seen && seen !== body.seat_id) err(409, 'conflict', 'This key was used for another seat')
      const replayed = !!seen || mode === 'replay'
      if (body.idempotency_key) admitKeys.set(body.idempotency_key, body.seat_id)
      return { ...scanResult('admit'), offline: true, manual: true, admitted_at: new Date(Number(body.at) || Date.now()).toISOString(), replayed }
    },
    refuse: ({ body }) => ({ ok: true, scan_id: body.scan_id, result: 'refused' }),
    collect: () => scanResult('admit_collected'),
    undo: ({ body }) => ({ ok: true, seat_id: body.seat_id, entry: { state: 'never', entries: 0 } }),
    guests: ({ query }) => {
      const mk = (n, seatId, name, tier, status, extra = {}) => ({ seat_id: seatId, view_id: `v${n}`, name, holder_short: name, seat_label: '1 of 1', tier_name: tier, status, paid_via: status === 'paid' ? 'stripe' : null,
        price_cents: tier === 'VIP' ? 4000 : 2000, discount_cents: tier === 'VIP' ? 0 : 500, paid_cents: status === 'paid' ? (tier === 'VIP' ? 4000 : 1500) : 0, owes_cents: status === 'reserved' ? (tier === 'VIP' ? 3500 : 1500) : 0,
        entry: { state: 'never', entries: 0 }, ...extra })
      const all = [
        mk(1, 'g1', 'Jordan D.', 'GA', 'paid', { entry: { state: 'in', entries: 1, first_at: '2026-12-13T03:42:00Z', last_at: '2026-12-13T03:42:00Z' } }),
        mk(2, 'g2', 'Kim M.', 'GA', 'paid'),
        mk(3, 'g3', 'Tre R.', 'VIP', 'reserved'),
        mk(4, 'g4', 'Alexis L.', 'GA', 'paid', { entry: { state: 'in', entries: 2, first_at: '2026-12-13T02:10:00Z', last_at: '2026-12-13T04:05:00Z' } }),
        mk(5, 'g5', 'Marcus B.', 'GA', 'free', { paid_cents: 0 }),
        mk(6, 'g6', 'Dana P.', 'VIP', 'refunded'),
      ]
      const needle = String(query?.q || '').toLowerCase()
      const guests = needle ? all.filter(g => g.holder_short.toLowerCase().includes(needle)) : all
      const head = query?.link_id ? { link: links.find(x => x.id === query.link_id) || links[0] } : { event: EV }   // v1.1: a pay link answers `link`
      return { ...head, counts: { in: 42, reentries: 3, paid: 118, reserved: 14 }, by_tier: [{ tier_name: 'GA', seats: 90, paid: 70, reserved: 14, in: 30 }, { tier_name: 'VIP', seats: 42, paid: 30, reserved: 6, in: 12 }], guests }
    },
    link: ({ query }) => { const l = links.find(x => x.slug === query.slug); if (!l) err(404, 'not_found', 'Link not found'); return { link: l, payments: true, mode: 'test' } },
    'link-pay': ({ body }) => ({ ok: true, checkout_url: null, order_id: 'order-9', amount_cents: 5000 * (body.qty || 1) }),
    'link-create': ({ body }) => { const l = { id: `link-${links.length + 1}`, slug: body.slug || String(body.title || 'link').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), status: 'open', quantity_left: body.quantity_total, paid_count: 0, paid_cents: 0, ...body }; l.url = `https://highenergy.app/pay/${l.slug}`; links.unshift(l); return { ok: true, link: l } },
    'link-update': ({ body }) => { const l = links.find(x => x.id === body.link_id); Object.assign(l, body); return { ok: true, link: l } },
    'link-close': ({ body }) => { const l = links.find(x => x.id === body.link_id); l.status = body.reopen ? 'open' : 'closed'; return { ok: true, link: l } },
    'link-mine': () => ({ totals: { paid_cents: 124000, sold: 31, refunded_cents: 5000 }, links }),
    'link-payments': ({ query }) => ({ link: links.find(x => x.id === query.link_id) || links[0], payments: [
      { order_id: 'o1', payer_short: 'Jordan D.', qty: 2, amount_cents: 10000, status: 'paid', paid_at: '2026-12-09T19:14:00Z', seat_ids: ['s1'], view_id: seats[0].view_id },
      { order_id: 'o2', payer_short: 'Kim M.', qty: 1, amount_cents: 5000, status: 'paid', paid_at: '2026-12-09T18:02:00Z', seat_ids: ['s2'], view_id: seats[0].view_id },
      { order_id: 'o3', payer_short: 'Tre R.', qty: 1, amount_cents: 5000, status: 'confirming', paid_at: iso(Date.now() - 30e3), seat_ids: ['s3'], view_id: seats[0].view_id },
      { order_id: 'o4', payer_short: 'Alexis L.', qty: 1, amount_cents: 5000, status: 'refunded', paid_at: '2026-12-09T02:40:00Z', seat_ids: ['s4'], view_id: seats[0].view_id },
      { order_id: 'o5', payer_short: 'Marcus B.', qty: 2, amount_cents: 10000, status: 'paid', paid_at: '2026-12-08T23:15:00Z', seat_ids: ['s5'], view_id: seats[0].view_id },
    ] }),
    'cancel-seat': ({ body }) => {
      const out = (body.seat_ids || []).map(find).filter(Boolean)
      if (!out.length) err(404, 'not_found', 'Ticket not found')
      for (const s of out) { if (s.status === 'paid') err(409, 'already_paid', 'Already paid. Ask the host for a refund'); s.status = 'void'; s.actions = { pay: false, send: false, revoke: false, show_qr: false, cancel: false } }
      return { ok: true, seats: out }
    },
    refund: ({ body }) => (q().get('tixRefund') === 'inperson' ? err(409, 'not_stripe', 'Collected in person · refund at the venue') : { ok: true, refund_status: 'succeeded', seats: (body.seat_ids || []).map(find).filter(Boolean) }),
  }
  // ── door links (api/_lib/doorLinks.js), for the screenshots: tixDoor=none (no link yet); the staff code is 123456 ──
  const doorQ = q().get('tixDoor') || ''
  const mins = (n) => iso(Date.now() + n * 60e3)
  let door = doorQ === 'none' ? null : { id: 'door-1', token: 'Xq7Lm2Pz9Kd4Wb8Rt1Ys5u', allow_collect: false, created_at: mins(-90), locked_until: null, url: 'https://highenergy.app/d/Xq7Lm2Pz9Kd4Wb8Rt1Ys5u' }
  let phones = door ? [
    { id: 'ph-1', staff_name: 'Jo', email_masked: 'j…@g…', device: 'iPhone · Safari', created_at: mins(-80), last_seen_at: mins(-2), expires_at: mins(600), scans: 37 },
    { id: 'ph-2', staff_name: null, email_masked: 'm…@y…', device: 'Android · Chrome', created_at: mins(-40), last_seen_at: mins(-6), expires_at: mins(600), scans: 12 },
  ] : []
  let codes = door ? [{ id: 'c-1', email_masked: 'd…@h…', staff_name: 'Dee', expires_at: mins(7) }] : []
  const doorState = () => ({ ends_at: '2026-12-14T15:00:00Z', link: door, phones, codes })
  const staffSession = () => ({ ok: true, staff_name: 'Jo', allow_collect: !!door?.allow_collect, expires_at: '2026-12-14T15:00:00Z', ctx: { kind: 'event', id: EV.id, title: EV.title, event_date: EV.event_date, venue: EV.venue || null } })
  const WORD = { paid: 'Paid', paid_discount: 'Paid', collected: 'Paid in person', free: 'Free', comp: 'Comp', reserved_owes: 'Not paid yet', refunded: 'Refunded' }
  const staffScanStub = (r) => {
    if (!r || typeof r !== 'object') return r
    const allowC = !!door?.allow_collect
    const d = r.deal || { kind: 'none' }
    return { ...r, counts: null, holder_photo_url: null, staff: true, seat: r.seat ? { seat_id: r.seat.seat_id, seat_label: r.seat.seat_label, status: r.seat.status, tier: r.seat.tier } : null,
      deal: d.kind === 'none' ? d : allowC && d.kind === 'reserved_owes' ? { ...d, detail: r.seat?.tier?.name || '' } : { kind: d.kind, line: WORD[d.kind] || '', detail: r.seat?.tier?.name || '', owes_cents: null },
      actions: (r.actions || []).filter(a => allowC || a !== 'collect') }
  }
  Object.assign(h, {
    'door-links': () => doorState(),
    'door-open': () => { door = { id: 'door-2', token: 'Np3Qr8Lm1Zx6Vc2Bn7Kj4w', allow_collect: false, created_at: iso(Date.now()), locked_until: null, url: 'https://highenergy.app/d/Np3Qr8Lm1Zx6Vc2Bn7Kj4w' }; return doorState() },
    'door-set': ({ body }) => { door = { ...door, allow_collect: !!body.allow_collect }; return doorState() },
    'door-off': () => { door = null; phones = []; codes = []; return doorState() },
    'door-phone-off': ({ body }) => { phones = phones.filter(p => p.id !== body.session_id); return doorState() },
    'door-send-code': ({ body }) => {
      const e = String(body.email || '').trim().toLowerCase(); const [u = '', dm = ''] = e.split('@')
      const masked = (u[0] || '?') + '…@' + (dm[0] || '?') + '…'
      codes = [{ id: 'c-' + Date.now(), email_masked: masked, staff_name: body.name || null, expires_at: mins(10) }, ...codes]
      return { sent: true, to: masked, staff_name: body.name || null, expires_at: mins(10) }
    },
    'door-activity': () => ({ rows: [
      { id: 'a1', at: mins(-2), result: 'admit', guest: 'Kim M.', tier_name: 'GA', by: 'Jo', staff: true },
      { id: 'a2', at: mins(-5), result: 'reentry_admitted', guest: 'Alexis L.', tier_name: 'GA', by: 'm…@y…', staff: true },
      { id: 'a3', at: mins(-9), result: 'not_paid', guest: 'Tre R.', tier_name: 'VIP', by: 'Jo', staff: true },
      { id: 'a4', at: mins(-14), result: 'admit', guest: 'Jordan D.', tier_name: 'GA', by: 'Host', staff: false },
    ], by_staff: [{ session_id: 'ph-1', name: 'Jo', admitted: 31, scans: 37 }, { session_id: 'ph-2', name: 'm…@y…', admitted: 10, scans: 12 }] }),
    'door-public': () => ({ state: q().get('tixDoorState') || 'open', locked_until: q().get('tixDoorState') === 'locked' ? mins(12) : null, signed_in: q().get('tixDoorIn') === '1',
      ctx: { kind: 'event', title: EV.title, event_date: EV.event_date, start_time: EV.start_time || null, venue: EV.venue || null } }),
    'door-redeem': ({ body }) => (String(body.code) === '123456' ? staffSession() : err(400, 'bad_code', 'That code didn’t work. Check the e-mail or ask the host for a new one.')),
    'door-session': () => staffSession(),
    'door-signout': () => ({ ok: true }),
  })
  const staffGuestsStub = (g) => ({ event: g.event ? { id: g.event.id, title: g.event.title, event_date: g.event.event_date, event_tz: g.event.event_tz || null } : null, link: g.link ? { id: g.link.id, title: g.link.title, date: g.link.date } : null,
    counts: null, by_tier: [], staff: true, guests: (g.guests || []).map(x => ({ seat_id: x.seat_id, holder_short: x.holder_short, name: x.holder_short, tier_name: x.tier_name, seat_label: x.seat_label, status: x.status, entry: x.entry,
      ...(door?.allow_collect ? { owes_cents: x.owes_cents } : {}) })) })
  return {
    async handle(action, req) {
      await new Promise(r => setTimeout(r, 120))
      const fn = h[action]
      if (!fn) err(404, 'engine_pending', 'unknown action')
      try {
        const out = structuredClone(fn({ query: {}, body: {}, ...req }))
        if (!req?.door) return out
        if (action === 'guests') return staffGuestsStub(out)
        return ['scan', 'admit', 'collect'].includes(action) ? staffScanStub(out) : out
      } catch (e) {
        const { TicketError } = await import('./ticketApi.js')
        throw new TicketError(e.code || 'error', e.message, e.status ?? 500, e.body)
      }
    },
  }
}
