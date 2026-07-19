import React from 'react'
import ReactDOM from 'react-dom/client'
import { Auth0Provider } from '@auth0/auth0-react'
import App from './App.jsx'
import AuthGate from './components/AuthGate.jsx'
import './index.css'

// Auth is OPTIONAL by design (repo law: venue Wi-Fi will betray you).
// No VITE_AUTH0_DOMAIN -> no provider, no gate, app runs like before.
// cacheLocation=localstorage -> a login survives refreshes even if the
// network drops mid-demo (the gate only needs the cached token).
const AUTH0_DOMAIN = import.meta.env.VITE_AUTH0_DOMAIN

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {AUTH0_DOMAIN ? (
      <Auth0Provider
        domain={AUTH0_DOMAIN}
        clientId={import.meta.env.VITE_AUTH0_CLIENT_ID}
        authorizationParams={{
          redirect_uri: window.location.origin,
          // Unset -> Auth0 issues an opaque token for /userinfo only; the
          // backend can't verify that as a JWT (see backend/src/auth.js).
          audience: import.meta.env.VITE_AUTH0_AUDIENCE || undefined,
        }}
        cacheLocation="localstorage"
      >
        <AuthGate>
          <App />
        </AuthGate>
      </Auth0Provider>
    ) : (
      <App />
    )}
  </React.StrictMode>
)
