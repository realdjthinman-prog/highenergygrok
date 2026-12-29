import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import SearchSheet from './SearchSheet'
import DateChips from './DateChips'
import { closeSearch, openSearch, setQuery, showResults, useEventSearch } from '../lib/eventSearch'
import { SearchIcon, CloseIcon, MenuIcon, EventsIcon, CalendarIcon, TicketIcon, UserIcon, PlusIcon, CoinIcon, ShieldIcon, UsersIcon, CalendarCheckIcon, PencilIcon, GiftIcon, ScanIcon } from './Icons'
import { useAuth } from '../lib/auth'
import { engineOn } from '../lib/ticketApi'
import { useExit } from './FloatSheet'
import { useCurrentEvent } from '../lib/currentEvent'
import { useOwnedIds } from '../lib/ownedEvents'
import { canManageEvent } from '../lib/eventPerms'
import { showDoorMenu } from '../lib/doorHome'

// Phones, main events screen: two small round glass buttons float over the flyer's top corners. Search (top-left) and Menu
// (top-right). Each opens a panel that drops DOWN from its own button (top things float down; bottom sheets float up).
// Desktop keeps the old top bar, so this is md:hidden.
//
// Menu: Events, Calendar, My Tickets, Profile, Create. Create goes to /create, which already decides: signed out -> sign in
// (and back to /create), signed in without the posting role -> the request / upgrade screen, with the role -> the create flow.
export const MENU_ITEMS = [
  { to: '/', label: 'Events', Icon: EventsIcon, id: 'events' },
  { to: '/calendar', label: 'Calendar', Icon: CalendarIcon, id: 'calendar' },
  { to: '/tickets', label: 'My Tickets', Icon: TicketIcon, id: 'tickets' },
  { to: '/me/calendar', label: 'My calendar', Icon: CalendarCheckIcon, id: 'my-calendar' },
  { to: '/profile', label: 'Profile', Icon: UserIcon, id: 'profile' },
  { to: '/create', label: 'Create', Icon: PlusIcon, id: 'create', accent: true },
]
// Admins only (user, 2026-12-09): an Admin group with Pay links. Everyone else never sees it. Shown once the ticket engine is on.
export const ADMIN_MENU_ITEMS = [
  { to: '/admin/pay-links', label: 'Pay links', Icon: CoinIcon, id: 'pay-links' },
  { to: '/admin/party-requests', label: 'Party requests', Icon: UsersIcon, id: 'party-requests' },
  { to: '/admin/passes', label: 'Promoter passes', Icon: GiftIcon, id: 'passes' },
]

export function MenuPanel({ onClosed, buttonRef }) {
  const [closing, close] = useExit(onClosed, 150)
  const panel = useRef(null)
  const { pathname } = useLocation()
  const { user, isAdmin } = useAuth()
  const admin = isAdmin && engineOn()
  const owned = useOwnedIds()
  const { ev: curEv, openEdit } = useCurrentEvent()
  const canEdit = !!curEv && !!openEdit && canManageEvent(curEv, { userId: user?.id || null, isAdmin, owned })
  const showDoor = showDoorMenu({ user, isAdmin, owned, engine: engineOn() })
  useEffect(() => {
    const id = requestAnimationFrame(() => panel.current?.querySelector('a')?.focus({ preventScroll: true }))
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }
    window.addEventListener('keydown', onKey)
    const btn = buttonRef?.current
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey); btn?.focus?.({ preventScroll: true }) }
  }, [close, buttonRef])
  return (
    <>
      <div className={`top-drop-dim ${closing ? 'is-closing' : ''}`} onClick={close} aria-hidden="true" data-testid="menu-dim" />
      <nav ref={panel} aria-label="Menu" id="events-menu" data-testid="menu-panel" className={`top-drop top-drop-right ${closing ? 'is-closing' : ''}`}>
        {MENU_ITEMS.map((it, i) => (
          <Link key={it.id} to={it.to} onClick={close} data-testid={`menu-${it.id}`} style={{ '--i': i }}
            aria-current={pathname === it.to ? 'page' : undefined} className={`top-drop-row ${it.accent ? 'is-accent' : ''} ${pathname === it.to ? 'is-current' : ''}`}>
            <span className="top-drop-ico"><it.Icon width="20" height="20" /></span>
            <span className="text-[15px] font-semibold">{it.label}</span>
          </Link>
        ))}
        {canEdit && (
          <button type="button" onClick={() => { close(); openEdit(curEv) }} data-testid="menu-edit-event" style={{ '--i': MENU_ITEMS.length }} className="top-drop-row w-full text-left">
            <span className="top-drop-ico"><PencilIcon width="20" height="20" /></span>
            <span className="text-[15px] font-semibold">Edit event</span>
          </button>
        )}
        {/* Door (scanner, paid / reserved counts, guest list): admins and event owners. The event feed cards no longer carry a Door pill. */}
        {showDoor && (
          <Link to="/door" onClick={close} data-testid="menu-door" style={{ '--i': MENU_ITEMS.length + 1 }}
            aria-current={pathname === '/door' ? 'page' : undefined} className={'top-drop-row' + (pathname === '/door' ? ' is-current' : '')}>
            <span className="top-drop-ico"><ScanIcon width="20" height="20" /></span>
            <span className="text-[15px] font-semibold">Door</span>
          </Link>
        )}
        {admin && (
          <>
            <div className="mx-3 mt-1.5 flex items-center gap-1.5 border-t border-white/10 pb-1 pt-2.5 text-[10.5px] font-semibold uppercase tracking-wide text-white/40" data-testid="menu-admin"><ShieldIcon width="13" height="13" />Admin</div>
            {ADMIN_MENU_ITEMS.map((it, i) => (
              <Link key={it.id} to={it.to} onClick={close} data-testid={`menu-${it.id}`} style={{ '--i': MENU_ITEMS.length + i }} aria-current={pathname === it.to ? 'page' : undefined} className={`top-drop-row ${pathname === it.to ? 'is-current' : ''}`}>
                <span className="top-drop-ico"><it.Icon width="20" height="20" /></span>
                <span className="text-[15px] font-semibold">{it.label}</span>
              </Link>
            ))}
          </>
        )}
      </nav>
    </>
  )
}

