import { useEffect, useState, lazy, Suspense } from 'react'
import { useDesktop } from './lib/useMedia'
import { Routes, Route, Navigate, useParams, useLocation } from 'react-router-dom'
import { focusTarget } from './lib/shareSource'
import { parseAttribution, rememberTouch } from './lib/shareAttribution'
import AttributionTracker, { seenThisSession } from './components/AttributionTracker'
import { supabase } from './lib/supabase'
import { trackAction } from './lib/trackAction'
import { metaPixel } from './lib/metaPixel'
import { captureAdParams } from './lib/funnelConversion'
import { tiktokPixel } from './lib/tiktokPixel'
import { useCanonical } from './lib/canonical'
import AppShell from './components/AppShell'
import CityParamTracker from './components/CityParamTracker'
import Events from './pages/Events'
import RequireAuth from './components/RequireAuth'
import { showToast } from './lib/toast'
import { getQuote } from './lib/ticketApi'
import { eventSoldOut } from './lib/tierStock'
import { resolveEventIdCached } from './lib/events'

// Code-split every non-feed route so phone ad/share visitors never download admin, creator, door, import, or edit pages.
const Landing = lazy(() => import('./pages/Landing'))
const CityLanding = lazy(() => import('./pages/CityLanding'))
const CitiesIndexPage = lazy(() => import('./pages/CityLanding').then((m) => ({ default: m.CitiesIndexPage })))
const CreateGate = lazy(() => import('./pages/CreateGate'))
const AdminAccess = lazy(() => import('./pages/AdminAccess'))
const AdminModeration = lazy(() => import('./pages/AdminModeration'))
const AdminFlags = lazy(() => import('./pages/AdminFlags'))
const AdminDiscovery = lazy(() => import('./pages/AdminDiscovery'))
const AdminIdeas = lazy(() => import('./pages/AdminIdeas'))
const AdminPosting = lazy(() => import('./pages/AdminPosting'))
const AdminFeatured = lazy(() => import('./pages/AdminFeatured'))
const AdminInvites = lazy(() => import('./pages/AdminInvites'))
const AdminSignups = lazy(() => import('./pages/AdminSignups'))
const MyTickets = lazy(() => import('./pages/MyTickets'))
const Profile = lazy(() => import('./pages/Profile'))
const Welcome = lazy(() => import('./pages/Welcome'))
const DjApplyPage = lazy(() => import('./pages/DjApplyPage'))
const VenueClaimPage = lazy(() => import('./pages/VenueClaimPage'))
const PromoterApplyPage = lazy(() => import('./pages/PromoterApplyPage'))
const Unsubscribe = lazy(() => import('./pages/Unsubscribe'))
const EmailUnsubscribe = lazy(() => import('./pages/EmailUnsubscribe'))
const SignIn = lazy(() => import('./pages/SignIn'))
const InviteLanding = lazy(() => import('./pages/InviteLanding'))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))
const MyEvents = lazy(() => import('./pages/MyEvents'))
const EventRecap = lazy(() => import('./pages/EventRecap'))
const MemorialView = lazy(() => import('./pages/MemorialView'))
const NotFound = lazy(() => import('./pages/NotFound'))
const Refunds = lazy(() => import('./pages/Refunds'))
const Support = lazy(() => import('./pages/Support'))
const RootSlug = lazy(() => import('./pages/passes/RootSlug'))
const EventCalendar = lazy(() => import('./pages/EventCalendar'))
const MyCalendar = lazy(() => import('./pages/MyCalendar'))
const ImportFlyers = lazy(() => import('./pages/ImportFlyers'))
const ShareHistory = lazy(() => import('./pages/ShareHistory'))
const Reserve = lazy(() => import('./pages/Reserve'))
const Ticket = lazy(() => import('./pages/Ticket'))
const TicketView = lazy(() => import('./pages/tix/TicketView'))
const Claim = lazy(() => import('./pages/tix/Claim'))
const PayPage = lazy(() => import('./pages/tix/PayPage'))
const EventPayPage = lazy(() => import('./pages/tix/EventPayPage'))
const DoorChargePay = lazy(() => import('./pages/tix/DoorChargePay'))
const Door = lazy(() => import('./pages/tix/Door'))
const DoorHome = lazy(() => import('./pages/tix/DoorHome'))
const DoorJoin = lazy(() => import('./pages/tix/DoorJoin'))
const PayLinkList = lazy(() => import('./pages/tix/PayLinks').then((m) => ({ default: m.PayLinkList })))
const PayLinkNew = lazy(() => import('./pages/tix/PayLinks').then((m) => ({ default: m.PayLinkNew })))
const PayLinkDetail = lazy(() => import('./pages/tix/PayLinks').then((m) => ({ default: m.PayLinkDetail })))
const PartyRequests = lazy(() => import('./pages/tix/PartyRequests'))
const PackagePage = lazy(() => import('./pages/tix/PackagePage'))
const EventPackages = lazy(() => import('./pages/tix/EventPackages'))
const PromoterSocialShare = lazy(() => import('./pages/PromoterSocialShare'))
const PassLink = lazy(() => import('./pages/passes/PassLink'))
const PassNew = lazy(() => import('./pages/passes/PassNew'))
const EventPasses = lazy(() => import('./pages/passes/EventPasses'))
const PassStats = lazy(() => import('./pages/passes/PassStats'))
const PassPartner = lazy(() => import('./pages/passes/PassStats').then((m) => ({ default: m.PassPartner })))
const PassAdmin = lazy(() => import('./pages/passes/PassAdmin'))
const AdminShare = lazy(() => import('./pages/AdminShare'))
const ListingKit = lazy(() => import('./pages/ListingKit'))
const AdminAnalytics = lazy(() => import('./pages/AdminAnalytics'))
const AdminEmail = lazy(() => import('./pages/AdminEmail'))

