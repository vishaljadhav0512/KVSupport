import { app, BrowserWindow, ipcMain, session, Tray, Menu, nativeImage, shell } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

process.env.DIST = path.join(__dirname, '../dist')
process.env.VITE_PUBLIC = app.isPackaged ? process.env.DIST : path.join(process.env.DIST, '../public')

let win: BrowserWindow | null
let tray: Tray | null = null

const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']

// Persist opacity across launches via a simple JSON store next to the app
import fs from 'node:fs'

const storePath = () => path.join(app.getPath('userData'), 'kv-prefs.json')

interface Prefs { opacity: number; bounds?: { x: number; y: number; width: number; height: number }; maximized?: boolean }

function loadPrefs(): Prefs {
  try {
    const raw = fs.readFileSync(storePath(), 'utf-8')
    return JSON.parse(raw) as Prefs
  } catch { }
  return { opacity: 0.9 }
}

function savePrefs(prefs: Prefs) {
  try { fs.writeFileSync(storePath(), JSON.stringify(prefs)) } catch { }
}

function createWindow() {
  const prefs = loadPrefs()
  const { bounds, maximized = true, opacity = 0.9 } = prefs

  win = new BrowserWindow({
    icon: path.join(process.env.VITE_PUBLIC, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false,
    },
    ...(bounds ?? { width: 1280, height: 800 }),
    transparent: false,
    resizable: true,
    frame: true,
    hasShadow: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'KV Support',
    opacity,
    minWidth: 480,
    minHeight: 400,
  })

  if (maximized) win.maximize()

  // Save bounds on move/resize (debounced)
  let boundsTimer: ReturnType<typeof setTimeout> | null = null
  const saveBounds = () => {
    if (boundsTimer) clearTimeout(boundsTimer)
    boundsTimer = setTimeout(() => {
      if (!win) return
      const isMax = win.isMaximized()
      const current = loadPrefs()
      savePrefs({ ...current, maximized: isMax, bounds: isMax ? current.bounds : win.getBounds() })
    }, 500)
  }
  win.on('resize', saveBounds)
  win.on('move', saveBounds)

  // Close button hides the window instead of quitting
  // Actual quit is via the in-app X button (quit-app IPC) or tray menu
  win.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault()
      win?.hide()
    }
  })

  ipcMain.on('quit-app', () => { (app as any).isQuitting = true; app.quit() })
  ipcMain.on('hide-app', () => { win?.hide() })
  ipcMain.on('open-external', (_event, url) => { shell.openExternal(url) })
  ipcMain.on('set-opacity', (_event, value: number) => {
    const clamped = Math.min(1, Math.max(0.3, value))
    win?.setOpacity(clamped)
    const current = loadPrefs()
    savePrefs({ ...current, opacity: clamped })
  })

  win.setContentProtection(true)

  win.webContents.on('did-finish-load', () => {
    win?.webContents.send('main-process-message', (new Date).toLocaleString())
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(process.env.DIST, 'index.html'))
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media')
  })
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'media'
  })

  createWindow()

  const iconPath = path.join(process.env.VITE_PUBLIC, 'icon.png')
  const trayIcon = nativeImage.createFromPath(iconPath)
  tray = new Tray(trayIcon)

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Show KV Support', click: () => win?.show() },
    { label: 'Hide', click: () => win?.hide() },
    { type: 'separator' },
    { label: 'Quit', click: () => { (app as any).isQuitting = true; app.quit() } }
  ])

  tray.setToolTip('KV Support')
  tray.setContextMenu(contextMenu)

  tray.on('click', () => {
    if (win?.isVisible()) win.hide()
    else win?.show()
  })
})
