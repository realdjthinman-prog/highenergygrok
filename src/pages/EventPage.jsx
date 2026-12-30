import { supabase } from '../lib/supabase'
import { REFUND_POLICY_PATH, SUPPORT_EMAIL, SUPPORT_MAILTO } from '../lib/siteConfig'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { loadEventById } from '../lib/events'
import AiFlyerBadge from '../components/AiFlyerBadge'
import AnimatedFlyerBadge from '../components/AnimatedFlyerBadge'
import LinkOnlyGateBar from '../components/LinkOnlyGateBar'
import CreatorTicketsSheet from '../components/tix/CreatorTicketsSheet'
import { eventStatus, cardDateLine, dateLines, formatPrice, minPriceLabel } from '../lib/eventTime'
import { directionsUrl } from '../lib/maps'
import { eventTitle, calmTitle, looksLikeAddress, cityFromAddress } from '../lib/text'
import { listEventRecapStats } from '../lib/recapApi'
import { formatRecapBadge } from '../lib/recap'
import GoingCount from '../components/GoingCount'
import { recapSocialOn } from '../lib/recapSocial'
import { listEventGoingCounts } from '../lib/recapSocialApi'
import { flyerSrc, flyerSrcSet } from '../lib/flyer'
import { entertainersOf, useFollows } from '../lib/follow'
import { organizersOf } from '../lib/organizer'
import { promoterPath } from '../lib/pageUrls'
import { venuePagePath, promoterSocialsOf } from '../lib/entitySocials'
import SocialIconLinks from '../components/SocialIconLinks'
import { normalizeName } from '../lib/entertainers'
import { verifiedForCards } from '../lib/rolesApi'
import { useAuth } from '../lib/auth'
import { useOwnedIds } from '../lib/ownedEvents'
import { canManageEvent, isOwnEvent } from '../lib/eventPerms'
import { claimDjSubmittedEvent } from '../lib/djFlyersApi'
import { djFlyerErrorText } from '../lib/djFlyers'
import { ticketAction, sellsOnline } from '../lib/ticketAction'
import { engineOn } from '../lib/ticketApi'
import { useMyTickets } from '../lib/myTicketsStore'
import { heldFor, paidFor } from '../lib/rsvp'
import { trackAction } from '../lib/trackAction'
import { readAdParams } from '../lib/funnelConversion'
import { metaPixel } from '../lib/metaPixel'
import { tiktokPixel } from '../lib/tiktokPixel'
import { useShareActions } from '../lib/useShareActions'
import { saveFlyer } from '../lib/shareFlyer'
import StoryShareSheet from '../components/StoryShareSheet'
import { showToast } from '../lib/toast'
import { setCurrentEvent } from '../lib/currentEvent'
import { eventApprovalBadge } from '../lib/moderation'
import { visibilityBadgesFor } from '../lib/eventVisibility'
import { cleanTiers, tierDisplayName, tierZeroIsFree, rsvpTierIsFreeEntry, freeTierLabel } from '../lib/tiers'
import EventDetails from '../components/EventDetails'
import EventTitleRow from '../components/EventTitleRow'
import EventEditSheet from '../components/EventEditSheet'
import ReportButton from '../components/ReportButton'
import ShareSheet from '../components/ShareSheet'
import TicketSheet from '../components/TicketSheet'
import ReserveSheet from '../components/ReserveSheet'
import TierPickerSheet from '../components/tix/TierPickerSheet'
import { prefetchQuote } from '../lib/ticketApi'
import SignInSheet from '../components/SignInSheet'
import MediaViewer from '../components/MediaViewer'
import FlyerMotion from '../components/FlyerMotion'
import TicketCodeChip from '../components/TicketCodeChip'
import VerifiedMark from '../components/VerifiedMark'
import { computeEventSocialProof } from '../lib/socialProof'
import { MapPinIcon, CalendarIcon, ShareIcon, TicketIcon, CheckIcon, ScanIcon, PencilIcon } from '../components/Icons'
import { doorDay } from '../lib/doorDay'

// /e/:id on desktop (lg+): the whole event on one page. The flyer on the left (sticky), then the title, when, where, tickets, the lineup
// and the description on the right, all visible without the phone's "..." sheet. Phones and tablets never see this: /e/:id still
// redirects them to the swiper (App.jsx ShareRedirect). The actions reuse the phone's sheets (tickets, reserve, share, edit).
const NO_VERIFIED = { people: new Set() }

