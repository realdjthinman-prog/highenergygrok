import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { rolloutItems, downloads } from '../lib/rollout'
import { flyerSrc } from '../lib/flyer'
import { FlyerLightboxMedia } from './FlyerMotion'

// The flyer lightbox with the promo rollout: main flyer + every promo flyer (strip), live / recap media for signed-in
// users, and downloads of approved audio / video for signed-in users.
export default function PromoRollout({ ev }) {
  const { user } = useAuth()
  const [media, setMedia] = useState([])
  const [sel, setSel] = useState('primary')
  useEffect(() => {
    let live = true
    setSel('primary'); setMedia([])
    if (!ev?.id || !(ev.media_count > 0)) return
    supabase.rpc('list_event_media', { p_event_id: ev.id }).then(({ data }) => { if (live && Array.isArray(data)) setMedia(data) }, () => {})
    return () => { live = false }
  }, [ev?.id, ev?.media_count, user?.id])
  const items = rolloutItems(ev, media, { signedIn: !!user })
  const cur = items.find(i => i.key === sel) || items[0]
  const dl = downloads(media, !!user)
  const stop = (e) => e.stopPropagation()
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3">
      <div className="flex min-h-0 w-full flex-1 items-center justify-center">
        {cur.gated
          ? <div className="card p-6 text-center text-sm" onClick={stop}><p className="mb-3">Live and recap videos are for signed-in users.</p>
              <Link to={`/signin?next=${encodeURIComponent(`/?focus=${ev.id}`)}`} className="touch rounded-control bg-brand px-4 font-bold text-brand-fg">Sign in to watch</Link></div>
          : <FlyerLightboxMedia key={cur.key} ev={cur.ev} />}
      </div>
      {items.length > 1 && (
        <div className="flex max-w-full gap-2 overflow-x-auto px-2 pb-1" onClick={stop} role="tablist" aria-label="Flyers and media" data-testid="promo-rollout">
          {items.map(i => (
            <button key={i.key} type="button" role="tab" aria-selected={i.key === cur.key} aria-label={i.label} onClick={() => setSel(i.key)}
              className={`relative h-20 w-16 shrink-0 overflow-hidden rounded-md ring-2 ${i.key === cur.key ? 'ring-brand' : 'ring-transparent opacity-70'}`}>
              <img src={flyerSrc(i.ev.flyer_url, { w: 320 })} alt="" className="h-full w-full object-cover" loading="lazy" />
              {i.kind === 'media' && <span className="absolute inset-x-0 bottom-0 bg-black/70 text-[10px]">{i.label}</span>}
            </button>
          ))}
        </div>
      )}
      {dl.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2" onClick={stop}>
          {dl.map(d => <a key={d.id} href={d.url} download target="_blank" rel="noopener noreferrer" className="touch rounded-control bg-raised px-3 text-xs">Download {d.label}</a>)}
        </div>
      )}
    </div>
  )
}
