const { app, BrowserWindow, ipcMain, screen, shell, clipboard, session, net } = require('electron');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { parseYouTube, embedUrl } = require('./youtube');

const HOT_W = 180;               // top-right area that reveals the window buttons
const HOT_H = 56;

const windows = new Set();
let baseUrl = null;

// YouTube's embedded player refuses pages without an HTTP referrer (error 153), and file://
// pages send none. So the UI is served from a loopback-only server with a fixed file list.
const FILES = {
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/renderer.js': ['renderer.js', 'text/javascript; charset=utf-8'],
};

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const entry = req.method === 'GET' && FILES[new URL(req.url, 'http://x').pathname];
      if (!entry) { res.writeHead(404); res.end(); return; }
      fs.readFile(path.join(__dirname, entry[0]), (err, data) => {
        if (err) { res.writeHead(500); res.end(); return; }
        res.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': 'no-store' });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

function linkArg(argv) {
  for (const a of argv.slice(1)) {
    if (a.startsWith('-')) continue;
    const v = parseYouTube(a);
    if (v) return v;
  }
  return null;
}

function createWindow(video) {
  const win = new BrowserWindow({
    width: 960,
    height: 540,
    minWidth: MIN_W,
    minHeight: MIN_H,
    frame: false,
    resizable: true,
    // Transparent so the page can draw its own rounded corners (style.css --radius).
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  win.pendingVideo = video || null;
  win.hot = false;
  win.aspect = 0;
  windows.add(win);
  win.on('closed', () => windows.delete(win));

  // Edges resize freely (the video is letterboxed inside); corners keep the video's shape.
  win.on('will-resize', (e, nb, details) => {
    const edge = details && details.edge;
    if (!win.aspect || !edge || !edge.includes('-')) return;
    e.preventDefault();
    if (!win.dragStart) win.dragStart = win.getBounds();
    win.setBounds(cornerBounds(win.getBounds(), win.dragStart, nb, edge, win.aspect));
  });
  win.on('resized', () => { win.dragStart = null; });

  const send = () => win.webContents.send('maximized', win.isMaximized());
  win.on('maximize', send);
  win.on('unmaximize', send);

  // The top-level page never navigates; links YouTube opens go to the default browser.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Keyboard shortcuts must work even while the YouTube iframe has focus.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !input.control || input.shift || input.alt) return;
    const k = input.key.toLowerCase();
    if (k === 'v') {
      const v = parseYouTube(clipboard.readText());
      if (v) { e.preventDefault(); play(win, v); }
    } else if (k === 'w') {
      e.preventDefault();
      win.close();
    }
  });

  win.webContents.on('did-finish-load', () => {
    if (win.pendingVideo) { play(win, win.pendingVideo); win.pendingVideo = null; }
  });

  win.loadURL(baseUrl + '/index.html');
  win.once('ready-to-show', () => win.show());
  return win;
}

const MIN_W = 240, MIN_H = 135;

// Corner drag: follow whichever side the pointer has moved more since the drag began (start),
// and keep the opposite corner of the current bounds (b) fixed.
function cornerBounds(b, start, nb, edge, aspect) {
  let width = nb.width, height = nb.height;
  const dw = Math.abs(width - start.width) / start.width;
  const dh = Math.abs(height - start.height) / start.height;
  if (dw >= dh) height = width / aspect;
  else width = height * aspect;
  if (width < MIN_W) { width = MIN_W; height = width / aspect; }
  if (height < MIN_H) { height = MIN_H; width = height * aspect; }
  width = Math.round(width);
  height = Math.round(height);
  return {
    x: edge.endsWith('left') ? b.x + b.width - width : b.x,
    y: edge.startsWith('top') ? b.y + b.height - height : b.y,
    width,
    height,
  };
}

// Shape the window to the video (16:9, or 9:16 for Shorts) when a new video starts.
function fit(win, aspect) {
  if (win.aspect === aspect) return;
  win.aspect = aspect;
  win.webContents.send('aspect', aspect);
  if (!win.isMaximized() && !win.isFullScreen()) {
    const b = win.getBounds();
    const area = screen.getDisplayMatching(b).workArea;
    // Portrait videos get a tall window; otherwise keep the current height.
    let height = aspect < 1 ? Math.max(b.height, Math.round(area.height * 0.8)) : b.height;
    let width = Math.round(height * aspect);
    const maxW = area.width * 0.92, maxH = area.height * 0.92;
    if (width > maxW) { width = Math.round(maxW); height = Math.round(width / aspect); }
    if (height > maxH) { height = Math.round(maxH); width = Math.round(height * aspect); }
    win.setBounds({
      x: Math.round(b.x + (b.width - width) / 2),
      y: Math.max(area.y, Math.round(b.y + (b.height - height) / 2)),
      width,
      height,
    });
  }
}

// Ask YouTube for the video's real shape (4:3, 9:16, ...); null if it can't be found.
async function videoAspect(id) {
  try {
    const watch = `https://www.youtube.com/watch?v=${id}`;
    const res = await net.fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`);
    if (!res.ok) return null;
    const { width, height } = await res.json();
    const a = width / height;
    return a > 0.2 && a < 5 ? a : null;
  } catch {
    return null;
  }
}

async function play(win, v) {
  const token = (win.playToken = (win.playToken || 0) + 1);
  win.webContents.send('play', { url: embedUrl(v), id: v.id });
  fit(win, v.vertical ? 9 / 16 : 16 / 9);
  if (win.isMinimized()) win.restore();
  win.focus();
  if (!v.id) return;
  const aspect = await videoAspect(v.id);
  if (aspect && token === win.playToken && !win.isDestroyed()) {
    // Ignore rounding noise (e.g. 480x270 vs 16:9).
    if (Math.abs(aspect - win.aspect) > 0.02) fit(win, aspect);
  }
}

const fromEvent = (e) => BrowserWindow.fromWebContents(e.sender);

ipcMain.handle('load', (e, text) => {
  const win = fromEvent(e);
  const v = parseYouTube(text);
  if (!win || !v) return false;
  play(win, v);
  return true;
});

ipcMain.on('win', (e, action) => {
  const win = fromEvent(e);
  if (!win) return;
  if (action === 'close') win.close();
  else if (action === 'minimize') win.minimize();
  else if (action === 'toggle-max') (win.isMaximized() ? win.unmaximize() : win.maximize());
});

// The iframe swallows mouse events, so hover over the top-right corner is tracked from here.
function pollHover() {
  const p = screen.getCursorScreenPoint();
  for (const win of windows) {
    if (win.isDestroyed()) continue;
    let hot = false;
    if (win.isVisible() && !win.isMinimized() && !win.isFullScreen()) {
      const b = win.getContentBounds();
      hot = p.x >= b.x + b.width - HOT_W && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + HOT_H;
    }
    if (hot !== win.hot) {
      win.hot = hot;
      win.webContents.send('hot', hot);
    }
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Launching again with a link opens it in a new window; otherwise focus the last window.
  app.on('second-instance', (_e, argv) => {
    const v = linkArg(argv);
    if (v) createWindow(v);
    else {
      const w = [...windows].pop();
      if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
    }
  });

  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
      cb(permission === 'fullscreen' || permission === 'clipboard-sanitized-write');
    });
    baseUrl = await startServer();
    createWindow(linkArg(process.argv));
    setInterval(pollHover, 60);
  });
  app.on('window-all-closed', () => app.quit());
}
