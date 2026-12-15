import PeriodCarousel from './PeriodCarousel'

// Months side by side; swipe left / right (see PeriodCarousel). Used by /calendar and /me/calendar.
export default function MonthCarousel({ months, initial, value, onChange, label, renderMonth }) {
  return <PeriodCarousel items={months} initial={initial} value={value} onChange={onChange} title={label} renderItem={renderMonth} noun="month" ariaLabel="Months" placeholderHeight={286} />
}