// Clean share link /e/<id> -> the swiper, opened on that event. On desktop (lg+) it is the event's own two-column page instead.
const EventPage = lazy(() => import('./pages/EventPage'))
const DjFlyerSubmit = lazy(() => import('./pages/DjFlyerSubmit'))
function noteShareArrival(id, search) {
  return resolveEventIdCached(id).then((r) => {
    // a visit that came in through a tagged share link (?utm_source=...&ref=..., or the older ?src=wa | copy | share | story | qr): counted as 'share_open',
    // and remembered on this device so a later RSVP / ticket / pass is credited to the channel and the promoter (lib/shareAttribution.js)
    const att = parseAttribution(search)
    if (att) {
      if (!seenThisSession(r + '|' + att.source + '|' + att.ref)) trackAction('share_open', { eventId: r, channel: att.source, ref: att.ref })
      rememberTouch(r, att)
    }
    // arrived from an invite link that is full / closed (?from=pass-full): a small note, never a count
    if (/[?&]from=pass-full\b/.test(search)) {
      const note = (sold) => showToast({ text: sold ? 'This event is sold out.' : 'That invite link is full, but you can still get in here.', ms: 6000 })
      getQuote(r).then((q) => note(eventSoldOut(q)), () => note(false))
    }
    return r
  })
}

function ShareRedirect() {
  const { id, slug } = useParams()
  const location = useLocation()
  const desktop = useDesktop()
  const [to, setTo] = useState(null)
  // Phones go straight into the swiper (/?focus=<id>) without blocking on resolve_event_id; Events.jsx resolves any merged
  // duplicate in parallel with fetching the event itself, and attribution still records in the background.
  useEffect(() => {
    let live = true
    noteShareArrival(id, location.search).then((r) => { if (live && desktop) setTo(r) })
    return () => { live = false }
  }, [id, desktop, location.search])
  if (!desktop) {
    // ?src=story / ?src=qr (Story cards, QR codes) rides along so the source can be counted later
    // /e/<id>/<slug> (a package's share link, e.g. /e/<id>/birthday) opens the event with that package's form ready (EventSwiper reads ?package=)
    const target = focusTarget(id, location.search)
    return <Navigate to={slug ? `${target}${target.includes('?') ? '&' : '?'}package=${encodeURIComponent(slug.toLowerCase())}` : target} replace />
  }
  if (to === null) return null
  return <Suspense fallback={null}><EventPage id={to} pkg={slug ? slug.toLowerCase() : ''} /></Suspense>
}

