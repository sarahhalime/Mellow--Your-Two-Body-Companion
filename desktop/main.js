// MELLOW desk mode — transparent always-on-top overlay across the whole screen.
// Only the blob is visible; clicks pass through to whatever is underneath except
// when the cursor is over the blob (then you can pet her).
//
// Run the dev servers first (npm run dev at the repo root), then: npm run desk

const { app, BrowserWindow, screen, ipcMain } = require('electron')
const path = require('path')

const URL = process.env.MELLOW_URL || 'http://localhost:5173/?desktop=1'

let win = null
let blobRect = null // reported by the renderer: {x, y, w, h} in window coords
let interactive = false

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
    },
  })

  // float above everything, on every space/desktop
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

  // start fully click-through; the cursor poller flips this near the blob
  win.setIgnoreMouseEvents(true, { forward: true })

  win.loadURL(URL)

  win.webContents.on('did-fail-load', (_e, code, desc) => {
    console.error(`[desk] failed to load ${URL} (${code} ${desc})`)
    console.error('[desk] is the dev server running? -> npm run dev (repo root)')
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
})

ipcMain.on('mellow:quit', () => app.quit())

app.whenReady().then(() => {
  createWindow()
  startCursorPoller()
})

app.on('window-all-closed', () => app.quit())
