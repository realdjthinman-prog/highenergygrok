import { useEffect, useState, lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useParams } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { resolveEventId } from './lib/eventMerge'
import AppShell from './components/AppShell'
import Events from './pages/Events'
import CreateEvent from './pages/CreateEvent'
import MyTickets from './pages/MyTickets'
import Profile from './pages/Profile'
import SignIn from './pages/SignIn'
import ResetPassword from './pages/ResetPassword'
import MyEvents from './pages/MyEvents'
import RequireAuth from './components/RequireAuth'
import EventRecap from './pages/EventRecap'
const AdminShare = lazy(() => import('./pages/AdminShare'))

// Clean share link /e/<id> -> the swiper, opened on that event.
function ShareRedirect() {
  const { id } = useParams()
  const [to, setTo] = useState(null)
  // a merged duplicate's old link goes to the event it was merged into
  useEffect(() => { let live = true; resolveEventId(id, (fn, args) => supabase.rpc(fn, args)).then(r => { if (live) setTo(r) }); return () => { live = false } }, [id])
  if (to === null) return null
  return <Navigate to={`/?focus=${encodeURIComponent(to)}`} replace />
}

export default function App() {
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Events />} />
        <Route path="/e/:id" element={<ShareRedirect />} />
        <Route path="/create" element={<RequireAuth><CreateEvent /></RequireAuth>} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/me/events" element={<RequireAuth title="Sign in to see your events" blurb=""><MyEvents /></RequireAuth>} />
        <Route path="/tickets" element={<MyTickets />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/admin/share" element={<RequireAuth title="Sign in to share flyers" blurb=""><Suspense fallback={null}><AdminShare /></Suspense></RequireAuth>} />
        <Route path="/events/:id/recap" element={<EventRecap />} />
      </Routes>
    </AppShell>
  )
}
