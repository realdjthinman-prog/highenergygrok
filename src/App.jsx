import { Routes, Route } from 'react-router-dom'
import AppShell from './components/AppShell'
import Events from './pages/Events'
import CreateEvent from './pages/CreateEvent'
import MyTickets from './pages/MyTickets'
import Profile from './pages/Profile'

export default function App() {
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Events />} />
        <Route path="/create" element={<CreateEvent />} />
        <Route path="/tickets" element={<MyTickets />} />
        <Route path="/profile" element={<Profile />} />
      </Routes>
    </AppShell>
  )
}
