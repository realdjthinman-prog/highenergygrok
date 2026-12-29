import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import { analyticsBeforeSend } from './lib/analyticsUrl'
import { AuthProvider } from './lib/auth'
import OAuthResume from './components/OAuthResume'
import { captureAcquisition, prefetchSocialProviders } from './lib/useSocialProviders'
import './index.css'
import './lib/install' // capture beforeinstallprompt as early as possible
import { cityStore } from './lib/selectedCityStore'

// Apply ?city= before the router starts, so redirects and the first render already use it.
cityStore.consumeUrl()

// Remember a Facebook / Instagram visitor for this tab (so Continue with Facebook leads), and warm the list of enabled sign-in providers.
captureAcquisition()
prefetchSocialProviders()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ErrorBoundary>
        <AuthProvider>
          <OAuthResume />
          <App />
        </AuthProvider>
      </ErrorBoundary>
      {/* Vercel Web Analytics (page views only; no custom events on Hobby). Tracks SPA route changes by itself. beforeSend keeps
          ticket / claim links and staff pages out of it (src/lib/analyticsUrl.js). */}
      <Analytics beforeSend={analyticsBeforeSend} />
    </BrowserRouter>
  </React.StrictMode>
)
