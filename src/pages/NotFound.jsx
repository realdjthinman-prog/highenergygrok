import { useEffect } from 'react'
import { pt } from '../lib/pointerCopy'
import { Link } from 'react-router-dom'

// Any path the app has no route for (old Replit-era links, typos). The server still answers 200 for unknown
// paths (single-page app), so keep this page out of the search index.
export default function NotFound() {
  useEffect(() => {
    const prev = document.title
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex'
    document.head.appendChild(meta)
    document.title = 'Page not found | High Energy Events'
    return () => { document.title = prev; meta.remove() }
  }, [])
  return (
    <div className="mx-auto max-w-xl">
      <section className="card p-5 space-y-4" aria-label="Page not found" data-testid="not-found">
        <div>
          <h2 className="font-display text-xl font-bold">Page not found</h2>
          <p className="mt-1 text-sm text-gray-400">{pt("That page doesn't exist (anymore). Swipe through what's happening in Detroit instead.")}</p>
        </div>
        <Link className="inline-flex min-h-[48px] items-center rounded-control bg-brand px-4 font-bold text-brand-fg" to="/">See events</Link>
      </section>
    </div>
  )
}
