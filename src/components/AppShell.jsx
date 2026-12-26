import { NavLink, Link, useLocation } from 'react-router-dom'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { clearTicketKeys } from '../lib/ticketKeys'
import { PlusIcon, UserIcon, CalendarCheckIcon, PencilIcon } from './Icons'
import { supabase } from '../lib/supabase'
import { savedStore } from '../lib/savedStore'
import { followStore } from '../lib/follow'
import { showToast } from '../lib/toast'
import { useAuth } from '../lib/auth'
import InstallPrompt from './InstallPrompt'
import UpdateToast from './UpdateToast'
import Toaster from './Toaster'
import ContactPrompt from './ContactPrompt'
import ProfileGate from './profile/ProfileGate'
import RolesMockBar from './RolesMockBar'
import { useShareSelection } from '../lib/shareStore'
const ShareOutSheet = lazy(() => import('./share/ShareSheet'))
function LazyShareOutSheet() { const { open } = useShareSelection(); return open ? <Suspense fallback={null}><LazyShareOutSheet /></Suspense> : null }
import ShareHost from './share/ShareHost'
import { SearchField } from './HeaderSearch'
import { SearchLauncher, AccountMenu } from './HeaderTools'
import SearchSheet from './SearchSheet'
import { openSearch, useEventSearch } from '../lib/eventSearch'
import { PageTopControls } from './EventsTopControls'
import PhoneBottomNav, { shouldShowPhoneBottomNav } from './PhoneBottomNav'
import { useCurrentEvent } from '../lib/currentEvent'
import { useOwnedIds } from '../lib/ownedEvents'
import { canManageEvent } from '../lib/eventPerms'

// Menu rule: the bottom bar is the app (universal features), the top bar is personal.
// Bottom: Events, the Event calendar (every event, public), My Tickets, Profile. Create Event is not in the main menu
// for regular users. Admins and approved promoters / venues (my_access().can_create) get a small + in the top bar,
// Create Event on desktop and on Profile; /create shows everyone else the request-access screen.
const TABS = [
  { to: '/', label: 'Events', end: true },
  { to: '/calendar', label: 'Calendar' },
  { to: '/tickets', label: 'My Tickets' },
  { to: '/profile', label: 'Profile' },
]

// Personal, top-right: My calendar (saved events) for everyone, no count badge (undecided); + Create for people who can post (phones; desktop has the
// labelled Create Event button in the same bar).
// Desktop only: the events screen has no ☰ menu, so "Edit event" sits in the top bar as a pencil icon, only for the
// event's creator or an admin, and only while one event is in view. Phones use the ☰ menu instead.
function DesktopEditEvent() {
  const { user, isAdmin } = useAuth()
  const owned = useOwnedIds()
  const { ev, openEdit } = useCurrentEvent()
  if (!ev || !openEdit || !canManageEvent(ev, { userId: user?.id || null, isAdmin, owned })) return null
  return (
    <button type="button" onClick={() => openEdit(ev)} aria-label="Edit event" title="Edit event" data-testid="top-edit-event"
      className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-md text-foreground md:flex">
      <PencilIcon width="20" height="20" />
    </button>
  )
}

function PersonalActions({ canCreate }) {
  return (
    <div className="-mr-2 flex items-center md:mr-0">
      <DesktopEditEvent />
      <NavLink to="/me/calendar" aria-label="My calendar" data-testid="top-my-calendar"
        className={({ isActive }) => `relative flex h-11 w-11 shrink-0 items-center justify-center rounded-md ${isActive ? 'text-brand' : 'text-foreground'}`}>
        <CalendarCheckIcon width="22" height="22" />
      </NavLink>
      {canCreate && (
        <NavLink to="/create" aria-label="Create event" data-testid="top-create"
          className="ml-0.5 flex h-11 w-11 shrink-0 items-center justify-center md:hidden">
          <span className="gold relative flex h-8 w-8 items-center justify-center rounded-full text-brand-fg"><PlusIcon width="18" height="18" /></span>
        </NavLink>
      )}
    </div>
  )
}