// Old-site event address /events/<slug> (the server redirects it; this covers an installed app that answers offline-first).
// The old promoter address /p/<slug> when the name is not a pass link: the promoter page now lives at /promoter/<slug>.
function PromoterMoved() {
  const { slug } = useParams()
  return <Navigate to={'/promoter/' + encodeURIComponent(slug || '')} replace />
}

function LandingKind() {
  const { kindSeg } = useParams()
  // /p/<name> is a promoter's landing page AND a pass link's address: PassLink asks the API first and shows the promoter page when the name is not a pass
  if (kindSeg === 'p') return <PassLink fallback={<PromoterMoved />} />
  // occasion / type / c: the category pages (Landing.jsx); they send you back to the feed before the categories SQL.
  return ['dj', 'venue', 'promoter', 'occasion', 'type', 'c'].includes(kindSeg) ? <Landing /> : <Navigate to="/" replace />
}

// Alternate singular event address, used by the owner daily report and older links.
// Keep reservation, package and attribution parameters when opening the canonical event.
function SingularEventRedirect() {
  const { id, slug } = useParams()
  const location = useLocation()
  const path = '/e/' + encodeURIComponent(id || '') + (slug ? '/' + encodeURIComponent(slug) : '')
  return <Navigate to={path + location.search + location.hash} replace />
}

function LegacyEventRedirect() {
  const { slug } = useParams()
  const [to, setTo] = useState(null)
  useEffect(() => {
    let live = true
    supabase.from('events').select('id').eq('slug', slug).limit(1).then(({ data }) => {
      if (!live) return
      const id = data?.[0]?.id
      setTo(id ? `/?focus=${encodeURIComponent(id)}` : '/')
    }, () => { if (live) setTo('/') })
    return () => { live = false }
  }, [slug])
  if (to === null) return null
  return <Navigate to={to} replace />
}

