// One row under the card title: city on the left, date and time right-aligned.
// The date and time keep their full width; the city takes the remaining space and truncates.
export default function CityDateRow({ city, date, className = '', cityClassName, dateClassName }) {
  if (!city && !date) return null
  return (
    <div data-card-meta="" className={'flex w-full min-w-0 items-baseline justify-between gap-2 ' + className}>
      {city ? <p data-card-city="" className={'min-w-0 flex-1 truncate text-left ' + cityClassName}>{city}</p> : null}
      {date ? <p data-card-date="" className={'ml-auto shrink-0 whitespace-nowrap text-right ' + dateClassName}>{date}</p> : null}
    </div>
  )
}
