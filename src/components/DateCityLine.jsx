// Landing card date line with the event's city at the end: "Thu, Dec 31 · 8PM · Detroit".
// One line only. The date and time never shrink; when the line is too narrow, only the city is cut with "…".
// Pass the existing date-line classes as className so the styling is unchanged.
export default function DateCityLine({ date, city, className = '' }) {
  if (!date) return null
  return (
    <p className={'flex min-w-0 overflow-hidden whitespace-nowrap ' + className}>
      <span data-when="" className="he-cat-date-when shrink-0">{date}</span>
      {city ? <span data-city="" className="min-w-0 truncate"> · {city}</span> : null}
    </p>
  )
}
