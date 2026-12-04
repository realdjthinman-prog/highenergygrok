import { StarIcon } from './Icons'

// The original highenergy.app tab strip (events-page.tsx 2563-2647), class for class:
//   [Then]  [ date pills, scrolling ]  [Now]
// Then / Now: font-extrabold uppercase with an underline only (never a chip); exactly one is underlined, following the
// event on screen (Then for events dated before today in Detroit, Now otherwise). Then only exists when there are past
// pills. Date pills: `active` = the one last clicked (solid), `highlighted` = the one holding the event on screen (tinted,
// bordered), otherwise idle. Today / Tonight are red. The lone synthetic "Upcoming" tab is never drawn.
// Deviation: a small "followed" jump button sits before Now (our follow feature; the original has none).
export default function TimelineTabs({
  tabs, activeSection, activeTab, highlightedTab, onTab, onThen, onNow, followCount, onFollowing, stripRef,
}) {
  const dateTabs = tabs.filter(t => t.id !== 'upcoming')
  const hasPast = dateTabs.some(t => t.section === 'then')

  const sectionBtn = (section, label, onClick, testid) => {
    const isActive = activeSection === section
    return (
      <button
        type="button"
        onClick={onClick}
        data-testid={testid}
        aria-current={isActive ? 'true' : undefined}
        className={`whitespace-nowrap border-b-2 px-2.5 py-1 text-sm font-extrabold uppercase tracking-tight transition-all duration-150 ${
          isActive ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground/60 hover:text-foreground/80'
        }`}
      >
        {label}
      </button>
    )
  }

  const renderTab = (tab) => {
    const isActive = activeTab === tab.id
    const isHighlighted = !isActive && highlightedTab === tab.id
    const isUrgent = tab.id === 'tonight' || tab.id === 'today'
    return (
      <button
        key={tab.id}
        type="button"
        data-tab-id={tab.id}
        data-testid={`tab-${tab.id}`}
        onClick={() => onTab(tab)}
        className={`whitespace-nowrap rounded px-3 py-1 text-[11px] font-medium tracking-tight transition-all duration-150 ${
          isActive
            ? isUrgent ? 'bg-red-500 text-white shadow-sm' : 'bg-primary text-primary-foreground shadow-sm'
            : isHighlighted
              ? isUrgent ? 'border border-red-500/40 bg-red-500/15 text-red-400' : 'border border-primary/30 bg-primary/10 text-primary'
              : isUrgent ? 'border border-red-500/20 text-red-500 hover:bg-red-500/10' : 'border border-border/40 text-muted-foreground hover:bg-muted/80'
        }`}
      >
        {tab.label}
        <span className={`ml-1 text-[9px] ${isActive ? 'opacity-70' : 'opacity-50'}`}>{tab.count}</span>
      </button>
    )
  }

  return (
    <nav aria-label="Jump to a date" className="mx-auto w-full max-w-xl px-4 pb-1 pt-3" data-testid="timeline-tabs">
      <div ref={stripRef} className="flex items-center">
        {hasPast && <div className="flex-shrink-0">{sectionBtn('recent', 'Then', onThen, 'section-then')}</div>}
        <div className="scrollbar-hide mx-1.5 min-w-0 flex-1 scroll-smooth overflow-x-auto">
          <div className="flex min-w-max items-center gap-1.5">{dateTabs.map(renderTab)}</div>
        </div>
        {followCount > 0 && (
          <button type="button" onClick={onFollowing} data-testid="jump-following" aria-label={`Jump to the next of ${followCount} upcoming events with entertainers you follow`} className="mr-1 inline-flex flex-shrink-0 items-center gap-0.5 px-1 py-1 text-[11px] font-medium text-primary">
            <StarIcon width="11" height="11" />{followCount}
          </button>
        )}
        <div className="flex-shrink-0">{sectionBtn('upcoming', 'Now', onNow, 'section-now')}</div>
      </div>
    </nav>
  )
}
