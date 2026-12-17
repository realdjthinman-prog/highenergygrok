import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import { useFollows, followStore } from '../lib/follow'
import { catFollowItem, catFollowKey } from '../lib/categoryFollow'
import { CheckIcon, PlusIcon } from './Icons'
import SignInSheet from './SignInSheet'

// Follow / Following for a genre, holiday, event type or theme. Signed out: the sign-in sheet, then the follow goes through.
// Follows are in-app only (the "For you" rows, the profile list); no email or push is tied to them.
export default function FollowCategoryButton({ kind, slug, label, small = false, className = '' }) {
  const { user } = useAuth() || {}
  const follows = useFollows()
  const key = catFollowKey(slug)
  const on = follows.has(key, kind)
  const [ask, setAsk] = useState(false)
  const pending = useRef(false)
  useEffect(() => {
    if (!user || !pending.current) return
    pending.current = false
    setAsk(false)
    if (!followStore.has(key, kind)) followStore.follow(catFollowItem(kind, slug, label), kind)
  }, [user]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!key) return null
  const tap = () => {
    if (!user) { pending.current = true; setAsk(true); return }
    if (on) followStore.unfollow(key, kind)
    else followStore.follow(catFollowItem(kind, slug, label), kind)
  }
  const size = small ? 'h-9 px-3.5 text-[13px]' : 'h-11 px-5 text-sm'
  return (
    <>
      <button type="button" onClick={tap} aria-pressed={on} data-testid="cat-follow" aria-label={(on ? 'Following ' : 'Follow ') + label}
        className={'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition-transform active:scale-95 ' + size + ' ' + (on ? 'bg-raised text-foreground ring-1 ring-white/15' : 'bg-brand text-brand-fg') + ' ' + className}>
        {on ? <><CheckIcon width="15" height="15" /> Following{small ? ' ' + label : ''}</> : <><PlusIcon width="15" height="15" /> Follow{small ? ' ' + label : ''}</>}
      </button>
      {ask && !user && <SignInSheet title={'Sign in to follow ' + label} onClose={() => { pending.current = false; setAsk(false) }} />}
    </>
  )
}
