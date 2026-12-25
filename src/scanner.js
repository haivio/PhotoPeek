'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const NATIVE = new Set(['jpg', 'jpeg', 'jfif', 'png', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
const HEIF = new Set(['heic', 'heif', 'hif']);
const RAW = new Set(['dng', 'cr2', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'orf', 'rw2', 'raf', 'pef', 'srw', 'erf', 'kdc', 'mrw', '3fr', 'iiq', 'x3f']);
const SHARP = new Set(['tif', 'tiff']);
const VIDEO = new Set(['mov', 'mp4']);

const MAX_FILES = 30000;
const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', 'node_modules', '.shortcut-targets-by-id']);

function extOf(name) {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}

function kindOf(ext) {
  if (NATIVE.has(ext)) return 'native';
  if (HEIF.has(ext)) return 'heif';
  if (RAW.has(ext)) return 'raw';
  if (SHARP.has(ext)) return 'sharp';
  return null;
}

// Quét thư mục (gồm cả thư mục con), trả về danh sách ảnh
async function scanFolder(root) {
  const files = [];
  const videos = new Map();

  async function walk(dir) {
    if (files.length >= MAX_FILES) return;
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const subdirs = [];
    for (const ent of entries) {
      const name = ent.name;
      if (name.startsWith('.')) continue;
      const full = path.join(dir, name);
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(name.toLowerCase())) subdirs.push(full);
        continue;
      }
      if (!ent.isFile()) continue;
      const ext = extOf(name);
      if (VIDEO.has(ext)) {
        videos.set(stemKey(full), full);
        continue;
      }
      const kind = kindOf(ext);
      if (!kind) continue;
      files.push({ path: full, name, ext, kind, dir });
      if (files.length >= MAX_FILES) return;
    }
    for (const sub of subdirs) await walk(sub);
  }

  await walk(root);

  const BATCH = 64;
  for (let i = 0; i < files.length; i += BATCH) {
    await Promise.all(files.slice(i, i + BATCH).map(async (f) => {
      try {
        const st = await fs.promises.stat(f.path);
        f.size = st.size;
        f.mtime = st.mtimeMs;
      } catch {
        f.size = 0;
        f.mtime = 0;
      }
    }));
  }

  for (const f of files) {
    const live = videos.get(stemKey(f.path));
    if (live && (f.kind === 'heif' || f.ext === 'jpg' || f.ext === 'jpeg')) f.live = live;
    f.rel = path.relative(root, f.dir);
    delete f.dir;
  }
  return { files, truncated: files.length >= MAX_FILES };
}

function stemKey(p) {
  const ext = path.extname(p);
  return (ext ? p.slice(0, -ext.length) : p).toLowerCase();
}

// Tìm thư mục gốc của Google Drive for Desktop
function findDriveRoots() {
  const roots = [];
  const markers = ['My Drive', 'Drive của tôi', 'Shared drives', 'Bộ nhớ dùng chung', '.shortcut-targets-by-id'];
  for (let c = 68; c <= 90; c++) {
    const letter = String.fromCharCode(c) + ':\\';
    try {
      if (markers.some((m) => fs.existsSync(letter + m))) roots.push(letter);
    } catch {}
  }
  const home = os.homedir();
  for (const m of ['My Drive', 'Google Drive']) {
    const p = path.join(home, m);
    if (fs.existsSync(p)) roots.push(p);
  }
  return roots;
}

function isUnder(p, root) {
  const a = path.resolve(p).toLowerCase();
  const b = path.resolve(root).toLowerCase();
  return a === b || a.startsWith(b.endsWith('\\') ? b : b + '\\');
}

module.exports = { scanFolder, findDriveRoots, isUnder, kindOf, extOf };
