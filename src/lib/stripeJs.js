// Stripe.js, loaded on demand from js.stripe.com (never bundled, never loaded unless a priced pass is being paid on our own page).
// Card data goes from Stripe's own fields straight to Stripe. window.Stripe may already exist (a test double in the local checks).
let loading = null
export function loadStripe(publishableKey) {
  if (typeof window === 'undefined') return Promise.resolve(null)
  if (window.Stripe) return Promise.resolve(window.Stripe(publishableKey))
  loading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://js.stripe.com/v3/'; s.async = true
    s.onload = () => resolve(); s.onerror = () => { loading = null; reject(new Error('Could not load the payment form. Check your connection.')) }
    document.head.appendChild(s)
  })
  return loading.then(() => window.Stripe(publishableKey))
}
