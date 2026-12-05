import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { ClapperboardIcon } from '../components/Icons'

// /events/:id/recap - placeholder. The Recap button on past cards links here; the real page (reviews, comments, recap
// media) is not designed yet. Shows the event so the link never lands on a blank page.
export default function EventRecap() {
  const { id } = useParams()
  const [ev, setEv] = useState(null)
  useEffect(() => {
    let live = true
    supabase.from('events').select('id,title,flyer_url,event_date,venue').eq('id', id).maybeSingle()
      .then(({ data }) => { if (live && data) setEv(data) }, () => {})
    return () => { live = false }
  }, [id])
  const title = ev ? eventTitle(ev) : ''
  return (
    <section className="mx-auto max-w-md py-8 text-center" data-testid="recap-placeholder">
      {ev?.flyer_url && <img src={flyerSrc(ev.flyer_url, { w: 320 })} alt="" className="mx-auto mb-5 w-32 rounded-xl shadow-lg" />}
      <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary"><ClapperboardIcon width="28" height="28" /></span>
      <h1 className="font-display text-xl font-bold uppercase tracking-wide">Recap coming soon</h1>
      {title && <p className="mt-1 text-sm text-muted-foreground">{title}</p>}
      <p className="mt-3 text-sm text-gray-400">Reviews, comments and recap photos and videos from this night will live here.</p>
      <Link to={`/e/${encodeURIComponent(id)}`} className="mt-6 inline-flex min-h-[44px] items-center rounded-control bg-brand px-5 font-semibold text-brand-fg">Back to the event</Link>
    </section>
  )
}
