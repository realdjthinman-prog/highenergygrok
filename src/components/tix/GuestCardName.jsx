// A guest's display name and small picture (user profiles phase 2 guest cards), or the text the list showed before when they have neither
// or the cards aren't available. card: { name, avatar } from useGuestCards, or null.
export default function GuestCardName({ card, fallback, size = 18 }) {
  const name = card?.name || fallback
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 align-middle">
      {card?.avatar && <img src={card.avatar} alt="" width={size} height={size} loading="lazy" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} data-testid="guest-card-photo" />}
      <span className="truncate">{name}</span>
    </span>
  )
}
