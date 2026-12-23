import { app, BrowserWindow, session } from 'electron'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import windowManager from './features/window-manager'
import appUpdater from './features/updater'
import liveStream from './features/live-stream'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// The delayed output player starts automatically once the engine buffer is ready.
// app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
// // TEMP DEBUG switches for local smoke testing.
// app.commandLine.appendSwitch('remote-debugging-port', '9222')
// app.commandLine.appendSwitch('use-fake-device-for-media-stream')
// app.commandLine.appendSwitch('use-fake-ui-for-media-stream')
// app.commandLine.appendSwitch(
//   'use-file-for-fake-audio-capture',
//   'C:\\Users\\emmathedev\\AppData\\Local\\Temp\\opencode\\smoke-speech.wav',
// )

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ │
// │ ├─┬ dist-electron
// │ │ ├── main.js
// │ │ └── preload.mjs
// │
process.env.APP_ROOT = path.join(__dirname, '..')

console.log(process.env.LOCALAPPDATA)

// 🚧 Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    windowManager.createWindow('main')
  }
})

function configureSessionPermissions() {
  const defaultSession = session.defaultSession

  defaultSession.setPermissionCheckHandler((webContents, permission) => {
    if (!webContents || !BrowserWindow.fromWebContents(webContents)) {
      return false
    }
    return (
      permission === 'media' ||
      permission === 'fullscreen' ||
      permission === 'clipboard-sanitized-write'
    )
  })

  defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (!BrowserWindow.fromWebContents(webContents)) {
      callback(false)
      return
    }
    callback(
      permission === 'media' ||
      permission === 'fullscreen' ||
      permission === 'clipboard-sanitized-write',
    )
  })
}

app.whenReady().then(() => {
  configureSessionPermissions()
  appUpdater.registerIPC()
  windowManager.registerIPC()
  liveStream.registerIPC()
  liveStream.registerLifecycle()

  windowManager.createWindow('splash')
})
