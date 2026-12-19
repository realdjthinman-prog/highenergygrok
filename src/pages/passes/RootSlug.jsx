import { useEffect, useState, lazy, Suspense } from 'react'
import { useParams, useLocation, Navigate } from 'react-router-dom'
import PassLink from './PassLink'
import PackageShare from '../tix/PackageShare'
import NotFound from '../NotFound'
import { rootSlugOf } from '../../lib/passSlug'
import { eventSlugOf, resolveEventIdByRootSlug } from '../../lib/eventSlug'
import { resolveEventId } from '../../lib/eventMerge'
import { focusTarget } from '../../lib/shareSource'
import { useDesktop } from '../../lib/useMedia'
import { supabase } from '../../lib/supabase'

const EventPage = lazy(() => import('../EventPage'))

function EventSlugRoute({ slug }) {
  const location = useLocation()
  const desktop = useDesktop()
  const [state, setState] = useState({ done: false, id: null })

  useEffect(() => {
    let live = true
    setState({ done: false, id: null })
    resolveEventIdByRootSlug(slug, supabase).then(async (rawId) => {
      if (!live) return
      if (!rawId) { setState({ done: true, id: null }); return }
      const id = await resolveEventId(rawId, (fn, args) => supabase.rpc(fn, args))
      if (live) setState({ done: true, id: id || rawId })
    }, () => { if (live) setState({ done: true, id: null }) })
    return () => { live = false }
  }, [slug])

  if (!state.done) return null
  if (!state.id) return <NotFound />
  if (desktop) return <Suspense fallback={null}><EventPage id={state.id} /></Suspense>
  return <Navigate to={focusTarget(state.id, location.search)} replace />
}

// highenergy.app/<name>: serves named promoter pass links first (PassLink), and when not a pass, resolves an event-name
// address (e.g. highenergy.app/afroxmas-party) to that event. Reserved site paths never get here.
export default function RootSlug() {
  const { slug } = useParams()
  const raw = '/' + (slug || '')
  const passSlug = rootSlugOf(raw)
  const evSlug = eventSlugOf(raw)
  if (passSlug) return <PassLink key={passSlug} fallback={<PackageShare slug={passSlug} fallback={evSlug ? <EventSlugRoute slug={evSlug} /> : <NotFound />} />} />
  if (evSlug) return <EventSlugRoute slug={evSlug} />
  return <NotFound />
}
