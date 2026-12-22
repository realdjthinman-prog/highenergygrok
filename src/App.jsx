import { useEffect, useState, lazy, Suspense } from 'react'
import { useDesktop } from './lib/useMedia'
import { Routes, Route, Navigate, useParams, useLocation } from 'react-router-dom'
import { focusTarget } from './lib/shareSource'
import { parseAttribution, rememberTouch } from './lib/shareAttribution'
import AttributionTracker, { seenThisSession } from './components/AttributionTracker'
import { supabase } from './lib/supabase'
import { trackAction } from './lib/trackAction'
import { metaPixel } from './lib/metaPixel'
import { resolveEventId } from './lib/eventMerge'
import { useCanonical } from './lib/canonical'
import AppShell from './components/AppShell'
import Events from './pages/Events'
import Landing from './pages/Landing'
import CreateGate from './pages/CreateGate'
import AdminAccess from './pages/AdminAccess'
import AdminModeration from './pages/AdminModeration'
import AdminFlags from './pages/AdminFlags'
import AdminIdeas from './pages/AdminIdeas'
import AdminPosting from './pages/AdminPosting'
import AdminFeatured from './pages/AdminFeatured'
import AdminInvites from './pages/AdminInvites'
import AdminSignups from './pages/AdminSignups'
import MyTickets from './pages/MyTickets'
import Profile from './pages/Profile'
import Welcome from './pages/Welcome'
import DjApplyPage from './pages/DjApplyPage'
import VenueClaimPage from './pages/VenueClaimPage'
import PromoterApplyPage from './pages/PromoterApplyPage'
import Unsubscribe from './pages/Unsubscribe'
import EmailUnsubscribe from './pages/EmailUnsubscribe'
import SignIn from './pages/SignIn'
import InviteLanding from './pages/InviteLanding'
import ResetPassword from './pages/ResetPassword'
import MyEvents from './pages/MyEvents'
import RequireAuth from './components/RequireAuth'
import EventRecap from './pages/EventRecap'
import MemorialView from './pages/MemorialView'
import NotFound from './pages/NotFound'
import RootSlug from './pages/passes/RootSlug'
import EventCalendar from './pages/EventCalendar'
import MyCalendar from './pages/MyCalendar'
import ImportFlyers from './pages/ImportFlyers'
import ShareHistory from './pages/ShareHistory'
import Reserve from './pages/Reserve'
import Ticket from './pages/Ticket'
import TicketView from './pages/tix/TicketView'
import Claim from './pages/tix/Claim'
import PayPage from './pages/tix/PayPage'
import Door from './pages/tix/Door'
import DoorHome from './pages/tix/DoorHome'
import DoorJoin from './pages/tix/DoorJoin'
import { PayLinkList, PayLinkNew, PayLinkDetail } from './pages/tix/PayLinks'
import PartyRequests from './pages/tix/PartyRequests'
import PackagePage from './pages/tix/PackagePage'
import EventPackages from './pages/tix/EventPackages'
import PassLink from './pages/passes/PassLink'
const PassNew = lazy(() => import('./pages/passes/PassNew'))
const EventPasses = lazy(() => import('./pages/passes/EventPasses'))
const PassStats = lazy(() => import('./pages/passes/PassStats'))
const PassPartner = lazy(() => import('./pages/passes/PassStats').then((m) => ({ default: m.PassPartner })))
const PassAdmin = lazy(() => import('./pages/passes/PassAdmin'))
import { showToast } from './lib/toast'
import { getQuote } from './lib/ticketApi'
import { eventSoldOut } from './lib/tierStock'
const AdminShare = lazy(() => import('./pages/AdminShare'))
const ListingKit = lazy(() => import('./pages/ListingKit'))
const AdminAnalytics = lazy(() => import('./pages/AdminAnalytics'))
const AdminEmail = lazy(() => import('./pages/AdminEmail'))

