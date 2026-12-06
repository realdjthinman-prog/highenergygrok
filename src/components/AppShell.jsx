import { NavLink, Link, useLocation } from 'react-router-dom'
import { EventsIcon, PlusIcon, TicketIcon, UserIcon } from './Icons'
import InstallPrompt from './InstallPrompt'
import UpdateToast from './UpdateToast'
import Toaster from './Toaster'
import { SearchButton, SearchField } from './HeaderSearch'
import { useEventSearch } from '../lib/eventSearch'

const TABS = [
  { to: '/', label: 'Events', Icon: EventsIcon, end: true },
  { to: '/create', label: 'Create', Icon: PlusIcon, accent: true },
  { to: '/tickets', label: 'My Tickets', Icon: TicketIcon },
  { to: '/profile', label: 'Profile', Icon: UserIcon },
]

function TopBar() {
  const { pathname } = useLocation()
  const { open: searching } = useEventSearch()
  const onEvents = pathname === '/'
  if (onEvents && searching) {
    return (
      <header className="sticky top-0 z-40 glass border-b border-border pt-[env(safe-area-inset-top)]">
        <SearchField />
      </header>
    )
  }
  return (
    <header className="sticky top-0 z-40 glass border-b border-border pt-[env(safe-area-inset-top)]">
      {/* Phones: 64px, profile on the left, wordmark centred (the original has it on the right), and on the events screen
          a Search icon on the right. Desktop keeps logo left + nav. */}
      <div className="relative mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4">
        <Link to="/profile" className="-ml-2 flex h-11 w-11 items-center justify-center rounded-md text-foreground md:hidden" aria-label="Profile">
          <UserIcon width="20" height="20" />
        </Link>
        <Link to="/" className="absolute left-1/2 flex min-h-[44px] shrink-0 -translate-x-1/2 items-center px-1 md:static md:left-auto md:order-first md:-ml-1 md:mr-0 md:translate-x-0" aria-label="High Energy Events home">
          <img src="/logo-wordmark.png" alt="High Energy" width="193" height="48" className="h-5 w-auto min-w-[60px] md:h-12" draggable="false" />
        </Link>
        {/* Desktop nav; on phones the bottom tab bar takes over. */}
        <nav className="ml-auto hidden md:flex items-center gap-1" aria-label="Main">
          {TABS.filter(t => !t.accent).map(({ to, label, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `px-4 min-h-[44px] inline-flex items-center rounded-control text-sm font-medium ${isActive ? 'text-brand bg-brand/10' : 'text-gray-300 hover:text-white hover:bg-white/5'}`}>
              {label}
            </NavLink>
          ))}
          <NavLink to="/create" className="ml-2 px-5 min-h-[44px] inline-flex items-center gap-1.5 rounded-control bg-brand text-brand-fg text-sm font-bold">
            <PlusIcon width="18" height="18" /> Create Event
          </NavLink>
        </nav>
        {onEvents && <SearchButton />}
      </div>
    </header>
  )
}

function TabBar() {
  return (
    <nav
      className="md:hidden fixed inset-x-0 bottom-0 z-40 glass border-t border-white/10 pb-[env(safe-area-inset-bottom)]"
      aria-label="Main"
    >
      <ul className="mx-auto grid h-14 max-w-md grid-cols-4 items-stretch">
        {TABS.map(({ to, label, Icon, end, accent }) => (
          <li key={to} className="flex">
            <NavLink to={to} end={end} className="flex flex-1 flex-col items-center justify-center gap-0.5 min-h-[44px] press" aria-label={label}>
              {({ isActive }) => accent ? (
                <>
                  {/* Fully inside the 56px bar (no longer raised above it) so it never covers the floating card actions. */}
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand text-brand-fg shadow-[0_4px_14px_hsl(var(--brand)/0.35)]">
                    <Icon width="20" height="20" />
                  </span>
                  <span className={`text-[10px] font-semibold ${isActive ? 'text-brand' : 'text-gray-400'}`}>{label}</span>
                </>
              ) : (
                <>
                  <Icon className={isActive ? 'text-brand' : 'text-gray-400'} />
                  <span className={`text-[10px] font-semibold ${isActive ? 'text-brand' : 'text-gray-400'}`}>{label}</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export default function AppShell({ children }) {
  const { pathname } = useLocation()
  return (
    <div className={pathname === '/' ? '' : 'min-h-[100dvh]'}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-brand focus:px-4 focus:py-2 focus:text-brand-fg">Skip to content</a>
      <TopBar />
      {/* key restarts the fade/slide-in on every route change; reduced-motion users get none (see index.css). */}
      <main id="main" key={pathname} className={`mx-auto ${pathname === '/' ? 'max-w-none' : 'animate-page-in max-w-5xl px-4 pt-4 pb-[calc(var(--tabbar)+1.5rem)] sm:px-6 sm:pt-6'}`}>
        {children}
      </main>
      <InstallPrompt />
      <UpdateToast />
      <Toaster />
      <TabBar />
    </div>
  )
}
