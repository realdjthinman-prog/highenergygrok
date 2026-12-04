import { useEffect, useRef } from 'react'
import { StarIcon } from './Icons'

// The carousel headings, as on the original highenergy.app: "Then" on the left, "Now" on the right, and the date
// groups (Yesterday, Tonight, Tomorrow, This weekend, Dec 14–20, ...) scrolling in between. The group holding the
// event on screen is highlighted; tapping one scrolls the carousel to its first event. Sentence case, one gold
// accent (today/tonight stay red like the original), counts kept quiet.
export default function TimelineTabs({ tabs, section, activeId, onTab, onThen, onNow, hasThen, followCount, onFollowing }) {
  const strip = useRef(null)

  // Keep the highlighted tab in view without scrolling the page itself.
  useEffect(() => {
    const el = strip.current?.querySelector('[data-active="true"]')
    const box = strip.current
    if (!el || !box) return
    const target = el.offsetLeft - (box.clientWidth - el.clientWidth) / 2
    box.scrollTo({ left: Math.max(0, target), behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [activeId])

  const section_ = (key, label, onClick, disabled) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-current={section === key ? 'true' : undefined}
      data-testid={`section-${key}`}
      className={`-mb-px min-h-[44px] shrink-0 border-b-2 px-2 text-sm font-semibold transition-colors disabled:opacity-30 ${section === key ? 'border-brand text-white' : 'border-transparent text-gray-500'}`}
    >
      {label}
    </button>
  )

  return (
    <nav aria-label="Jump to a date" className="mb-3 flex items-center gap-1 border-b border-white/[0.08]" data-testid="timeline-tabs">
      {hasThen && section_('then', 'Then', onThen)}
      <div ref={strip} className="relative flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map(t => {
          const active = t.id === activeId
          const hot = t.id === 'today' || t.id === 'tonight'
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onTab(t)}
              data-active={active}
              data-testid={`tab-${t.id}`}
              aria-pressed={active}
              className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors ${
                active ? (hot ? 'bg-red-500 text-white' : 'bg-brand text-brand-fg') : `bg-white/[0.06] ${hot ? 'text-red-300' : 'text-gray-300'}`
              }`}
            >
              {t.label}<span className="ml-1 text-[10px] opacity-60">{t.count}</span>
            </button>
          )
        })}
      </div>
      {followCount > 0 && (
        <button type="button" onClick={onFollowing} data-testid="jump-following" aria-label={`Jump to the next of ${followCount} upcoming events with entertainers you follow`} className="inline-flex min-h-[44px] shrink-0 items-center gap-1 px-2 text-xs font-medium text-brand">
          <StarIcon width="12" height="12" />{followCount}
        </button>
      )}
      {section_('now', 'Now', onNow)}
    </nav>
  )
}
