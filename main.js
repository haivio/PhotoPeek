'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, net, shell, clipboard, nativeImage, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { createSettings } = require('./src/settings');
const { scanFolder, findDriveRoots, isUnder } = require('./src/scanner');
const images = require('./src/images');

const { startUpdater } = require('./shared/main/updater.js');
const { viTriCuaSo, nhoCuaSo } = require('./shared/main/cua-so.js');
const ROOT = path.join(__dirname, '..');
const ICON = path.join(ROOT, 'build', 'icon.png');
const PRODUCT = 'photopeek';

let win = null;
let settings = null;
let driveRoots = [];
let cacheDir = '';
const watchers = new Map();
const recentOut = new Set();
let convertJob = 0;
const execFile = require('util').promisify(require('child_process').execFile);
const THEMES = ['system', 'light', 'dark'];

protocol.registerSchemesAsPrivileged([
  { scheme: 'pp', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

if (process.env.PHOTOPEEK_DATA) app.setPath('userData', path.resolve(process.env.PHOTOPEEK_DATA));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return createWindow();
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(start);
}

let logFile = '';
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  console.error(line.trim());
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 1024 * 1024) fs.renameSync(logFile, logFile + '.old');
    fs.appendFileSync(logFile, line);
  } catch {}
}
process.on('uncaughtException', (err) => log('uncaughtException: ' + (err.stack || err)));
process.on('unhandledRejection', (err) => log('unhandledRejection: ' + (err && err.stack ? err.stack : err)));

function start() {
  logFile = path.join(app.getPath('userData'), 'photopeek.log');
  log(`Khởi động PhotoPeek ${app.getVersion()} — Windows ${process.getSystemVersion()}, ${require('os').cpus().length} CPU`);
  settings = createSettings(path.join(app.getPath('userData'), 'settings.json'));
  cacheDir = path.join(app.getPath('userData'), 'photo-cache');
  images.init(cacheDir, log);
  startUpdater({ product: PRODUCT, name: 'PhotoPeek', getWindow: () => win, log: log });
  driveRoots = findDriveRoots();
  pruneFolders();
  applyTheme();
  registerProtocol();
  registerIpc();

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'PhotoPeek',
        submenu: [
          { label: 'Thêm thư mục…', accelerator: 'CmdOrCtrl+O', click: () => send('menu:add') },
          { type: 'separator' },
          { label: 'Mở thư mục bộ nhớ đệm', click: () => shell.openPath(cacheDir) },
          { label: 'Mở nhật ký lỗi', click: () => shell.openPath(logFile) },
          { role: 'togglefullscreen', label: 'Toàn màn hình' },
          ...(app.isPackaged ? [] : [{ role: 'reload', label: 'Tải lại' }, { role: 'toggleDevTools', label: 'Công cụ nhà phát triển' }]),
          { type: 'separator' },
          { role: 'quit', label: 'Thoát' },
        ],
      },
    ])
  );

  createWindow();
}

