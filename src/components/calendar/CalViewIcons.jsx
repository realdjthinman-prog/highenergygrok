// Calendar view icons, same 24px / 1.8 stroke set as Icons.jsx. PROTOTYPE.
const base = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
const Frame = () => <><rect x="3.5" y="4.5" width="17" height="16" rx="3" /><path d="M8 2.8v3.4M16 2.8v3.4" /></>
export const MonthViewIcon = (p) => (<svg {...base} {...p}><rect x="3.5" y="4.5" width="17" height="16" rx="3" /><path d="M3.5 9.8h17M3.5 15.2h17M9.2 9.8v10.7M14.8 9.8v10.7" /></svg>)
export const WeekViewIcon = (p) => (<svg {...base} {...p}><Frame /><path d="M3.5 9.5h17" /><path d="M7.5 15h9" strokeWidth="3.4" /></svg>)
export const DayViewIcon = (p) => (<svg {...base} {...p}><Frame /><path d="M3.5 9.5h17" /><rect x="9.6" y="12.6" width="4.8" height="4.8" rx="1.3" fill="currentColor" stroke="none" /></svg>)
export const RangeIcon = (p) => (<svg {...base} {...p}><path d="M4 5.5v13M20 5.5v13" /><path d="M7.8 12h8.4" /><path d="m10.6 8.9-3.1 3.1 3.1 3.1M13.4 8.9l3.1 3.1-3.1 3.1" /></svg>)
export const TodayIcon = (p) => (<svg {...base} {...p}><circle cx="12" cy="12" r="7.5" /><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" /><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6" /></svg>)
export const EmptyRangeIcon = (p) => (<svg {...base} width="30" height="30" {...p}><Frame /><path d="M3.5 9.5h17" /><path d="m9.5 13.2 5 5M14.5 13.2l-5 5" /></svg>)
