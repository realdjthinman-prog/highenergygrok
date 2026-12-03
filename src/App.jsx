import { Routes, Route, Link } from 'react-router-dom'
import Events from './pages/Events'
import CreateEvent from './pages/CreateEvent'
import MyTickets from './pages/MyTickets'

export default function App() {
  return (
    <div className="min-h-screen">
      <nav className="border-b border-zinc-800 px-6 py-4 flex gap-6 items-center">
        <Link to="/" className="text-xl font-bold text-pink-500">High Energy</Link>
        <Link to="/" className="text-gray-300 hover:text-white">Events</Link>
        <Link to="/create" className="text-gray-300 hover:text-white">Create Event</Link>
        <Link to="/tickets" className="text-gray-300 hover:text-white">My Tickets</Link>
      </nav>
      <main className="p-4 sm:p-6">
        <Routes>
          <Route path="/" element={<Events />} />
          <Route path="/create" element={<CreateEvent />} />
          <Route path="/tickets" element={<MyTickets />} />
        </Routes>
      </main>
    </div>
  )
}