function SearchPanel({ onClosed, chips = null }) {
  const { query } = useEventSearch()
  const input = useRef(null)
  const [closing, close] = useExit(() => { closeSearch(); onClosed() }, 150)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])
  return (
    <div role="search" data-testid="events-top-search" className={`top-drop top-drop-left top-drop-search ${closing ? 'is-closing' : ''}`}>
      <form className="flex items-center gap-2 pl-3 pr-1" onSubmit={(e) => { e.preventDefault(); input.current?.blur(); if (query.trim()) showResults() }}>
        <SearchIcon width="18" height="18" className="shrink-0 text-white/60" />
        <input ref={input} type="search" enterKeyHint="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Events, venues, performers" aria-label="Search events, venues, performers"
          className="h-11 min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-white/50 [&::-webkit-search-cancel-button]:appearance-none" />
        <button type="button" onClick={close} aria-label="Close search" data-testid="search-close" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/70">
          <CloseIcon width="18" height="18" />
        </button>
      </form>
      <DateChips className="px-3 pb-3 pt-0.5" />
      {chips}
    </div>
  )
}

// chips: the category chips row (Events.jsx), shown under the date chips; null before the categories SQL / nothing tagged.
export default function EventsTopControls({ chips = null }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const { open: searching } = useEventSearch()
  const { user, isAdmin } = useAuth()
  const owned = useOwnedIds()
  const { ev: curEv, openEdit } = useCurrentEvent()
  const canEdit = !!curEv && !!openEdit && canManageEvent(curEv, { userId: user?.id || null, isAdmin, owned })
  const menuBtn = useRef(null)
  const searchBtn = useRef(null)
  const toggleSearch = () => { if (searching) return; setMenuOpen(false); openSearch() }
  const toggleMenu = () => { if (searching) closeSearch(); setMenuOpen(o => !o) }
  return (
    <div className={`events-top-controls pointer-events-none md:hidden ${menuOpen ? 'is-open' : ''}`} data-testid="events-top-controls">
      <div className="relative">
        <button ref={searchBtn} type="button" onClick={toggleSearch} aria-expanded={searching} aria-label="Search events, venues, performers" data-testid="search-open"
          className="glass-btn pointer-events-auto">
          <span className="glass-round"><SearchIcon width="18" height="18" /></span>
        </button>
        {searching && <div className="pointer-events-auto"><SearchPanel onClosed={() => {}} chips={chips} /></div>}
      </div>
      <div className="relative flex items-center gap-1.5">
        {canEdit && (
          <button type="button" onClick={() => { setMenuOpen(false); openEdit(curEv) }} aria-label="Edit event" data-testid="header-edit-event"
            className="glass-btn pointer-events-auto">
            <span className="glass-round text-brand ring-1 ring-brand/35"><PencilIcon width="17" height="17" /></span>
          </button>
        )}
        <button ref={menuBtn} type="button" onClick={toggleMenu} aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? 'events-menu' : undefined} aria-label="Menu" data-testid="menu-open"
          className="glass-btn pointer-events-auto">
          <span className="glass-round"><MenuIcon width="18" height="18" /></span>
        </button>
        {menuOpen && <div className="pointer-events-auto"><MenuPanel buttonRef={menuBtn} onClosed={() => setMenuOpen(false)} /></div>}
      </div>
    </div>
  )
}

// Every other phone page: the same two glass buttons, fixed over the page's top corners. Search opens the search sheet
// (SearchSheet); the events screen keeps its own drop-down search.
export function PageTopControls() {
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const menuBtn = useRef(null)
  return (
    <div className={`events-top-controls page-top-controls pointer-events-none md:hidden ${menuOpen ? 'is-open' : ''}`} data-testid="page-top-controls">
      <button type="button" onClick={() => { setMenuOpen(false); setSearchOpen(true) }} aria-label="Search events, venues, performers" data-testid="search-open" className="glass-btn pointer-events-auto">
        <span className="glass-round"><SearchIcon width="18" height="18" /></span>
      </button>
      {/^\/calendar\/?$/i.test(pathname) && <div id="calendar-city-phone" className="he-calendar-city-phone" />}
      <div className="relative">
        <button ref={menuBtn} type="button" onClick={() => setMenuOpen(o => !o)} aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? 'events-menu' : undefined} aria-label="Menu" data-testid="menu-open" className="glass-btn pointer-events-auto">
          <span className="glass-round"><MenuIcon width="18" height="18" /></span>
        </button>
        {menuOpen && <div className="pointer-events-auto"><MenuPanel buttonRef={menuBtn} onClosed={() => setMenuOpen(false)} /></div>}
      </div>
      {searchOpen && <div className="pointer-events-auto"><SearchSheet onClose={() => setSearchOpen(false)} /></div>}
    </div>
  )
}
