import { Routes, Route, Navigate, useParams } from 'react-router-dom'
import AppShell from './components/AppShell'
import Events from './pages/Events'
import CreateEvent from './pages/CreateEvent'
import MyTickets from './pages/MyTickets'
import Profile from './pages/Profile'
import SignIn from './pages/SignIn'
import MyEvents from './pages/MyEvents'
import RequireAuth from './components/RequireAuth'

// Clean share link /e/<id> -> the swiper, opened on that event.
function ShareRedirect() {
  const { id } = useParams()
  return <Navigate to={`/?focus=${encodeURIComponent(id)}`} replace />
}

export default function App() {
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Events />} />
        <Route path="/e/:id" element={<ShareRedirect />} />
        <Route path="/create" element={<RequireAuth><CreateEvent /></RequireAuth>} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/me/events" element={<RequireAuth title="Sign in to see your events" blurb=""><MyEvents /></RequireAuth>} />
        <Route path="/tickets" element={<MyTickets />} />
        <Route path="/profile" element={<Profile />} />
      </Routes>
    </AppShell>
  )
}
