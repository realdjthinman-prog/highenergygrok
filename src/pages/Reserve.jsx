import { Navigate, useParams } from 'react-router-dom'

// /reserve/:id - kept for old links and for the sign-in round trip (RequireAuth sends signed-out users to sign in and back
// here). The reserve form is now a compact bottom sheet on the event card, so this just opens the card with the sheet.
export default function Reserve() {
  const { id } = useParams()
  return <Navigate to={`/?focus=${encodeURIComponent(id)}&reserve=1`} replace />
}