export default function App() {
  useCanonical()
  // Meta Pixel PageView on public pages only; does nothing unless VITE_META_PIXEL_ID is set (src/lib/metaPixel.js)
  const { pathname, search } = useLocation()
  useEffect(() => { captureAdParams(search); metaPixel.pageView(pathname); tiktokPixel.pageView(pathname) }, [pathname, search])
  return (
    <AppShell>
      <AttributionTracker />
      <CityParamTracker />
      <Suspense fallback={null}><Routes>
        <Route path="/" element={<Events />} />
        <Route path="/e/:id" element={<ShareRedirect />} />
        <Route path="/e/:id/pay" element={<EventPayPage />} />
        {/* door charge: the guest scanned the door's custom-amount QR */}
        <Route path="/pay/door/:token" element={<DoorChargePay />} />
        <Route path="/e/:id/:slug" element={<ShareRedirect />} />
        <Route path="/create" element={<CreateGate />} />
        <Route path="/admin/access" element={<RequireAuth title="Sign in" blurb=""><AdminAccess /></RequireAuth>} />
        <Route path="/admin/moderation" element={<RequireAuth title="Sign in" blurb=""><AdminModeration /></RequireAuth>} />
        <Route path="/admin/flags" element={<RequireAuth title="Sign in" blurb=""><AdminFlags /></RequireAuth>} />
        <Route path="/admin/discovery" element={<RequireAuth title="Sign in" blurb=""><AdminDiscovery /></RequireAuth>} />
        <Route path="/admin/ideas" element={<RequireAuth title="Sign in" blurb=""><AdminIdeas /></RequireAuth>} />
        <Route path="/admin/social" element={<RequireAuth title="Sign in" blurb=""><AdminPosting /></RequireAuth>} />
        <Route path="/admin/featured" element={<RequireAuth title="Sign in" blurb=""><AdminFeatured /></RequireAuth>} />
        <Route path="/admin/invites" element={<RequireAuth title="Sign in" blurb=""><AdminInvites /></RequireAuth>} />
        <Route path="/admin/signups" element={<RequireAuth title="Sign in" blurb=""><AdminSignups /></RequireAuth>} />
        <Route path="/import" element={<RequireAuth title="Sign in to import your flyers" blurb="Connect your Instagram or Facebook and turn flyers into events."><ImportFlyers /></RequireAuth>} />
        <Route path="/shares" element={<RequireAuth title="Sign in to see your shares" blurb="Posts you shared to Instagram and Facebook show up here."><ShareHistory /></RequireAuth>} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/me/events" element={<RequireAuth title="Sign in to see your events" blurb=""><MyEvents /></RequireAuth>} />
        <Route path="/calendar" element={<EventCalendar />} />
        <Route path="/me/calendar" element={<MyCalendar />} />
        {/* /reserve/:id only redirects to the event card with ?reserve=1; a signed-out guest may open the picker there on paid events (guest checkout) */}
        <Route path="/reserve/:id" element={<Reserve />} />
        <Route path="/ticket/:token" element={<Ticket />} />
        {/* ticket engine (API_CONTRACT §5): the standalone seat page, the claim link, the payer's pay-link page, the door, admin pay links */}
        <Route path="/t/:id" element={<TicketView />} />
        <Route path="/claim/:token" element={<Claim />} />
        {/* birthday packages: the host's page (QR, invites, flyer approval, digital flyer) and the promoter's list for one event */}
        <Route path="/me/packages/:id" element={<RequireAuth title="Sign in" blurb=""><PackagePage /></RequireAuth>} />
        <Route path="/me/events/:id/packages" element={<RequireAuth title="Sign in" blurb=""><EventPackages /></RequireAuth>} />
          <Route path="/me/events/:id/share" element={<RequireAuth title="Sign in" blurb=""><PromoterSocialShare /></RequireAuth>} />
        {/* promoter passes: /p/<name> is the public link page; the rest need sign-in (the API decides who sees what) */}
        <Route path="/pass-stats" element={<Suspense fallback={null}><PassPartner /></Suspense>} />
        <Route path="/me/events/:id/passes" element={<RequireAuth title="Sign in" blurb=""><Suspense fallback={null}><EventPasses /></Suspense></RequireAuth>} />
        <Route path="/me/events/:id/passes/new" element={<RequireAuth title="Sign in" blurb=""><Suspense fallback={null}><PassNew /></Suspense></RequireAuth>} />
        <Route path="/me/passes" element={<Navigate to="/tickets" replace />} />
        <Route path="/me/passes/stats/:id" element={<RequireAuth title="Sign in" blurb=""><Suspense fallback={null}><PassStats /></Suspense></RequireAuth>} />
        <Route path="/admin/passes" element={<RequireAuth title="Sign in" blurb=""><Suspense fallback={null}><PassAdmin /></Suspense></RequireAuth>} />
        <Route path="/pay/:slug" element={<PayPage />} />
        {/* the Door hub from the main menu: pick an event, then /door/<id> */}
        <Route path="/door" element={<RequireAuth title="Sign in" blurb=""><DoorHome /></RequireAuth>} />
        <Route path="/door/:id" element={<RequireAuth title="Sign in" blurb=""><Door /></RequireAuth>} />
        {/* a door-link phone: no account, a one-time code from the host (api/_lib/doorLinks.js) */}
        <Route path="/d/:token" element={<DoorJoin />} />
        <Route path="/door/link/:linkId" element={<RequireAuth title="Sign in" blurb=""><Door /></RequireAuth>} />
        <Route path="/admin/party-requests" element={<RequireAuth title="Sign in" blurb=""><PartyRequests /></RequireAuth>} />
        <Route path="/admin/pay-links" element={<RequireAuth title="Sign in" blurb=""><PayLinkList /></RequireAuth>} />
        <Route path="/admin/pay-links/new" element={<RequireAuth title="Sign in" blurb=""><PayLinkNew /></RequireAuth>} />
        <Route path="/admin/pay-links/:id" element={<RequireAuth title="Sign in" blurb=""><PayLinkDetail /></RequireAuth>} />
        <Route path="/tickets" element={<MyTickets />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/profile/dj" element={<RequireAuth title="Sign in to claim your DJ page" blurb="Find your page, add your Instagram and we’ll verify you."><DjApplyPage /></RequireAuth>} />
        <Route path="/profile/promoter" element={<RequireAuth title="Sign in to claim your promoter page" blurb="Find your page, add your socials and we’ll verify you."><PromoterApplyPage /></RequireAuth>} />
        <Route path="/profile/venue" element={<RequireAuth title="Sign in to claim your venue" blurb="Find your venue, add its Instagram and we’ll verify you."><VenueClaimPage /></RequireAuth>} />
        <Route path="/welcome" element={<Welcome />} />
        {/* personal profile invites: highenergy.app/i/<code> */}
        <Route path="/i/:code" element={<InviteLanding />} />
        <Route path="/admin/analytics" element={<RequireAuth title="Sign in" blurb=""><Suspense fallback={null}><AdminAnalytics /></Suspense></RequireAuth>} />
        <Route path="/admin/events/:id/listings" element={<RequireAuth title="Sign in" blurb=""><Suspense fallback={null}><ListingKit /></Suspense></RequireAuth>} />
        <Route path="/admin/share" element={<RequireAuth title="Sign in" blurb=""><Suspense fallback={null}><AdminShare /></Suspense></RequireAuth>} />
        <Route path="/admin/email" element={<RequireAuth title="Sign in" blurb=""><Suspense fallback={null}><AdminEmail /></Suspense></RequireAuth>} />
        <Route path="/refunds" element={<Refunds />} />
        <Route path="/refund-policy" element={<Navigate to="/refunds" replace />} />
        <Route path="/support" element={<Support />} />
        <Route path="/unsubscribe" element={<Unsubscribe />} />
        <Route path="/email/unsubscribe" element={<EmailUnsubscribe />} />
        <Route path="/events/:id/recap" element={<EventRecap />} />
        <Route path="/memorial/:id" element={<MemorialView />} />
        <Route path="/events/:slug" element={<LegacyEventRedirect />} />
        <Route path="/event/:id" element={<SingularEventRedirect />} />
        <Route path="/event/:id/:slug" element={<SingularEventRedirect />} />
        <Route path="/rentals" element={<Navigate to="/dj/high-energy-sound" replace />} />
        <Route path="/cities" element={<CitiesIndexPage />} />
        <Route path="/city/:slug" element={<CityLanding />} />
        <Route path="/genre/:slug" element={<Landing />} />
        <Route path="/this-weekend" element={<Landing />} />
        <Route path="/dj/flyers" element={<RequireAuth title="Sign in to share flyers" blurb="Verified DJs can share flyers they’re booked on or bulk-upload past flyers."><Suspense fallback={null}><DjFlyerSubmit /></Suspense></RequireAuth>} />
        <Route path="/:kindSeg/:slug" element={<LandingKind />} />
        {['/about', '/help', '/users/*', '/events'].map(p => <Route key={p} path={p} element={<Navigate to="/" replace />} />)}
        {/* highenergy.app/<pass name>: a named pass link's short form (fixed routes above always win) */}
        <Route path="/:slug" element={<RootSlug />} />
        <Route path="*" element={<NotFound />} />
      </Routes></Suspense>
    </AppShell>
  )
}
