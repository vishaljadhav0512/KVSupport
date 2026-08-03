import { createRequire } from 'node:module'
import { app, BrowserWindow, ipcMain, session, Tray, Menu, nativeImage, shell, desktopCapturer, clipboard, globalShortcut, screen } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'

// Must be called before app is ready — prevents "Electron" label in Task Manager Apps
if (process.platform === 'win32') app.setAppUserModelId('com.kvsupport.app')

const __dirname = path.dirname(fileURLToPath(import.meta.url))

process.env.DIST = path.join(__dirname, '../dist')
process.env.VITE_PUBLIC = app.isPackaged ? process.env.DIST : path.join(process.env.DIST, '../public')

let win: BrowserWindow | null
let tray: Tray | null = null
let overlayWin: BrowserWindow | null = null
let ocrRunning = false

const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']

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

// ── OCR ──────────────────────────────────────────────────────────────────────

function openOverlay() {
  if (overlayWin) return
  const { width, height } = screen.getPrimaryDisplay().bounds

  overlayWin = new BrowserWindow({
    width, height,
    x: 0, y: 0,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  overlayWin.setAlwaysOnTop(true, 'screen-saver')
  overlayWin.loadFile(path.join(process.env.VITE_PUBLIC!, 'overlay.html'))
  overlayWin.focus()
  overlayWin.on('closed', () => { overlayWin = null })
}

function closeOverlay() {
  if (overlayWin) { overlayWin.destroy(); overlayWin = null }
}

const _require = createRequire(import.meta.url)

// Preprocess image for better OCR: grayscale + contrast + threshold
async function preprocessImage(inputPath: string, outputPath: string): Promise<void> {
  const Jimp = _require('jimp')
  // jimp v1 uses Jimp.read, older uses jimp directly
  const jimpInstance = Jimp.Jimp ?? Jimp
  const img = await jimpInstance.read(inputPath)
  img
    .greyscale()
    .contrast(0.3)
    .threshold({ max: 180 })
  await img.write(outputPath)
}

async function runOCR(rect: { x: number; y: number; w: number; h: number }) {
  closeOverlay()
  await new Promise(r => setTimeout(r, 120))

  // Temporarily disable content protection so desktopCapturer gets a real frame
  win?.setContentProtection(false)
  await new Promise(r => setTimeout(r, 80))

  const display = screen.getPrimaryDisplay()
  const dpr = display.scaleFactor ?? 1
  // Capture at native physical resolution so crop coords are accurate
  const physW = Math.round(display.bounds.width * dpr)
  const physH = Math.round(display.bounds.height * dpr)

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: physW, height: physH },
  })

  const source = sources[0]
  if (!source) {
    win?.setContentProtection(true)
    win?.webContents.send('ocr-result', { error: 'Screen capture failed.' })
    return
  }

  // rect is in logical (CSS) pixels — scale to physical pixels for crop
  const cx = Math.round(rect.x * dpr)
  const cy = Math.round(rect.y * dpr)
  const cw = Math.round(rect.w * dpr)
  const ch = Math.round(rect.h * dpr)

  console.log(`[OCR] logical rect: ${JSON.stringify(rect)} | dpr: ${dpr} | physical crop: ${cx},${cy} ${cw}x${ch} | capture: ${physW}x${physH}`)

  const cropped = source.thumbnail.crop({ x: cx, y: cy, width: cw, height: ch })
  const tmpPath = path.join(app.getPath('temp'), 'kv-ocr-tmp.png')
  const tmpProcessed = path.join(app.getPath('temp'), 'kv-ocr-processed.png')
  fs.writeFileSync(tmpPath, cropped.toPNG())
  console.log(`[OCR] saved capture to: ${tmpPath}`)  // DEBUG: open this file to verify crop

  const { createWorker } = _require('tesseract.js')

  const doOCR = async (imagePath: string) => {
    const worker = await createWorker('eng', 1, {
      logger: (m: any) => { if (m.status === 'recognizing text') {} },
    })
    // PSM 6 = assume uniform block of text (best for code + prose)
    await worker.setParameters({
      tessedit_pageseg_mode: '6',
      preserve_interword_spaces: '1',
    })
    const { data } = await worker.recognize(imagePath)
    await worker.terminate()
    console.log(`[OCR] confidence: ${data.confidence?.toFixed(1)} | text preview: ${data.text?.slice(0, 80).replace(/\n/g, '↵')}`)
    return data
  }

  try {
    let data = await doOCR(tmpPath)
    const confidence: number = data.confidence ?? 0

    // Low confidence — retry with preprocessed image
    if (confidence < 60) {
      try {
        await preprocessImage(tmpPath, tmpProcessed)
        const retryData = await doOCR(tmpProcessed)
        if (retryData.confidence > confidence) data = retryData
      } catch { /* preprocessing failed, keep original result */ }
    }

    // Cleanup temp files
    try { fs.unlinkSync(tmpPath) } catch { }
    try { fs.unlinkSync(tmpProcessed) } catch { }

    const text = data.text
      // Normalise line endings, strip trailing whitespace per line, preserve indentation
      .split('\n').map((l: string) => l.trimEnd()).join('\n')
      // Remove leading/trailing blank lines only
      .replace(/^\n+|\n+$/g, '')

    if (!text || data.confidence < 20) {
      win?.webContents.send('ocr-result', { text: '' })
      return
    }

    clipboard.writeText(text)
    win?.webContents.send('ocr-result', { text })
  } catch (err: any) {
    try { fs.unlinkSync(tmpPath) } catch { }
    try { fs.unlinkSync(tmpProcessed) } catch { }
    win?.webContents.send('ocr-result', { error: err.message || 'OCR failed.' })
  } finally {
    win?.setContentProtection(true)
  }
}

// ─────────────────────────────────────────────────────────────────────────────

async function createWindow() {
  const prefs = loadPrefs()
  const { bounds, maximized = true, opacity = 0.9 } = prefs

  win = new BrowserWindow({
    icon: path.join(process.env.VITE_PUBLIC!, 'icon.png'),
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

  win.on('close', (e) => {
    if (!(app as any).isQuitting) {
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

  // OCR IPC
  ipcMain.on('ocr-start', () => openOverlay())
  ipcMain.on('ocr-region-selected', (_event, rect) => {
    if (ocrRunning) return
    ocrRunning = true
    runOCR(rect).finally(() => { ocrRunning = false })
  })
  ipcMain.on('ocr-cancelled', () => closeOverlay())

  // WS_EX_TOOLWINDOW removes window from Task Manager Apps section
  if (process.platform === 'win32') {
    const hwnd = win.getNativeWindowHandle().readBigInt64LE(0).toString()
    const { spawn } = await import('node:child_process')
    const ps = spawn('powershell', [
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command',
      `Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class W{[DllImport("user32.dll")]public static extern int GetWindowLong(IntPtr h,int i);[DllImport("user32.dll")]public static extern int SetWindowLong(IntPtr h,int i,int v);}';$h=[IntPtr]${hwnd};[W]::SetWindowLong($h,-20,([W]::GetWindowLong($h,-20) -bor 0x80) -band (-bnot 0x40000))`
    ], { windowsHide: true })
    ps.unref()
  }

  win.setContentProtection(true)

  win.webContents.on('did-finish-load', () => {
    win?.webContents.send('main-process-message', (new Date).toLocaleString())
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(process.env.DIST!, 'index.html'))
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

  // Global shortcut Ctrl+Shift+X
  globalShortcut.register('CommandOrControl+Shift+X', () => openOverlay())

  const iconPath = path.join(process.env.VITE_PUBLIC!, 'icon.png')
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

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})
