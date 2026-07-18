// Bridge between the roaming frontend and the Electron shell.
// The frontend detects desk mode via ?desktop=1 AND window.mellowDesk existing.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('mellowDesk', {
  // frontend reports where the blob is (window coords) so main can make
  // just that region clickable
  reportBlobRect: (rect) => ipcRenderer.send('mellow:blob-rect', rect),
  // global cursor position (works even while the window is click-through) —
  // feeds the blob's eye tracking
  onCursor: (cb) => ipcRenderer.on('mellow:cursor', (_e, pos) => cb(pos)),
  quit: () => ipcRenderer.send('mellow:quit'),
})