function TopBar() {
  const { pathname, key } = useLocation()
  const { canCreate } = useAuth()
  const { open: searching } = useEventSearch()
  const onEvents = pathname === '/'
  // Desktop search from every page: the events screen filters its own feed (the inline bar); any other page opens the search sheet (a top dialog at md+).
  const [sheet, setSheet] = useState(false)
  useEffect(() => { setSheet(false) }, [key])
  const launch = useCallback(() => { if (onEvents) openSearch(); else setSheet(true) }, [onEvents])
  // Phones: no top bar on any page (the floating search + ☰ buttons replace it, see EventsTopControls / PageTopControls).
  // Desktop keeps it (it holds the desktop nav).
  const phoneEvents = 'max-md:hidden'
  if (onEvents && searching) {
    return (
      <header className={`sticky top-0 z-40 glass border-b border-border pt-[env(safe-area-inset-top)] ${phoneEvents}`}>
        <SearchField />
      </header>
    )
  }
  return (
    <header className={`sticky top-0 z-40 glass border-b border-border pt-[env(safe-area-inset-top)] ${phoneEvents}`}>
      {sheet && <SearchSheet onClose={() => setSheet(false)} />}
      {/* Phones: 64px, profile on the left, wordmark centred (the original has it on the right), and on the events screen
          a Search icon on the right. Desktop keeps logo left + nav. */}
      <div className="relative mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 lg:max-w-6xl">
        <Link to="/profile" className="-ml-2 flex h-11 w-11 items-center justify-center rounded-md text-foreground md:hidden" aria-label="Profile">
          <UserIcon width="20" height="20" />
        </Link>
        <Link to="/" className="absolute left-1/2 flex min-h-[44px] shrink-0 -translate-x-1/2 items-center px-1 md:static md:left-auto md:order-first md:-ml-1 md:mr-0 md:translate-x-0" aria-label="High Energy Events home">
          <img src="/logo-wordmark.png" alt="High Energy" width="193" height="48" className="h-5 w-auto min-w-[60px] md:h-9 lg:h-12" draggable="false" />
        </Link>
        {/* Desktop nav; on phones the bottom tab bar takes over. */}
        <nav className="ml-auto hidden md:flex items-center gap-1" aria-label="Main">
          {TABS.map(({ to, label, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `px-2.5 lg:px-4 min-h-[44px] inline-flex items-center whitespace-nowrap rounded-control text-sm font-medium ${isActive ? 'text-brand bg-brand/10' : 'text-gray-300 hover:text-white hover:bg-white/5'}`}>
              {label}
            </NavLink>
          ))}
          {canCreate && (
            <NavLink to="/create" aria-label="Create Event" className="ml-1 lg:ml-2 px-3 lg:px-5 min-h-[44px] inline-flex items-center gap-1.5 whitespace-nowrap rounded-control bg-brand text-brand-fg text-sm font-bold">
              <PlusIcon width="18" height="18" /> <span className="max-lg:hidden">Create Event</span>
            </NavLink>
          )}
        </nav>
        <div className="flex items-center">
          <SearchLauncher onOpen={launch} />
          <PersonalActions canCreate={canCreate} />
          <AccountMenu />
        </div>
      </div>
    </header>
  )
}


// Keeps the saved-events store on the right account: device saves when signed out, the account's rows once signed in
// (device saves are pushed up on sign-in).
function SavedSync() {
  const { ready, user } = useAuth()
  const uid = user?.id || null
  useEffect(() => {
    if (!ready) return
    savedStore.attach(supabase, uid).then(() => {
      const n = savedStore.get().synced
      if (uid && n) showToast({ text: `${n} saved event${n > 1 ? 's' : ''} synced to your calendar`, ms: 3000 })
    })
    followStore.attach(supabase, uid)
  }, [ready, uid])
  return null
}

// Standalone ticket pages (shared links and the door) have their own header, like the mockups: no top bar or tab bar.
export const BARE = /^(\/(t|claim|pay|door)\/|\/e\/[^/]+\/pay(\/|$))/
// Sign-out clears every cached live-QR secret on this device (API_CONTRACT §4.3).
function TicketKeysSync() {
  const { ready, user } = useAuth()
  const was = useRef(null)
  useEffect(() => {
    if (!ready) return
    if (was.current && !user) clearTicketKeys()
    was.current = user?.id || null
  }, [ready, user])
  return null
}

export default function AppShell({ children }) {
  const { pathname, search } = useLocation()
  const bare = BARE.test(pathname)
  const hasBottomNav = !bare && shouldShowPhoneBottomNav(pathname, search)
  useEffect(() => {
    const root = document.documentElement
    if (hasBottomNav) root.removeAttribute('data-no-tabbar')
    else root.setAttribute('data-no-tabbar', '')
    return () => root.removeAttribute('data-no-tabbar')
  }, [hasBottomNav])
  return (
    <div className={pathname === '/' ? '' : 'min-h-[100dvh]'}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-brand focus:px-4 focus:py-2 focus:text-brand-fg">Skip to content</a>
      <SavedSync />
      <TicketKeysSync />
      {!bare && <TopBar />}
      {!bare && pathname !== '/' && <PageTopControls />}
      {/* key restarts the fade/slide-in on every route change; reduced-motion users get none (see index.css). */}
      <main id="main" key={pathname} className={`mx-auto ${pathname === '/' ? 'max-w-none' : bare ? 'animate-page-in max-w-5xl px-4 pb-8 pt-[calc(env(safe-area-inset-top)+0.75rem)]' : 'animate-page-in max-w-5xl lg:max-w-6xl px-4 pt-[calc(env(safe-area-inset-top)+3.5rem)] pb-[calc(var(--tabbar)+1.5rem)] sm:px-6 md:pt-6'}`}>
        {children}
      </main>
      {!bare && <PhoneBottomNav />}
      <InstallPrompt />
      <UpdateToast />
      <Toaster />
      <ContactPrompt />
      <ProfileGate />
      <RolesMockBar />
      <ShareHost />
      <ShareOutSheet />
    </div>
  )
}
