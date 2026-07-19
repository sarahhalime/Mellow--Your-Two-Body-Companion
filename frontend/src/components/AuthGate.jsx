import { useEffect } from 'react'
import { useAuth0 } from '@auth0/auth0-react'
import { setTokenGetter } from '../lib/authFetch.js'

// Desk mode is a transparent, click-through, non-focusable Electron overlay
// (see desktop/main.js) with no room for a login screen and no shared session
// with the browser tab you'd actually log in from — never gate it.
const IS_DESK = new URLSearchParams(window.location.search).has('desktop')

export default function AuthGate({ children }) {
  const { isLoading, isAuthenticated, error, loginWithRedirect, getAccessTokenSilently } = useAuth0()

  // Feeds authFetch.js so plain fetch() callers (coach.js, VoiceCommand.jsx,
  // etc.) can attach a bearer token without each one touching useAuth0()
  // directly. Runs even in desk mode (IS_DESK has no login, so this just
  // never resolves a token there — see authFetch.js's fallback).
  useEffect(() => {
    setTokenGetter(() => getAccessTokenSilently())
  }, [getAccessTokenSilently])

  if (IS_DESK) return children

  const signup = () => loginWithRedirect({ authorizationParams: { screen_hint: 'signup' } })

  if (isLoading) {
    return (
      <div className="app auth-gate-loading">
        <div className="wordmark">MELLOW</div>
      </div>
    )
  }

  if (!isAuthenticated) {
    return (
      <div className="app auth-gate">
        <div className="ambient-glow" />
        <div className="auth-gate-card glass">
          <div className="wordmark">MELLOW</div>
          <p className="auth-gate-sub">Sign in to start your session.</p>
          {error && <p className="auth-gate-error">Error: {error.message}</p>}
          <div className="auth-gate-actions">
            <button className="btn btn-primary" onClick={() => loginWithRedirect()}>
              Login
            </button>
            <button className="btn" onClick={signup}>
              Signup
            </button>
          </div>
        </div>
      </div>
    )
  }

  return children
}
