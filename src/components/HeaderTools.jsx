import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { SearchIcon, ChevronDownIcon, ShieldIcon } from './Icons'
import { MENU_ITEMS, ADMIN_MENU_ITEMS } from './EventsTopControls'
import { useOwnedIds } from '../lib/ownedEvents'
import { showDoorMenu } from '../lib/doorHome'
import { useAuth } from '../lib/auth'
import { displayPhone, userPhone } from '../lib/phoneNumber'
import { accountContactLine } from '../lib/phoneAuth'
import { engineOn } from '../lib/ticketApi'
import { isSearchHotkey, menuIndex } from '../lib/headerKeys'
import '../desktop-header.css'

// Desktop header tools (md and up; the phone header is a different component and is not touched by this file):
//  - SearchLauncher: a search field-shaped button on every page. The "/" key or Cmd/Ctrl+K opens the same thing.
//  - AccountMenu: Sign in when signed out; when signed in, a menu with the account's pages and Sign out.

export function SearchLauncher({ onOpen }) {
  useEffect(() => {
    const mq = window.matchMedia?.('(min-width: 768px)')
    const onKey = (e) => {
      if (!mq?.matches || !isSearchHotkey(e)) return
      e.preventDefault()
      onOpen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onOpen])
  return (
    <>
      <button type="button" onClick={onOpen} aria-label="Search events, venues, performers" data-testid="search-open"
        className="hdr-search hidden h-10 items-center gap-2 rounded-md border border-border bg-white/[0.04] px-3 text-sm text-muted-foreground xl:flex xl:w-56">
        <SearchIcon width="16" height="16" className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">Search events…</span>
        <kbd className="shrink-0 rounded border border-border px-1.5 text-[11px] leading-5 text-muted-foreground/80">/</kbd>
      </button>
      <button type="button" onClick={onOpen} aria-label="Search events, venues, performers" data-testid="search-open-compact"
        className="hdr-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-foreground xl:hidden">
        <SearchIcon width="22" height="22" />
      </button>
    </>
  )
}

function initialOf(user) {
  const m = user?.user_metadata || {}
  const s = String(m.full_name || m.name || user?.email || '').trim() || (user?.phone ? '#' : '?')
  return (s[0] || '?').toUpperCase()
}

export function AccountMenu() {
  const { ready, user, isAdmin, canCreate, signOut } = useAuth()
  const { pathname, search, key } = useLocation()
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  const btn = useRef(null)
  const panel = useRef(null)
  const admin = isAdmin && engineOn()
  const owned = useOwnedIds()   // Door in the menu: admins and event owners

  useEffect(() => { setOpen(false) }, [key])
  useEffect(() => {
    if (!open) return
    const items = () => Array.from(panel.current?.querySelectorAll('a,button') || [])
    const onDown = (e) => { if (root.current && !root.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.current?.focus(); return }
      const list = items()
      const i = menuIndex(e.key, list.indexOf(document.activeElement), list.length)
      if (i >= 0) { e.preventDefault(); list[i].focus() }
    }
    const onFocusOut = (e) => { if (root.current && e.relatedTarget && !root.current.contains(e.relatedTarget)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    const r = root.current
    r?.addEventListener('focusout', onFocusOut)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); r?.removeEventListener('focusout', onFocusOut) }
  }, [open])

  if (!ready) return <span className="h-10 w-10" aria-hidden="true" />
  if (!user) {
    const next = encodeURIComponent(pathname + search)
    return (
      <Link to={'/signin?next=' + next} data-testid="account-signin"
        className="hdr-icon ml-1 inline-flex h-10 items-center rounded-md border border-border px-4 text-sm font-semibold text-foreground">
        Sign in
      </Link>
    )
  }
  const label = user.user_metadata?.full_name || user.user_metadata?.name || user.email || displayPhone(userPhone(user)) || 'Account'
  const rows = [
    { to: '/profile', label: 'Profile', id: 'profile' },
    { to: '/me/events', label: 'My events', id: 'my-events' },
    { to: '/tickets', label: 'My tickets', id: 'tickets' },
    { to: '/me/calendar', label: 'My calendar', id: 'my-calendar' },
    { to: '/me/passes', label: 'My passes', id: 'my-passes' },
    ...(showDoorMenu({ user, isAdmin, owned, engine: engineOn() }) ? [{ to: '/door', label: 'Door', id: 'door' }] : []),
  ]
  return (
    <div ref={root} className="relative ml-1">
      <button ref={btn} type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="menu" aria-controls="account-menu"
        aria-label={'Account menu, ' + label} data-testid="account-button"
        className="hdr-icon flex h-10 items-center gap-1 rounded-full pl-1 pr-2 text-foreground">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand/15 text-sm font-bold text-brand">{initialOf(user)}</span>
        <ChevronDownIcon width="14" height="14" className={'text-muted-foreground transition-transform ' + (open ? 'rotate-180' : '')} />
      </button>
      {open && (
        <div ref={panel} id="account-menu" role="menu" aria-label="Account" data-testid="account-menu"
          className="hdr-menu absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-xl border border-border bg-[#14110a] py-1.5 shadow-2xl">
          <div className="border-b border-border px-4 pb-2.5 pt-2">
            <div className="truncate text-sm font-semibold text-foreground">{label}</div>
            {accountContactLine(user) && label !== accountContactLine(user) && <div className="truncate text-xs text-muted-foreground">{accountContactLine(user)}</div>}
          </div>
          {rows.map(it => (
            <Link key={it.id} to={it.to} role="menuitem" data-testid={'account-' + it.id} className="hdr-row">{it.label}</Link>
          ))}
          {canCreate && <Link to="/create" role="menuitem" data-testid="account-create" className="hdr-row font-semibold text-brand">Create event</Link>}
          {admin && (
            <>
              <div className="mx-4 mt-1 flex items-center gap-1.5 border-t border-border pb-1 pt-2.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                <ShieldIcon width="13" height="13" /> Admin
              </div>
              {ADMIN_MENU_ITEMS.map(it => <Link key={it.id} to={it.to} role="menuitem" data-testid={'account-' + it.id} className="hdr-row">{it.label}</Link>)}
            </>
          )}
          <button type="button" role="menuitem" data-testid="account-signout" onClick={() => { setOpen(false); signOut() }}
            className="hdr-row mt-1 w-full border-t border-border pt-2.5 text-left text-muted-foreground">Sign out</button>
        </div>
      )}
    </div>
  )
}