// Clean share link /e/<id> -> the swiper, opened on that event. On desktop (lg+) it is the event's own two-column page instead.
const EventPage = lazy(() => import('./pages/EventPage'))
const DjFlyerSubmit = lazy(() => import('./pages/DjFlyerSubmit'))
function ShareRedirect() {
  const { id, slug } = useParams()
  const location = useLocation()
  const desktop = useDesktop()
  const [to, setTo] = useState(null)
  // a merged duplicate's old link goes to the event it was merged into
  useEffect(() => { let live = true; resolveEventId(id, (fn, args) => supabase.rpc(fn, args)).then(r => {
    if (!live) return
    // a visit that came in through a tagged share link (?utm_source=...&ref=..., or the older ?src=wa | copy | share | story | qr): counted as 'share_open',
    // and remembered on this device so a later RSVP / ticket / pass is credited to the channel and the promoter (lib/shareAttribution.js)
    const att = parseAttribution(location.search)
    if (att) {
      if (!seenThisSession(r + '|' + att.source + '|' + att.ref)) trackAction('share_open', { eventId: r, channel: att.source, ref: att.ref })
      rememberTouch(r, att)
    }
    // arrived from an invite link that is full / closed (?from=pass-full): a small note, never a count
    if (/[?&]from=pass-full\b/.test(location.search)) {
      const note = (sold) => showToast({ text: sold ? 'This event is sold out.' : 'That invite link is full, but you can still get in here.', ms: 6000 })
      getQuote(r).then((q) => note(eventSoldOut(q)), () => note(false))
    }
    setTo(r)
  }); return () => { live = false } }, [id])
  if (to === null) return null
  if (desktop) return <Suspense fallback={null}><EventPage id={to} pkg={slug ? slug.toLowerCase() : ''} /></Suspense>
  // ?src=story / ?src=qr (Story cards, QR codes) rides along so the source can be counted later
  // /e/<id>/<slug> (a package's share link, e.g. /e/<id>/birthday) opens the event with that package's form ready (EventSwiper reads ?package=)
  const target = focusTarget(to, location.search)
  return <Navigate to={slug ? `${target}${target.includes('?') ? '&' : '?'}package=${encodeURIComponent(slug.toLowerCase())}` : target} replace />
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
  const { pathname } = useLocation()
  useEffect(() => { metaPixel.pageView(pathname) }, [pathname])
  return (
    <AppShell>
      <AttributionTracker />
      <Routes>
        <Route path="/" element={<Events />} />
        <Route path="/e/:id" element={<ShareRedirect />} />
        <Route path="/e/:id/:slug" element={<ShareRedirect />} />
        <Route path="/create" element={<CreateGate />} />
        <Route path="/admin/access" element={<RequireAuth title="Sign in" blurb=""><AdminAccess /></RequireAuth>} />
        <Route path="/admin/moderation" element={<RequireAuth title="Sign in" blurb=""><AdminModeration /></RequireAuth>} />
        <Route path="/admin/flags" element={<RequireAuth title="Sign in" blurb=""><AdminFlags /></RequireAuth>} />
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
        <Route path="/unsubscribe" element={<Unsubscribe />} />
        <Route path="/email/unsubscribe" element={<EmailUnsubscribe />} />
        <Route path="/events/:id/recap" element={<EventRecap />} />
        <Route path="/memorial/:id" element={<MemorialView />} />
        <Route path="/events/:slug" element={<LegacyEventRedirect />} />
        <Route path="/rentals" element={<Navigate to="/dj/high-energy-sound" replace />} />
        <Route path="/genre/:slug" element={<Landing />} />
        <Route path="/this-weekend" element={<Landing />} />
        <Route path="/dj/flyers" element={<RequireAuth title="Sign in to share flyers" blurb="Verified DJs can share flyers they’re booked on or bulk-upload past flyers."><Suspense fallback={null}><DjFlyerSubmit /></Suspense></RequireAuth>} />
        <Route path="/:kindSeg/:slug" element={<LandingKind />} />
        {['/about', '/help', '/users/*', '/events'].map(p => <Route key={p} path={p} element={<Navigate to="/" replace />} />)}
        {/* highenergy.app/<pass name>: a named pass link's short form (fixed routes above always win) */}
        <Route path="/:slug" element={<RootSlug />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AppShell>
  )
}
