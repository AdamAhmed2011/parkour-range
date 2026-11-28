// ============================================================================
// electron/main.cjs — the desktop app (Windows, macOS, Linux).
//
// Electron opens a window with its own built-in Chrome and shows the game in
// it, exactly as in a browser. The game itself is unchanged: this file only
// makes the window and serves the built game (the `dist/` folder) to it.
//
//   npm run desktop        build the game, then open it in the desktop window
//   npm run desktop:dev    open the window on the dev server (run `npm run dev` first)
//   npm run dist           make an installer for this computer's OS (in release/)
//
// The game is served from a private address (app://game/) rather than
// file://, so loading the furniture model, saving best times (localStorage)
// and mouse capture all behave exactly like on a normal web page.
// ============================================================================

const { app, BrowserWindow, Menu, protocol, net, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const DIST = path.join(__dirname, '..', 'dist');
const ORIGIN = 'app://game';
const DEV_URL = 'http://127.0.0.1:8080/';
const isDev = process.argv.includes('--dev');
const isMac = process.platform === 'darwin';

// Must happen before the app is ready: make app:// behave like https://.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// Sound may start without a click first (it's a game, not a web page).
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

/** app://game/<path>  ->  the file dist/<path> (never anything outside dist/). */
function serveGame() {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(DIST, rel));
    if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(file).toString());
  });
}

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    title: 'Parkour Range',
    backgroundColor: '#0d1017',            // same as the page, so there's no white flash
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: isDev,
    },
  });

  win.once('ready-to-show', () => win.show());

  // F11 toggles fullscreen everywhere (macOS also has Ctrl+Cmd+F from the menu).
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
    if (isDev && input.type === 'keyDown' && input.key === 'F12') {   // dev only: browser F12 tools
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  // The game never opens other pages; send any link to the real browser instead.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(DEV_URL) : url.startsWith(ORIGIN + '/');
    if (!allowed) event.preventDefault();
  });

  win.on('closed', () => { win = null; });

  if (isDev) {
    win.loadURL(DEV_URL).catch(() => {
      console.error(`Could not reach ${DEV_URL} — start it first with: npm run dev`);
      app.quit();
    });
  } else {
    win.loadURL(`${ORIGIN}/index.html`);
  }
}

/** macOS expects an app menu (Quit, Copy/Paste, Fullscreen). Windows/Linux get none. */
function setMenu() {
  if (!isMac) { Menu.setApplicationMenu(null); return; }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }, ...(isDev ? [{ role: 'toggleDevTools' }, { role: 'reload' }] : [])] },
    { role: 'windowMenu' },
  ]));
}

// Only one copy of the game at a time: a second launch focuses the first window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    serveGame();
    setMenu();
    createWindow();
    app.on('activate', () => { if (!win) createWindow(); });   // macOS: click the Dock icon
  });

  app.on('window-all-closed', () => app.quit());               // closing the window quits, on every OS
}