// Tạo cửa sổ chính
function createWindow() {
  win = new BrowserWindow({
    ...viTriCuaSo(),
    title: 'PhotoPeek',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d10' : '#f4f5f7',
    icon: fs.existsSync(ICON) ? ICON : undefined,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  nhoCuaSo(win);
  win.on('closed', () => { win = null; });
}

// Đặt giao diện sáng / tối theo lựa chọn
function applyTheme() {
  const t = settings.get().theme;
  nativeTheme.themeSource = THEMES.includes(t) ? t : 'system';
  if (win && !win.isDestroyed()) win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#0b0d10' : '#f4f5f7');
}

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

/* ---------------- Thư mục ---------------- */

const idOf = (p) => crypto.createHash('sha1').update(path.resolve(p).toLowerCase()).digest('hex').slice(0, 12);

function folderInfo(f) {
  const resolved = path.resolve(f.path);
  const base = path.basename(resolved) || resolved;
  const root = driveRoots.find((r) => isUnder(resolved, r));
  let available = true;
  try { available = fs.statSync(resolved).isDirectory(); } catch { available = false; }
  return { id: f.id, path: resolved, name: base, kind: root ? 'drive' : 'local', available };
}

// Bỏ thư mục đã bị xoá / đổi tên khỏi danh sách (trừ khi cả ổ chưa sẵn sàng)
function pruneFolders() {
  const keep = settings.get().folders.filter((f) => {
    if (fs.existsSync(f.path)) return true;
    const root = path.parse(path.resolve(f.path)).root;
    return !fs.existsSync(root);
  });
  if (keep.length !== settings.get().folders.length) settings.set({ folders: keep });
}

function state() {
  const s = settings.get();
  const folders = s.folders.map(folderInfo);
  for (const f of folders) watchFolder(f);
  return {
    folders,
    driveRoots,
    prefs: { current: s.current, thumbSize: s.thumbSize, view: s.view, leftWidth: s.leftWidth, showInfo: s.showInfo, showSources: s.showSources, theme: s.theme, convert: s.convert },
  };
}

function addFolders(paths) {
  const list = settings.get().folders.slice();
  let last = null;
  for (const p of paths) {
    let st;
    try { st = fs.statSync(p); } catch { continue; }
    const dir = path.resolve(st.isDirectory() ? p : path.dirname(p));
    const id = idOf(dir);
    if (!list.some((f) => f.id === id)) list.push({ id, path: dir });
    last = id;
  }
  settings.set({ folders: list, ...(last ? { current: last } : {}) });
  return last;
}

function watchFolder(f) {
  if (watchers.has(f.id) || !f.available) return;
  try {
    let timer = null;
    const w = fs.watch(f.path, { recursive: true }, (_, name) => {
      if (name && /\.(tmp|aae)$/i.test(name)) return;
      clearTimeout(timer);
      timer = setTimeout(() => send('folder:changed', f.id), 800);
    });
    w.on('error', () => { w.close(); watchers.delete(f.id); });
    watchers.set(f.id, w);
  } catch {}
}

function unwatch(id) {
  const w = watchers.get(id);
  if (w) { w.close(); watchers.delete(id); }
}

// Kiểm tra file có nằm trong các thư mục đã mở
function allowed(file) {
  return settings.get().folders.some((f) => isUnder(file, f.path));
}
const allowedList = (files) => (Array.isArray(files) ? files : []).filter((f) => typeof f === 'string' && allowed(f));

// Tìm tên file chưa trùng trong thư mục
function uniquePath(dir, name, ext, taken) {
  for (let i = 0; ; i++) {
    const p = path.join(dir, i ? `${name} (${i})${ext}` : name + ext);
    if (!taken.has(p.toLowerCase()) && !fs.existsSync(p)) {
      taken.add(p.toLowerCase());
      return p;
    }
  }
}

/* ---------------- Giao thức pp:// ---------------- */

function registerProtocol() {
  protocol.handle('pp', async (req) => {
    const u = new URL(req.url);
    const file = decodeURIComponent(u.pathname.slice(1));
    if (!allowed(file)) return new Response('Không có quyền đọc file này', { status: 403 });
    try {
      let out;
      if (u.host === 'thumb') out = await images.getThumb(file, Math.min(512, Math.max(64, Number(u.searchParams.get('s')) || 256)));
      else if (u.host === 'full') out = await images.getFull(file);
      else if (u.host === 'file') out = file;
      else return new Response('Không tìm thấy', { status: 404 });
      return net.fetch(pathToFileURL(out).toString(), { headers: req.headers });
    } catch (err) {
      log(`Lỗi ${u.host} ${file}: ${err && err.stack ? err.stack : err}`);
      return new Response(err && err.userMessage ? err.userMessage : 'File có thể bị hỏng hoặc định dạng chưa hỗ trợ.', { status: 500 });
    }
  });
}

/* ---------------- IPC ---------------- */

function registerIpc() {
  ipcMain.handle('state', () => state());
  ipcMain.handle('clipboard:write', (_, text) => clipboard.writeText(String(text)));

  ipcMain.handle('folders:pick', async (_, opts = {}) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Chọn thư mục ảnh',
      defaultPath: opts.drive ? driveRoots[0] : undefined,
      properties: ['openDirectory', 'multiSelections'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    addFolders(r.filePaths);
    return state();
  });

  ipcMain.handle('folders:add', (_, paths) => {
    addFolders(Array.isArray(paths) ? paths : []);
    return state();
  });

  ipcMain.handle('folders:remove', (_, id) => {
    const list = settings.get().folders;
    const index = list.findIndex((f) => f.id === id);
    if (index < 0) return { state: state(), removed: null };
    const removed = list[index];
    unwatch(id);
    const s = settings.get();
    settings.set({ folders: list.filter((f) => f.id !== id), current: s.current === id ? 'all' : s.current });
    return { state: state(), removed: { ...removed, index } };
  });

  ipcMain.handle('folders:restore', (_, f) => {
    if (!f || !f.id || !f.path) return state();
    const list = settings.get().folders.slice();
    if (!list.some((x) => x.id === f.id)) list.splice(Math.min(f.index ?? list.length, list.length), 0, { id: f.id, path: f.path });
    settings.set({ folders: list, current: f.id });
    return state();
  });

  ipcMain.handle('folders:refreshDrive', () => {
    driveRoots = findDriveRoots();
    return state();
  });

  ipcMain.handle('folder:scan', async (_, id) => {
    const f = settings.get().folders.find((x) => x.id === id);
    if (!f) return { files: [], truncated: false };
    const r = await scanFolder(f.path);
    for (const file of r.files) file.folder = id;
    return r;
  });

  ipcMain.handle('prefs:set', (_, patch) => {
    const ok = ['current', 'thumbSize', 'view', 'leftWidth', 'showInfo', 'showSources', 'theme', 'convert'];
    const p = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => ok.includes(k)));
    if ('theme' in p && !THEMES.includes(p.theme)) delete p.theme;
    settings.set(p);
    if (p.theme) applyTheme();
  });

  ipcMain.handle('image:meta', (_, file) => (allowed(file) ? images.getMeta(file) : null));

  ipcMain.handle('image:show', (_, file) => { if (allowed(file) || recentOut.has(file)) shell.showItemInFolder(file); });

  ipcMain.handle('image:copy', async (_, file) => {
    if (!allowed(file)) return false;
    try {
      const src = await images.getFull(file);
      let img = nativeImage.createFromPath(src);
      if (img.isEmpty()) img = nativeImage.createFromBuffer(await images.toPng(file));
      if (img.isEmpty()) throw new Error('ảnh rỗng');
      clipboard.writeImage(img);
      return true;
    } catch (err) {
      log(`Không sao chép được ảnh ${file}: ${err && err.stack ? err.stack : err}`);
      throw new Error(err && err.userMessage ? err.userMessage : 'File có thể bị hỏng hoặc định dạng chưa hỗ trợ');
    }
  });

  const LIVE_MAX = 30 * 1024 * 1024;
  function liveClip(file) {
    if (!/\.(heic|heif|hif|jpe?g)$/i.test(file)) return null;
    const mov = file.replace(/\.[^.\\]+$/, '') + '.mov';
    try {
      const st = fs.statSync(mov);
      return st.isFile() && st.size <= LIVE_MAX ? mov : null;
    } catch {
      return null;
    }
  }

  ipcMain.handle('images:trash', async (_, files) => {
    const done = [];
    for (const file of allowedList(files)) {
      try {
        const clip = liveClip(file);
        await shell.trashItem(file);
        done.push(file);
        if (clip) await shell.trashItem(clip).catch((err) => log(`Không xoá được video Live Photo ${clip}: ${err.message}`));
      } catch (err) {
        log(`Không xoá được ${file}: ${err.message}`);
      }
    }
    return done;
  });

  ipcMain.handle('images:copyFiles', async (_, files) => {
    const list = allowedList(files);
    if (!list.length) return false;
    const tmp = path.join(app.getPath('temp'), `photopeek-clip-${process.pid}.txt`);
    await fs.promises.writeFile(tmp, list.join('\r\n'), 'utf8');
    const script = `Set-Clipboard -LiteralPath (Get-Content -LiteralPath '${tmp.replace(/'/g, "''")}' -Encoding UTF8 | Where-Object { $_ })`;
    try {
      await execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 20000 });
    } finally {
      fs.promises.rm(tmp, { force: true }).catch(() => {});
    }
    return true;
  });

  ipcMain.handle('images:copyTo', async (_, files) => {
    const list = allowedList(files);
    if (!list.length) return null;
    const r = await dialog.showOpenDialog(win, { title: `Sao chép ${list.length} ảnh tới thư mục`, properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths.length) return null;
    const dir = r.filePaths[0];
    const taken = new Set();
    let copied = 0, first = null;
    for (const file of list) {
      const out = uniquePath(dir, path.parse(file).name, path.extname(file), taken);
      try {
        await fs.promises.copyFile(file, out, fs.constants.COPYFILE_EXCL);
        copied++;
        first = first || out;
        recentOut.add(out);
      } catch (err) {
        log(`Không sao chép được ${file}: ${err.message}`);
      }
    }
    return { dir, copied, first, failed: list.length - copied };
  });

  ipcMain.handle('images:convert', async (_, files, opts = {}) => {
    const list = allowedList(files);
    if (!list.length) return null;
    const o = {
      format: ['jpg', 'webp', 'png'].includes(opts.format) ? opts.format : 'jpg',
      quality: ['high', 'balanced', 'small'].includes(opts.quality) ? opts.quality : 'balanced',
      maxSide: Math.max(0, Math.min(20000, Number(opts.maxSide) || 0)),
      keepExif: opts.keepExif !== false,
    };
    let outDir = null;
    if (opts.dest === 'pick') {
      const r = await dialog.showOpenDialog(win, { title: 'Lưu ảnh đã chuyển đổi vào', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths.length) return null;
      outDir = r.filePaths[0];
    }
    const job = ++convertJob;
    const cancelled = () => job !== convertJob;
    const taken = new Set();
    const res = { total: list.length, done: 0, inBytes: 0, outBytes: 0, failed: [], first: null };
    await Promise.all(list.map((file) => {
      const out = uniquePath(outDir || path.dirname(file), path.parse(file).name, '.' + o.format, taken);
      return images.convert(file, out, o, cancelled).then((r) => {
        if (!r) return;
        res.inBytes += r.inSize;
        res.outBytes += r.outSize;
        res.first = res.first || out;
        recentOut.add(out);
      }, (err) => {
        res.failed.push(path.basename(file));
        log(`Lỗi chuyển đổi ${file}: ${err && err.stack ? err.stack : err}`);
      }).finally(() => {
        if (cancelled()) return;
        res.done++;
        send('convert:progress', { done: res.done, total: res.total, inBytes: res.inBytes, outBytes: res.outBytes });
      });
    }));
    return { ...res, cancelled: cancelled() };
  });

  ipcMain.handle('images:convertCancel', () => { convertJob++; });

  ipcMain.handle('cache:size', () => images.cacheSize());
  ipcMain.handle('cache:clear', () => images.clearCache());
  ipcMain.handle('drive:download', () => shell.openExternal('https://www.google.com/drive/download/'));
}

app.on('window-all-closed', () => {
  settings && settings.flush();
  for (const w of watchers.values()) w.close();
  app.quit();
});
app.on('before-quit', () => settings && settings.flush());