export default function EventPage({ id, pkg = '' }) {
  const [state, setState] = useState({ loading: true, ev: null, error: '', redirect: '' })
  const [edited, setEdited] = useState(null)
  useEffect(() => {
    let live = true
    setState({ loading: true, ev: null, error: '', redirect: '' }); setEdited(null)
    loadEventById(id).then(r => { if (live) setState({ loading: false, ev: r.ev || null, error: r.error || '', redirect: r.redirect || '' }) })
    return () => { live = false }
  }, [id])
  const ev = edited || state.ev
  if (state.redirect) return <Navigate to={state.redirect} replace />
  if (state.loading) return <Skeleton />
  if (state.error) return <Message title="We couldn’t load this event" body={state.error} />
  if (!ev) return <Message title="Event not found" body="It may have been removed, or the link is wrong." />
  return <Loaded ev={ev} pkg={pkg} onChanged={setEdited} />
}

function Skeleton() {
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]" aria-busy="true" aria-label="Loading event">
      <div className="skeleton aspect-[4/5] w-full !rounded-2xl" />
      <div className="space-y-4"><div className="skeleton h-10 w-3/4" /><div className="skeleton h-6 w-1/2" /><div className="skeleton h-6 w-2/5" /><div className="skeleton h-40 w-full" /></div>
    </div>
  )
}

