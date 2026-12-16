import { useParams } from 'react-router-dom'
import PassLink from './PassLink'
import NotFound from '../NotFound'
import { rootSlugOf } from '../../lib/passSlug'

// highenergy.app/<name>: the short form of a named pass link (/p/<name>). Every other route of the site is matched first (React Router ranks
// fixed paths above /:slug), reserved names never reach a pass (rootSlugOf), and a name that is not an open pass shows the normal Not Found page.
export default function RootSlug() {
  const { slug } = useParams()
  const s = rootSlugOf('/' + (slug || ''))
  if (!s) return <NotFound />
  return <PassLink key={s} fallback={<NotFound />} />
}
