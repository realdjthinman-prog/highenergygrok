// What the flyer printed about tickets, shown the same way on Create and Edit (inside the Tickets section): the price line as printed
// ("Flyer says: $15 before 12") and the table-reservation block. Both show nothing when the flyer had nothing; nothing is invented.
export function FlyerSays({ value }) {
  const v = String(value ?? '').trim()
  return v ? <p className="text-xs text-gray-400" data-testid="flyer-says">Flyer says: <span className="text-gray-200">{v}</span></p> : null
}

export function TableReservations({ info }) {
  if (!info || !(info.text || info.contact || info.url)) return null
  return (
    <div className="rounded-card border border-white/10 p-4 text-sm" data-testid="table-reservations">
      <p className="mb-1 font-medium">Table reservations</p>
      {info.text && <p className="text-gray-300">{info.text}</p>}
      {info.contact && <p className="text-gray-400">Contact: {info.contact}</p>}
      {info.url && <p className="text-gray-400">{info.url}</p>}
    </div>
  )
}
