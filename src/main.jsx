import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import App from './App'
import { analyticsBeforeSend } from './lib/analyticsUrl'
import { AuthProvider } from './lib/auth'
import './index.css'
import './lib/install' // capture beforeinstallprompt as early as possible

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
      {/* Vercel Web Analytics (page views only; no custom events on Hobby). Tracks SPA route changes by itself. beforeSend keeps
          ticket / claim links and staff pages out of it (src/lib/analyticsUrl.js). */}
      <Analytics beforeSend={analyticsBeforeSend} />
    </BrowserRouter>
  </React.StrictMode>
)
