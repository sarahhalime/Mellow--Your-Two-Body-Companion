import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev server proxies API + WebSocket traffic to the backend (see docs/CONTRACTS.md).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Auth0's Allowed Callback/Logout/Web Origin URLs are pinned to :5173 —
    // if that port is taken, fail instead of silently moving to :5174 and
    // breaking login with a callback mismatch.
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:3001',
      '/ws': { target: 'ws://localhost:3001', ws: true },
    },
  },
})
