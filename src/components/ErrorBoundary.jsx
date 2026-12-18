import { Component } from 'react'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected error' }
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info?.componentStack || '')
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-black px-6 text-center text-white" role="alert">
        <div className="max-w-sm space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
          <h1 className="font-display text-xl font-bold tracking-wide text-white">Something went wrong</h1>
          <p className="text-sm text-white/65">
            This screen ran into an error. Reload to try again, or head back to the events feed.
          </p>
          <div className="flex items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="gold inline-flex h-11 items-center justify-center rounded-xl px-5 text-sm font-bold text-brand-fg"
            >
              Reload
            </button>
            <a
              href="/"
              className="inline-flex h-11 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-5 text-sm font-semibold text-white"
            >
              Go home
            </a>
          </div>
        </div>
      </div>
    )
  }
}
