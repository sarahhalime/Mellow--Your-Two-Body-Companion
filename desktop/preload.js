// Bridge between the roaming frontend and the Electron shell.
// The frontend detects desk mode via ?desktop=1 AND window.mellowDesk existing.
const { contextBridge, ipcRenderer } = require('electron')

// Wires up the MessagePort bridge bindSmartSpectraIpc (main.js) listens on;
// @smartspectra/node-sdk/renderer discovers it automatically.
require('@smartspectra/node-sdk/preload')

contextBridge.exposeInMainWorld('mellowDesk', {
  // frontend reports where the blob is (window coords) so main can make
  // just that region clickable
  reportBlobRect: (rect) => ipcRenderer.send('mellow:blob-rect', rect),
  // global cursor position (works even while the window is click-through) —
  // feeds the blob's eye tracking
  onCursor: (cb) => ipcRenderer.on('mellow:cursor', (_e, pos) => cb(pos)),
  // current creature state + calm preference → main floats the window to the
  // front when distracted (PEEK/STARE/RAMPAGE/…). While focused (MEDITATE) it
  // stays floating as a visible corner companion, and only sinks behind your
  // windows when calmMode is 'hidden'.
  reportState: (state, calmMode) => ipcRenderer.send('mellow:state', { state, calmMode }),
  quit: () => ipcRenderer.send('mellow:quit'),
  // fetched at runtime instead of baked into the Vite bundle (that bundle is
  // also served as a plain webpage to the non-desk browser tab)
  getPresageApiKey: () => ipcRenderer.invoke('mellow:presage-key'),
})
