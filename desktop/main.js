// MELLOW desk mode — transparent always-on-top overlay across the whole screen.
// Only the blob is visible; clicks pass through to whatever is underneath except
// when the cursor is over the blob (then you can pet her).
//
// Run the dev servers first (npm run dev at the repo root), then: npm run desk

const { app, BrowserWindow, screen, ipcMain, session } = require('electron')
const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '../.env') }) // repo-root .env, same as backend/src/config.js
const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main')

const MELLOW_URL = process.env.MELLOW_URL || 'http://localhost:5173/?desktop=1'
const PRESAGE_API_KEY = process.env.PRESAGE_API_KEY || ''

let win = null
let blobRect = null // reported by the renderer: {x, y, w, h} in window coords
let interactive = false

// macOS resets a window's all-Spaces / over-fullscreen behavior every time
// alwaysOnTop is changed, so this must be re-applied after ANY setAlwaysOnTop
// call — otherwise the overlay drops off when you swipe Spaces or an app goes
// fullscreen. `visibleOnFullScreen` lets it float over other apps' fullscreen
// (which live on their own Space); `skipTransformProcessType` stops Electron
// from flipping the app to a foreground activation policy, which would pull it
// back to a single Space.
function keepOnAllSpaces() {
  if (!win) return
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  })
}

function createWindow() {
  const { bounds } = screen.getPrimaryDisplay()
  win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false, // never steals focus from the app you're working in
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // Modern Electron sandboxes preload scripts by default, which limits
      // require() to a small built-in allowlist -- @smartspectra/node-sdk/
      // preload needs full node_modules resolution to wire up its
      // MessagePort bridge, so this app needs the unsandboxed preload.
      sandbox: false,
    },
  })

  // float above everything, on every Space/desktop (incl. over fullscreen apps)
  win.setAlwaysOnTop(true, 'screen-saver')
  keepOnAllSpaces()

  // start fully click-through; the cursor poller flips this near the blob
  win.setIgnoreMouseEvents(true, { forward: true })

  // Real contactless vitals: SmartSpectra processes camera frames captured
  // in the renderer (@smartspectra/node-sdk/renderer) and streams metrics
  // back over this window's private IPC channel.
  bindSmartSpectraIpc(win)

  win.loadURL(MELLOW_URL)

  win.webContents.on('did-fail-load', (_e, code, desc) => {
    console.error(`[desk] failed to load ${MELLOW_URL} (${code} ${desc})`)
    console.error('[desk] is the dev server running? -> npm run dev (repo root)')
  })

  // Electron GUI apps are otherwise console-blind from the terminal --
  // surface renderer console output (including presageDeskVitals.js logs)
  // here so `npm run desk` shows what the SDK is actually doing.
  win.webContents.on('console-message', (_e, level, message) => {
    console.log(`[renderer] ${message}`)
  })
}

// macOS can't forward mousemove into a click-through window, so the main process
// polls the global cursor instead: the renderer gets cursor positions for eye
// tracking, and the window becomes clickable only while the cursor is over the blob.
function startCursorPoller() {
  setInterval(() => {
    if (!win || !blobRect) return
    const p = screen.getCursorScreenPoint()
    const b = win.getBounds()
    const local = { x: p.x - b.x, y: p.y - b.y }
    win.webContents.send('mellow:cursor', local)
    const pad = 12
    const over =
      local.x >= blobRect.x - pad &&
      local.x <= blobRect.x + blobRect.w + pad &&
      local.y >= blobRect.y - pad &&
      local.y <= blobRect.y + blobRect.h + pad
    if (over !== interactive) {
      interactive = over
      win.setIgnoreMouseEvents(!over, { forward: true })
    }
  }, 50)
}

ipcMain.on('mellow:blob-rect', (_e, rect) => {
  blobRect = rect
})

// Float to the front when a distraction is happening. While you're focused
// (MEDITATE), a 'corner' companion stays floating so she remains visible in the
// corner; only 'hidden' mode sinks her behind your windows (she's faded to 0
// there anyway). Everything else is engaged/front.
let onTop = null
ipcMain.on('mellow:state', (_e, { state, calmMode } = {}) => {
  if (!win) return
  const front = state !== 'MEDITATE' || calmMode === 'corner'
  if (front === onTop) return
  onTop = front
  if (front) {
    win.setAlwaysOnTop(true, 'screen-saver')
    win.moveTop()
  } else {
    win.setAlwaysOnTop(false)
  }
  // setAlwaysOnTop() just reset the Spaces/fullscreen behavior on macOS — restore it.
  keepOnAllSpaces()
})

ipcMain.on('mellow:quit', () => app.quit())
// Renderer asks main for the key at runtime instead of it being bundled
// into the (Vite-built, also-served-as-a-plain-webpage) frontend JS.
ipcMain.handle('mellow:presage-key', () => PRESAGE_API_KEY)

app.whenReady().then(() => {
  // Accessory (agent) app: no Dock icon, and — crucially — allowed to float
  // OVER other apps' native fullscreen instead of being shoved onto its own
  // Space. A regular app can't overlay a fullscreen window; an accessory can.
  if (process.platform === 'darwin' && app.setActivationPolicy) {
    app.setActivationPolicy('accessory')
  }

  // This window is focusable:false and click-through by design, so a native
  // OS permission dialog for the camera would never get interacted with --
  // grant it programmatically, but only to this app's own bundled page
  // (never to arbitrary content a window might later load). The allowed
  // origin tracks MELLOW_URL so desk mode also gets camera access when
  // pointed at a hosted deployment instead of the local dev server.
  const allowedOrigin = new URL(MELLOW_URL).origin
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL() || ''
    callback(permission === 'media' && url.startsWith(allowedOrigin))
  })

  createWindow()
  startCursorPoller()
})

app.on('window-all-closed', () => app.quit())
