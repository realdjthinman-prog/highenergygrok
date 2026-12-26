import { NavLink, useLocation } from 'react-router-dom'

// Phone bottom navigation bar (approved home-button + v5 mockups).
// Shown on phones (md:hidden) on the category landing (/), Calendar (/calendar), My Tickets (/tickets), and Profile (/profile).
// First tab is always Home with the house icon, returning to the events landing.

const TABS = [
  {
    to: '/',
    label: 'Home',
    end: true,
    testId: 'bottom-tab-home',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 10.8 12 4.2l8 6.6" />
        <path d="M6.4 9.6V19a1 1 0 0 0 1 1h3.1v-5h3v5h3.1a1 1 0 0 0 1-1V9.6" />
      </svg>
    ),
  },
  {
    to: '/calendar',
    label: 'Calendar',
    end: false,
    testId: 'bottom-tab-calendar',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3.5" y="5" width="17" height="15" rx="3" />
        <path d="M8 3v4M16 3v4M3.5 10h17" />
      </svg>
    ),
  },
  {
    to: '/tickets',
    label: 'My Tickets',
    end: false,
    testId: 'bottom-tab-tickets',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3.5 9V7.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2V9a2.5 2.5 0 0 0 0 5v2.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V14a2.5 2.5 0 0 0 0-5Z" />
        <path d="M14.5 6v12" strokeDasharray="1.5 2.5" />
      </svg>
    ),
  },
  {
    to: '/profile',
    label: 'Profile',
    end: false,
    testId: 'bottom-tab-profile',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="8.5" r="3.7" />
        <path d="M4.5 20c.9-3.6 3.9-5.5 7.5-5.5s6.6 1.9 7.5 5.5" />
      </svg>
    ),
  },
]

export function shouldShowPhoneBottomNav(pathname, search = '') {
  if (pathname === '/calendar' || pathname === '/tickets' || pathname === '/profile') return true
  if (pathname === '/') {
    const p = new URLSearchParams(search)
    return !p.get('focus')
  }
  return false
}

export default function PhoneBottomNav() {
  const { pathname, search } = useLocation()
  if (!shouldShowPhoneBottomNav(pathname, search)) return null

  return (
    <nav className="he-bottomnav md:hidden" aria-label="Main" data-testid="phone-bottom-nav">
      {TABS.map(t => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end}
          data-testid={t.testId}
          onClick={() => {
            if (t.to === '/' && pathname === '/') {
              const scroller = document.querySelector('[data-landing-scroll]')
              if (scroller) scroller.scrollTo({ top: 0, behavior: 'smooth' })
              else window.scrollTo({ top: 0, behavior: 'smooth' })
            }
          }}
          className={({ isActive }) => 'he-bottomnav-tab' + (isActive ? ' on' : '')}
        >
          {t.icon}
          <span>{t.label}</span>
        </NavLink>
      ))}
    </nav>
  )
}
