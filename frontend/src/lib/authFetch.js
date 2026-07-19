// Attaches an Auth0 access token to requests hitting the backend's
// auth-gated routes (/api/tts, /api/command, /api/session/log, /api/history*
// — see backend/src/auth.js). AuthGate.jsx is the only caller of
// setTokenGetter, since it's the one component inside Auth0Provider that
// always mounts (auth is optional repo-wide, so this stays null — and
// authFetch just falls back to a plain unauthenticated fetch — whenever
// VITE_AUTH0_DOMAIN is unset or we're in the ungated Electron desk overlay).
let getTokenSilently = null

export function setTokenGetter(fn) {
  getTokenSilently = fn
}

export async function authFetch(url, options = {}) {
  if (!getTokenSilently) return fetch(url, options)
  try {
    const token = await getTokenSilently()
    return fetch(url, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` },
    })
  } catch (err) {
    // not logged in / no audience configured — let the backend decide
    // (401 if it requires auth, otherwise this request never needed one)
    if (import.meta.env.DEV) {
      console.warn('[authFetch] no token attached:', err?.error, err?.error_description || err?.message || err)
    }
    return fetch(url, options)
  }
}
