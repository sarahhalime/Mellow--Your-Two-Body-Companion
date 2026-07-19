// One-time camera-permission primer. Desk mode's overlay is focusable:false,
// which can suppress the macOS camera-consent dialog entirely (silent denial,
// SDK starves). This opens a NORMAL window that requests the camera the
// ordinary way, so the OS dialog actually appears; the grant then applies to
// the Electron app itself, which desk mode inherits.
//   npm --prefix desktop run prime-camera
const { app, BrowserWindow, session, systemPreferences } = require('electron')

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media'))
  const status = systemPreferences.getMediaAccessStatus('camera')
  console.log('[prime] current camera access status:', status)
  if (status === 'granted') {
    console.log('[prime] already granted — desk mode is good to go.')
    app.quit()
    return
  }
  const ok = await systemPreferences.askForMediaAccess('camera') // shows the real dialog
  console.log('[prime] camera access', ok ? 'GRANTED — relaunch desk mode.' : 'DENIED — enable Electron in System Settings > Privacy > Camera, then relaunch.')
  app.quit()
})
