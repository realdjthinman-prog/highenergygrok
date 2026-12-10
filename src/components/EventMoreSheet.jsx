import FloatSheet from './FloatSheet'
import EventDetails from './EventDetails'

// "More" for one event: the full lineup, then the description exactly as the flyer / organizer wrote it. A floating sheet
// over the flyer (see FloatSheet): the card behind it does not move or resize. The report flag (signed-in non-owners) sits
// at the bottom.
export default function EventMoreSheet({ title, footer = null, onClose, ...rest }) {
  return (
    <FloatSheet label={`More about ${title}`} onClose={onClose} testid="more-sheet" dimTestid="more-dim">
      <EventDetails {...rest} />
      {footer && <div className="mt-3 flex justify-end">{footer}</div>}
    </FloatSheet>
  )
}