function Message({ title, body }) {
  return (
    <div className="mx-auto max-w-md py-24 text-center">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="mt-2 text-muted-foreground">{body}</p>
      <Link to="/" className="mt-6 inline-flex min-h-[44px] items-center rounded-control bg-brand px-5 font-semibold text-brand-fg">See all events</Link>
    </div>
  )
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

function Loaded({ ev, pkg, onChanged }) {
  const now = useMemo(() => new Date(), [])
  const [params, setParams] = useSearchParams()
  const auth = useAuth()
  const { user, isAdmin, canCreate } = auth
  const uid = user?.id || null
  const owned = useOwnedIds()
  const follows = useFollows()
  const myTickets = useMyTickets(uid)
  const [verified, setVerified] = useState(NO_VERIFIED)
  const [editing, setEditing] = useState(false)
  const [editRow, setEditRow] = useState('')
  const [creatorTicketsOpen, setCreatorTicketsOpen] = useState(false)
  const [ticketOpen, setTicketOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [reserveOpen, setReserveOpen] = useState(false)
  const [signInOpen, setSignInOpen] = useState(false)
  const [viewer, setViewer] = useState(false)
  const [claiming, setClaiming] = useState(false)
  const [claimedHere, setClaimedHere] = useState(false)
  const [recapStat, setRecapStat] = useState(null)
  const socialOn = recapSocialOn()
  const [goingCount, setGoingCount] = useState(null)
  const ticketBtn = useRef(null)
  const shareBtn = useRef(null)

  const status = eventStatus(ev, now)
  const upcoming = status !== 'past'
  const [socialProof, setSocialProof] = useState(null)
  useEffect(() => {
    if (!ev?.id || !upcoming) { setSocialProof(null); return }
    let live = true
    supabase.rpc('public_event_social_proof', { p_event_id: ev.id }).then(({ data, error: err }) => {
      if (!live || err || !data) return
      const sold = Number(data.sold_count || 0)
      const badge = data.selling_fast
        ? { sellingFast: true, soldCount: sold, label: `Selling fast · ${sold.toLocaleString('en-US')} claimed` }
        : computeEventSocialProof({ soldCount: sold, capacity: null })
      setSocialProof(badge)
    }, () => {})
    return () => { live = false }
  }, [ev?.id, upcoming])
  useEffect(() => {
    let live = true
    if (upcoming || !ev?.id) { setRecapStat(null); return }
    listEventRecapStats([ev.id]).then(map => { if (live) setRecapStat(map[ev.id] || null) }, () => {})
    return () => { live = false }
  }, [ev?.id, upcoming])
  useEffect(() => {
    let live = true
    if (!socialOn || !upcoming || !ev?.id) { setGoingCount(null); return }
    listEventGoingCounts([ev.id]).then(map => { if (live) setGoingCount(Number(map[ev.id] || 0)) }, () => {})
    return () => { live = false }
  }, [ev?.id, upcoming, socialOn])
  const title = eventTitle(ev)
  const entertainers = entertainersOf(ev)
  const followedN = entertainers.filter(e => follows.has(e.key)).length
  const allFollowed = entertainers.length > 0 && followedN === entertainers.length
  const followLabel = allFollowed ? 'Following ' + (entertainers.length === 1 ? entertainers[0].name : entertainers.length + ' entertainers') + '. Click to unfollow'
    : 'Follow ' + (entertainers.length === 1 ? entertainers[0].name : 'all ' + entertainers.length + ' entertainers')
  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'
  const dateLine = cardDateLine(ev, now)
  const parts = dateLines(ev, now)
  const venueName = ev.venue ? calmTitle(ev.venue) : ''
  const venueIsAddress = looksLikeAddress(venueName)
  const city = ev.city || cityFromAddress(ev.venue_address)
  const addressText = ev.venue_address || (venueIsAddress ? venueName : '') || city || ''
  const showName = venueName && !venueIsAddress && norm(venueName) !== norm(addressText)
  const mapHref = directionsUrl(ev)
  const fine = [ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')
  const orgIds = new Map((ev.organizer_people || []).map(p => [normalizeName(p.name), p.id]))
  const byline = organizersOf(ev).map(name => ({ name, verified: !!verified.people.has(orgIds.get(normalizeName(name))), socials: promoterSocialsOf(ev, name) }))
  const venueTo = showName ? venuePagePath(venueName) : ''
  const act = ticketAction(ev, typeof window !== 'undefined' ? window.location.origin : '')
  const tiers = cleanTiers(ev.ticket_pricing_tiers)
  const badges = visibilityBadgesFor(ev, { userId: uid, isAdmin, owned })
  const approval = eventApprovalBadge(ev)
  const canReport = !!(ev.id && !(uid && isOwnEvent(ev, uid, owned)))
  const canEdit = canManageEvent(ev, { userId: uid, isAdmin, owned })
  const src = flyerSrc(ev.flyer_url, { w: 960 })
  const booked = act.mode === 'rsvp' && user ? heldFor(myTickets.list, ev.id) : 0
  // booked: warm the ticket sheet's quote so it opens straight on their tickets
  useEffect(() => { if (booked > 0 && engineOn()) prefetchQuote(ev.id) }, [booked, ev.id])
  const paid = booked > 0 ? paidFor(myTickets.list, ev.id) : false

  useEffect(() => { let live = true; verifiedForCards([ev]).then(v => { if (live) setVerified(v) }, () => {}); return () => { live = false } }, [ev])
  useEffect(() => {
    const prev = document.title
    document.title = title + ' | High Energy Events'
    return () => { document.title = prev }
  }, [title])
  // The top bar's pencil (owner / admin) edits this event, the same as on the swiper.
  const openEdit = useCallback((_, row = '') => { setEditRow(row || ''); setEditing(true) }, [])
  useEffect(() => { setCurrentEvent(ev, openEdit); return () => setCurrentEvent(null, null) }, [ev, openEdit])
  useEffect(() => {
    const t = setTimeout(() => { const utm = readAdParams(); trackAction('landing_view', { eventId: ev.id, channel: utm.utm_source || 'direct' }); metaPixel.viewContent({ id: ev.id, title: ev.title }); tiktokPixel.viewContent({ id: ev.id, title: ev.title }) }, 1200)
    return () => clearTimeout(t)
  }, [ev.id, ev.title])

  const openReserve = useCallback(() => {
    setShareOpen(false); setTicketOpen(false)
    trackAction('reserve_tap', { eventId: ev.id, channel: 'card' })
    // paid tickets: a signed-out guest opens the picker too (guest checkout, or sign in for the member price)
    if (!user && !(engineOn() && ev?.sell_tickets === true)) { setSignInOpen(true); return }
    setReserveOpen(true)
  }, [user, ev.id, ev?.sell_tickets])
  const closeReserve = useCallback(() => {
    setReserveOpen(false)
    if (params.get('reserve')) { const next = new URLSearchParams(params); next.delete('reserve'); setParams(next, { replace: true }) }
  }, [params, setParams])
  // /e/<id>?reserve=1 (back from sign-in) and /e/<id>/<package> open the reserve picker once, when allowed.
  const autoOpened = useRef(false)
  useEffect(() => {
    if (autoOpened.current || !act.rsvp || !upcoming) return
    if (params.get('reserve') === '1' || pkg) {
      autoOpened.current = true
      if (user || (!pkg && params.get('reserve') === '1' && engineOn() && ev?.sell_tickets === true)) setReserveOpen(true); else if (pkg) setSignInOpen(true)
    }
  }, [params, pkg, user, act.rsvp, upcoming])

  const say = (text) => showToast({ text, ms: 2600 })
  const sharer = useShareActions({ say })   // Send / WhatsApp / Facebook / X / Text / Copy: tagged links and counted taps (lib/useShareActions.js)
  const [storyOpen, setStoryOpen] = useState(false)
  const saveImage = async () => {
    say('Preparing the flyer…')
    const r = await saveFlyer(ev)
    if (r === 'downloaded' || r === 'shared') trackAction('share', { eventId: ev.id, channel: 'flyer_image', ref: sharer.ref })
    if (r === 'downloaded') say('Flyer saved to your downloads'); else if (r === 'failed') say('Couldn’t save this flyer')
  }
  const toggleOne = (e) => { if (follows.has(e.key)) { follows.unfollow(e.key); say('Unfollowed ' + e.name) } else { follows.follow(e); say('Following ' + e.name) } }
  const toggleAll = () => {
    if (!entertainers.length) return
    if (allFollowed) { follows.unfollowMany(entertainers.map(e => e.key)); say('Unfollowed them all') }
    else { follows.followMany(entertainers); say(entertainers.length === 1 ? 'Following ' + entertainers[0].name : 'Following ' + entertainers.length + ' entertainers') }
  }

  const cta = 'inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl px-7 text-base font-bold transition active:scale-[0.98]'
  const primary = cta + ' bg-brand text-brand-fg hover:brightness-110'
  const ticketCta = () => {
    if (!upcoming || cancelled || (!act.show && !canEdit)) return null
    if (booked > 0) {
      return (
        <button type="button" onClick={openReserve} data-testid="page-rsvp" data-booked={booked} className={cta + ' border border-brand/50 bg-brand/10 text-brand hover:bg-brand/15'}>
          <CheckIcon width="20" height="20" /> {booked === 1 ? 'Booked · 1 ticket' : 'Booked · ' + booked + ' tickets'}{paid ? ' · paid' : ''} <span className="text-sm font-medium opacity-80">Add another</span>
        </button>
      )
    }
    const text = act.mode === 'rsvp' && sellsOnline(ev, act)
      ? (act.pillText ? 'Buy tickets · ' + act.pillText : 'Buy tickets')
      : act.mode === 'rsvp' || !act.pillText ? (act.pillText ? 'Reserve · ' + act.pillText : 'Reserve') : 'Tickets · ' + act.pillText
    if (canEdit) return <button type="button" onClick={() => setCreatorTicketsOpen(true)} aria-haspopup="dialog" data-testid="page-creator-tickets" className={primary}><TicketIcon width="22" height="22" />{text}</button>
    if (act.mode === 'rsvp') return <button type="button" onClick={openReserve} aria-haspopup="dialog" data-testid="page-rsvp" className={primary}><TicketIcon width="22" height="22" />{text}</button>
    if (act.mode === 'link' && act.link.kind === 'internal') return <Link to={act.link.path} onClick={() => trackAction('ticket_tap', { eventId: ev.id, channel: 'link' })} data-testid="page-tickets" className={primary}><TicketIcon width="22" height="22" />{text}</Link>
    if (act.mode === 'link') return <a href={act.link.href} target="_blank" rel="noopener noreferrer" onClick={() => trackAction('ticket_tap', { eventId: ev.id, channel: 'link' })} data-testid="page-tickets" className={primary}><TicketIcon width="22" height="22" />{text}</a>
    if (act.mode === 'sheet') return <button ref={ticketBtn} type="button" onClick={() => { setShareOpen(false); setTicketOpen(true) }} aria-haspopup="dialog" data-testid="page-tickets" className={primary}><TicketIcon width="22" height="22" />{text}</button>
    return null
  }

  return (
    <article data-testid="event-page" data-status={status} aria-label={title}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <Link to="/" className="inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground" data-testid="page-back">← All events</Link>
        {canEdit && (
          <button type="button" onClick={() => openEdit(ev)} aria-label="Edit event" data-testid="page-header-edit"
            className="chrome inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-brand ring-1 ring-brand/35 transition active:scale-95">
            <PencilIcon width="16" height="16" /><span>Edit</span>
          </button>
        )}
      </div>
      <LinkOnlyGateBar ev={ev} canEdit={canEdit} onEdit={openEdit} className="mb-5" />
      {ev.submitted_by_dj_person_id && !ev.owner_id && !claimedHere && (auth?.access?.can_create || isAdmin) && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-control border border-brand/35 bg-brand/10 px-4 py-3" data-testid="claim-dj-event-bar">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">Are you the promoter or venue for this event?</p>
            <p className="text-xs text-muted-foreground">Claim it to manage tickets, prices, and edits. The DJ stays on the lineup.</p>
          </div>
          <button
            type="button"
            disabled={claiming}
            onClick={async () => {
              setClaiming(true)
              try {
                await claimDjSubmittedEvent(ev.id)
                setClaimedHere(true)
                showToast('Event claimed! Refreshing…')
                window.location.reload()
              } catch (e) {
                showToast(djFlyerErrorText(e))
              } finally {
                setClaiming(false)
              }
            }}
            className="min-h-[40px] shrink-0 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg disabled:opacity-50"
          >
            {claiming ? 'Claiming…' : 'Claim this event'}
          </button>
        </div>
      )}
      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] xl:gap-14">
        <div className="lg:sticky lg:top-24">
          {src ? (
            <button type="button" onClick={() => setViewer(true)} aria-label={'View the flyer for ' + title + ' full screen'} data-testid="page-flyer"
              className="relative block w-full overflow-hidden rounded-2xl border border-border bg-zinc-900 shadow-[0_18px_48px_rgb(0_0_0/0.55)] transition hover:border-brand/40">
              <img src={src} srcSet={flyerSrcSet(ev.flyer_url)} sizes="(min-width: 1280px) 480px, 416px" alt={'Flyer for ' + title} className={'block h-auto w-full ' + (upcoming ? '' : 'opacity-80')} />
              <FlyerMotion ev={ev} active near className={'absolute inset-0 h-full w-full object-contain ' + (upcoming ? '' : 'opacity-80')} />
              <AnimatedFlyerBadge ev={ev} className="absolute right-3 top-3 z-[2]" />
              <AiFlyerBadge ev={ev} className="absolute bottom-3 left-3 z-[1]" />
            </button>
          ) : <div className="flex aspect-[4/5] items-center justify-center rounded-2xl border border-border bg-zinc-900 text-sm text-zinc-600">No flyer</div>}
        </div>
        <div className="min-w-0 space-y-7">
          <header>
            <div className="mb-3 flex flex-wrap items-center gap-2 empty:hidden">
              {status === 'live' && <span className="rounded-full bg-brand px-3 py-1 text-xs font-bold uppercase tracking-wide text-brand-fg">Live now</span>}
              {cancelled && <span className="rounded-full bg-red-600 px-3 py-1 text-xs font-bold uppercase tracking-wide text-white">{ev.status === 'postponed' ? 'Postponed' : 'Cancelled'}</span>}
              {!upcoming && <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-white/80">This event has passed</span>}
              {badges.map(b => <span key={b.key} title={b.note} className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white/80">{b.label}</span>)}
              {approval && <span className={'rounded-full px-3 py-1 text-xs font-semibold ' + approval.tone}>{approval.label}</span>}
            </div>
            <EventTitleRow
              as="h1"
              title={title}
              titleTestId="page-title"
              bylineTestId="page-byline"
              hasByline={byline.length > 0}
              titleClassName="text-4xl font-bold leading-tight tracking-tight text-foreground xl:text-5xl"
              inlineBylineClassName="gap-x-1.5 text-sm text-muted-foreground"
              stackedBylineClassName="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground"
              gap={16}
              minInlineWidth={110}
              byline={byline.map((b, i) => {
                const to = promoterPath(b.name)
                return (
                  <span key={b.name} className="inline-flex min-w-0 items-center gap-1">
                    {i > 0 && <span className="shrink-0" aria-hidden="true">·</span>}
                    {to
                      ? <Link to={to} className="min-w-0 truncate underline decoration-muted-foreground/40 underline-offset-2 hover:text-foreground">{b.name}</Link>
                      : <span className="min-w-0 truncate">{b.name}</span>}
                    {b.verified && <VerifiedMark roles={['promoter']} size={12} className="shrink-0" />}
                    <SocialIconLinks socials={b.socials} name={b.name} className="ml-0.5" />
                  </span>
                )
              })}
            />
          </header>

          <section aria-label="When and where" className="space-y-4 rounded-2xl border border-border bg-white/[0.03] p-5">
            <div className="flex items-start gap-3">
              <CalendarIcon width="22" height="22" className="mt-0.5 shrink-0 text-brand" />
              <div className="min-w-0" data-testid="page-when">
                {parts.length > 1
                  ? <ul className="space-y-1">{parts.map(p => <li key={p.date} className="text-base font-semibold text-foreground">{p.text}</li>)}</ul>
                  : <p className="text-lg font-semibold text-foreground">{dateLine}</p>}
                {fine && <p className="mt-1 text-sm text-muted-foreground">{fine}</p>}
                {socialOn && upcoming && goingCount > 0 && (
                  <div className="mt-2"><GoingCount eventId={ev.id} count={goingCount} testid="page-going-count" /></div>
                )}
              </div>
            </div>
            {(showName || addressText || venueName) && (
              <div className="flex items-start gap-3">
                <MapPinIcon width="22" height="22" className="mt-0.5 shrink-0 text-brand" />
                <div className="min-w-0" data-testid="page-where">
                  {showName && (
                    <p className="flex flex-wrap items-center gap-1.5 text-base font-semibold text-foreground">
                      {venueTo
                        ? <Link to={venueTo} data-testid="page-venue-link" aria-label={venueName + ', venue page'} className="underline decoration-muted-foreground/40 underline-offset-2 hover:text-brand">{venueName}</Link>
                        : <span>{venueName}</span>}
                      <SocialIconLinks socials={ev.venue_socials} name={venueName} />
                    </p>
                  )}
                  {(addressText || (!showName && venueName)) && <p className={showName ? 'text-sm text-muted-foreground' : 'text-base font-semibold text-foreground'}>{addressText || venueName}</p>}
                  {mapHref && <a href={mapHref} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-[32px] items-center text-sm font-medium text-brand underline-offset-2 hover:underline">Get directions</a>}
                </div>
              </div>
            )}
          </section>

          <section aria-label="Tickets" className="space-y-4" data-testid="page-tickets-section">
            {upcoming && !cancelled && (tiers.length > 0 || act.show) && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Tickets</h2>
                  {socialProof && (
                    <span
                      data-testid="event-social-proof"
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${socialProof.sellingFast ? 'bg-brand/15 text-brand ring-1 ring-brand/40' : 'bg-white/[0.07] text-white/80'}`}
                    >
                      {socialProof.label}
                    </span>
                  )}
                </div>
                {tiers.length > 0 && (
                  <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border" data-testid="page-tiers">
                    {tiers.map((t, i) => (
                      <li key={t.id || i} className="flex items-center justify-between gap-4 px-5 py-3.5">
                        <span className="min-w-0 truncate text-base text-foreground">{tierDisplayName(t.name) || 'General'}</span>
                        <span className="shrink-0 text-base font-semibold text-foreground">{t.price === null || t.price === undefined ? '' : (Number(t.price) === 0 ? (tierZeroIsFree(t) || rsvpTierIsFreeEntry(t, ev) ? freeTierLabel(ev) : '') : formatPrice(t.price))}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {tiers.length === 0 && minPriceLabel(ev) && <p className="text-base text-foreground">{minPriceLabel(ev)}</p>}
              </>
            )}
            <div className="relative flex flex-wrap items-center gap-3">
              {ticketCta()}
              {act.codeChip && upcoming && <TicketCodeChip code={act.codeChip} />}
              <button ref={shareBtn} type="button" onClick={() => { setTicketOpen(false); setShareOpen(true) }} aria-haspopup="dialog" data-testid="page-share"
                className={cta + ' border border-border bg-white/[0.04] text-foreground hover:border-brand/50'}>
                <ShareIcon width="20" height="20" /> Share
              </button>
              {/* the host's own event, around event day: straight to the door (scanner, guest list, Door staff) */}
              {canEdit && engineOn() && ev.id && doorDay(ev) && (
                <Link to={'/door/' + encodeURIComponent(ev.id)} data-testid="page-door" className={cta + ' border border-brand/50 bg-brand/15 text-brand'}><ScanIcon width="20" height="20" /> Door</Link>
              )}
              {!upcoming && (
                <Link to={'/events/' + ev.id + '/recap'} data-testid="page-recap" className={cta + ' border border-border text-foreground hover:border-brand/50'}>
                  <span>See the recap</span>
                  {formatRecapBadge(recapStat) && (
                    <span className="ml-1 rounded-full bg-brand/15 px-2 py-0.5 text-xs font-semibold text-brand">{formatRecapBadge(recapStat)}</span>
                  )}
                </Link>
              )}
            </div>
          </section>

          {(entertainers.length > 0 || ev.description || ev.special_details) && (
            <section aria-label="About this event" className="rounded-2xl border border-border bg-white/[0.03] p-5" data-testid="page-details">
              <EventDetails entertainers={entertainers} follows={follows} verified={verified} onToggleFollow={toggleOne} onToggleAll={toggleAll}
                allFollowed={allFollowed} followedN={followedN} followLabel={followLabel} description={ev.description} details={ev.special_details} />
            </section>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/50" data-testid="page-support-line">
            <span>Questions? <a href={SUPPORT_MAILTO} className="text-brand underline underline-offset-2">{SUPPORT_EMAIL}</a> · <Link to={REFUND_POLICY_PATH} className="underline underline-offset-2 hover:text-white/80">Refund policy</Link></span>
            {canReport && <ReportButton ev={ev} userId={uid} />}
          </div>
        </div>
      </div>

      {viewer && <MediaViewer ev={ev} placeholder={src} onClose={() => setViewer(false)} />}
      {ticketOpen && act.mode === 'sheet' && (
        <TicketSheet onGet={() => trackAction('ticket_tap', { eventId: ev.id, channel: 'sheet_get' })} tiers={act.tiers} link={act.link} rsvpPath={act.rsvpPath}
          onReserve={act.rsvp ? openReserve : null} onClose={() => setTicketOpen(false)} returnFocusRef={ticketBtn} codeChip={act.codeChip} />
      )}
      {shareOpen && (
        <ShareSheet hasFlyer={!!ev.flyer_url} onFriend={() => sharer.send(ev)} onSave={saveImage} onCopy={() => sharer.copy(ev)} onWhatsApp={ev.id ? () => sharer.whatsapp(ev) : null}
          onFacebook={ev.id ? () => sharer.facebook(ev) : null} onX={ev.id ? () => sharer.x(ev) : null} onSms={ev.id ? () => sharer.sms(ev) : null}
          onSocial={null} onStory={ev.id ? () => setStoryOpen(true) : null} onQr={null} onClose={() => setShareOpen(false)} returnFocusRef={shareBtn} />
      )}
      {storyOpen && <StoryShareSheet ev={ev} onClose={() => setStoryOpen(false)} />}
      {reserveOpen && (user || (engineOn() && ev?.sell_tickets === true)) && (engineOn() ? <TierPickerSheet ev={ev} onClose={closeReserve} initialPackage={pkg} /> : <ReserveSheet ev={ev} onClose={closeReserve} />)}
      {signInOpen && !user && <SignInSheet onClose={() => setSignInOpen(false)} />}
      {editing && <EventEditSheet ev={ev} initialRow={editRow} onClose={() => { setEditing(false); setEditRow('') }} onChanged={(next) => { onChanged(next); }} />}
      {creatorTicketsOpen && (
        <CreatorTicketsSheet
          ev={ev}
          onClose={() => setCreatorTicketsOpen(false)}
          onAddTickets={() => openEdit(ev, 'tickets')}
          onPreviewReserve={act.rsvp ? openReserve : null}
        />
      )}
    </article>
  )
}
