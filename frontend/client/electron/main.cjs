const { app, BrowserWindow, dialog } = require('electron')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')

const LOCAL_HOST = '127.0.0.1'
const STARTUP_TIMEOUT_MS = 60_000
let backendProcess = null
let backendLog = null
let mainWindow = null
let isQuitting = false
let backendReady = false

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(startApplication).catch((error) => {
    isQuitting = true
    dialog.showErrorBox('SMART TAJIR could not start', errorMessage(error))
    app.quit()
  })
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function backendExecutablePath() {
  const executableName =
    process.platform === 'win32'
      ? 'smart-tajir-service.exe'
      : 'smart-tajir-service'

  return app.isPackaged
    ? path.join(process.resourcesPath, 'backend', executableName)
    : path.join(__dirname, '..', 'build', 'backend', executableName)
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, LOCAL_HOST, () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error('Could not allocate a local backend port'))
        return
      }

      server.close((error) => {
        if (error) reject(error)
        else resolve(address.port)
      })
    })
  })
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function waitForBackend(baseUrl, token, processState) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS
  let lastError = null
  while (Date.now() < deadline) {
    if (processState.error) throw processState.error
    if (processState.exit) {
      throw new Error(
        `Local backend exited before readiness (code ${processState.exit.code ?? 'unknown'}).`,
      )
    }

    try {
      const response = await fetch(`${baseUrl}/_desktop/health`, {
        headers: { 'X-Smart-Tajir-Instance': token },
        signal: AbortSignal.timeout(1_000),
      })
      if (response.ok) {
        const health = await response.json()
        if (health.status === 'ok') return
        lastError = new Error('Backend health check returned an unhealthy status')
      } else {
        lastError = new Error(`Backend health check returned HTTP ${response.status}`)
      }
    } catch (error) {
      lastError = error
    }
    await delay(250)
  }

  throw new Error(
    `Local backend did not become ready within ${STARTUP_TIMEOUT_MS / 1_000} seconds.${
      lastError ? ` Last check: ${errorMessage(lastError)}` : ''
    }`,
  )
}

async function startBackend() {
  const executable = backendExecutablePath()
  await fs.promises.access(executable, fs.constants.X_OK).catch((error) => {
    if (error.code === 'EACCES' && process.platform !== 'win32') {
      throw new Error(`The bundled backend is not executable: ${executable}`)
    }
    if (error.code === 'ENOENT') {
      throw new Error(
        `The bundled backend is missing: ${executable}. Build the desktop package first.`,
      )
    }
    throw error
  })

  const port = await getFreePort()
  const origin = `http://${LOCAL_HOST}:${port}`
  const instanceToken = crypto.randomBytes(32).toString('hex')
  const userData = app.getPath('userData')
  const logDirectory = path.join(userData, 'logs')
  await fs.promises.mkdir(logDirectory, { recursive: true })
  backendLog = fs.createWriteStream(path.join(logDirectory, 'backend.log'), {
    flags: 'a',
  })

  const environment = {
    ...process.env,
    APP_ENV: 'production',
    DEBUG: 'false',
    HOST: LOCAL_HOST,
    PORT: String(port),
    DATABASE_PATH: path.join(userData, 'smart_tajir.db'),
    BACKUP_DIR: path.join(userData, 'backups'),
    BACKUP_KEY_FILE: path.join(userData, 'backup.key'),
    BACKUP_INTERVAL_HOURS: '0',
    DRIVE_AUTO_UPLOAD: 'false',
    DRIVE_CALLBACK_URL: `${origin}/api/v1/backups/drive/callback`,
    CORS_ORIGINS: JSON.stringify([origin]),
    SMART_TAJIR_DESKTOP_TOKEN: instanceToken,
  }
  const processState = { error: null, exit: null }
  backendProcess = spawn(executable, [], {
    cwd: path.dirname(executable),
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  backendProcess.stdout.pipe(backendLog, { end: false })
  backendProcess.stderr.pipe(backendLog, { end: false })
  backendProcess.once('error', (error) => {
    processState.error = error
  })
  backendProcess.once('exit', (code, signal) => {
    processState.exit = { code, signal }
    if (backendReady && !isQuitting) {
      isQuitting = true
      closeBackendLog().finally(() => {
        dialog.showErrorBox(
          'SMART TAJIR backend stopped',
          `The local backend stopped unexpectedly (code ${code ?? 'unknown'}). See ${path.join(
            logDirectory,
            'backend.log',
          )}.`,
        )
        app.quit()
      })
    }
  })

  try {
    await waitForBackend(origin, instanceToken, processState)
  } catch (error) {
    await stopBackend()
    throw error
  }

  backendReady = true
  return origin
}

async function createWindow(url) {
  const allowedOrigin = new URL(url).origin
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    try {
      if (new URL(targetUrl).origin !== allowedOrigin) event.preventDefault()
    } catch {
      event.preventDefault()
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  await mainWindow.loadURL(url)
}

async function startApplication() {
  const url = await startBackend()
  await createWindow(url)
}

async function stopBackend() {
  const child = backendProcess
  if (child && child.exitCode === null && child.signalCode === null) {
    await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        child.kill()
        resolve()
      }, 8_000)
      child.once('exit', () => {
        clearTimeout(timeout)
        resolve()
      })
      child.kill()
    })
  }
  await closeBackendLog()
  backendProcess = null
}

function closeBackendLog() {
  if (!backendLog) return Promise.resolve()
  const stream = backendLog
  backendLog = null
  return new Promise((resolve) => stream.end(resolve))
}

app.on('before-quit', (event) => {
  if (isQuitting || !backendProcess) return
  event.preventDefault()
  isQuitting = true
  stopBackend().finally(() => app.quit())
})

app.on('window-all-closed', () => app.quit())
