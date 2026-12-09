import { useEffect, useState } from 'react'
import { Routes, Route, Navigate, useParams } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { resolveEventId } from './lib/eventMerge'
import AppShell from './components/AppShell'
import Events from './pages/Events'
import CreateGate from './pages/CreateGate'
import AdminAccess from './pages/AdminAccess'
import AdminModeration from './pages/AdminModeration'
import AdminFlags from './pages/AdminFlags'
import AdminIdeas from './pages/AdminIdeas'
import MyTickets from './pages/MyTickets'
import Profile from './pages/Profile'
import SignIn from './pages/SignIn'
import ResetPassword from './pages/ResetPassword'
import MyEvents from './pages/MyEvents'
import RequireAuth from './components/RequireAuth'
import EventRecap from './pages/EventRecap'
import MemorialView from './pages/MemorialView'
import EventCalendar from './pages/EventCalendar'
import MyCalendar from './pages/MyCalendar'
import ImportFlyers from './pages/ImportFlyers'
import Reserve from './pages/Reserve'
import Ticket from './pages/Ticket'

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
        <Route path="/create" element={<CreateGate />} />
        <Route path="/admin/access" element={<RequireAuth title="Sign in" blurb=""><AdminAccess /></RequireAuth>} />
        <Route path="/admin/moderation" element={<RequireAuth title="Sign in" blurb=""><AdminModeration /></RequireAuth>} />
        <Route path="/admin/flags" element={<RequireAuth title="Sign in" blurb=""><AdminFlags /></RequireAuth>} />
        <Route path="/admin/ideas" element={<RequireAuth title="Sign in" blurb=""><AdminIdeas /></RequireAuth>} />
        <Route path="/import" element={<RequireAuth title="Sign in to import your flyers" blurb="Connect your Instagram or Facebook and turn flyers into events."><ImportFlyers /></RequireAuth>} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/me/events" element={<RequireAuth title="Sign in to see your events" blurb=""><MyEvents /></RequireAuth>} />
        <Route path="/calendar" element={<EventCalendar />} />
        <Route path="/me/calendar" element={<MyCalendar />} />
        <Route path="/reserve/:id" element={<RequireAuth title="Sign in to reserve" blurb="Reservations are tied to your account, so you can find your ticket again under My Tickets."><Reserve /></RequireAuth>} />
        <Route path="/ticket/:token" element={<Ticket />} />
        <Route path="/tickets" element={<MyTickets />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/events/:id/recap" element={<EventRecap />} />
        <Route path="/memorial/:id" element={<MemorialView />} />
      </Routes>
    </AppShell>
  )
}
