import { Routes, Route, Navigate, useParams } from 'react-router-dom'
import AppShell from './components/AppShell'
import Events from './pages/Events'
import CreateEvent from './pages/CreateEvent'
import MyTickets from './pages/MyTickets'
import Profile from './pages/Profile'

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
        <Route path="/create" element={<CreateEvent />} />
        <Route path="/tickets" element={<MyTickets />} />
        <Route path="/profile" element={<Profile />} />
      </Routes>
    </AppShell>
  )
}
