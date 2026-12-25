'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const sharp = require('sharp');
const exifr = require('exifr');
const { kindOf, extOf } = require('./scanner');

sharp.cache(false);

let cacheDir = '';
let log = () => {};
const inflight = new Map();

function init(dir, logger) {
  cacheDir = dir;
  if (logger) log = logger;
  fs.mkdirSync(path.join(cacheDir, 'thumbs'), { recursive: true });
  fs.mkdirSync(path.join(cacheDir, 'full'), { recursive: true });
  setTimeout(() => pruneFull().catch(() => {}), 5000);
}

// Tạo lỗi có câu báo dành cho người dùng
function userError(message) {
  const e = new Error(message);
  e.userMessage = message;
  return e;
}

function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function cacheKey(file, extra) {
  const st = await fs.promises.stat(file);
  return crypto.createHash('sha1').update(`${file.toLowerCase()}|${st.size}|${st.mtimeMs}|${extra}`).digest('hex');
}

async function exists(p) {
  try { await fs.promises.access(p); return true; } catch { return false; }
}

// Ghi ra file tạm rồi đổi tên
async function writeAtomic(out, pipeline) {
  const tmp = `${out}.${process.pid}.tmp`;
  try {
    await pipeline.toFile(tmp);
    await fs.promises.rename(tmp, out);
  } catch (err) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  return out;
}

/* ---------------- Giới hạn bộ nhớ đệm ảnh lớn ---------------- */

const FULL_MAX = 2 * 1024 ** 3;
const FULL_KEEP = 1.5 * 1024 ** 3;
let fullWrites = 0, pruning = false;
async function pruneFull() {
  if (pruning) return;
  pruning = true;
  try {
    const dir = path.join(cacheDir, 'full');
    const items = [];
    let total = 0;
    for (const name of await fs.promises.readdir(dir).catch(() => [])) {
      const st = await fs.promises.stat(path.join(dir, name)).catch(() => null);
      if (!st || !st.isFile()) continue;
      items.push({ name, size: st.size, t: st.mtimeMs });
      total += st.size;
    }
    if (total <= FULL_MAX) return;
    items.sort((a, b) => a.t - b.t);
    let removed = 0;
    for (const it of items) {
      if (total <= FULL_KEEP) break;
      await fs.promises.rm(path.join(dir, it.name), { force: true }).catch(() => {});
      total -= it.size;
      removed++;
    }
    log(`Bộ nhớ đệm ảnh lớn đầy: đã xoá ${removed} ảnh cũ nhất`);
  } finally {
    pruning = false;
  }
}
// Kiểm tra dung lượng bộ nhớ đệm ảnh lớn sau mỗi 40 ảnh ghi
function fullWritten(out) {
  if (++fullWrites % 40 === 0) pruneFull().catch(() => {});
  return out;
}

/* ---------------- Hàng đợi ---------------- */

// Giới hạn số việc chạy cùng lúc, việc mới nhất làm trước
function limiter(max) {
  let running = 0;
  const queue = [];
  const next = () => {
    if (running >= max || !queue.length) return;
    const job = queue.pop();
    running++;
    job.fn().then(job.resolve, job.reject).finally(() => { running--; next(); });
  };
  return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}
const thumbQueue = limiter(Math.max(2, Math.min(6, os.cpus().length)));

/* ---------------- HEIC ---------------- */

const heicPool = (() => {
  const size = os.cpus().length >= 6 ? 2 : 1;
  const TIMEOUT = 90 * 1000;
  const workers = [];
  const high = [], low = [];
  const pending = new Map();
  let seq = 0;
  const script = path.join(__dirname, '..', 'src', 'heic-worker.js').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);

  // Bỏ worker lỗi / thoát / treo và báo lỗi cho ảnh đang giải mã
  function drop(w, err) {
    const i = workers.indexOf(w);
    if (i < 0) return;
    workers.splice(i, 1);
    for (const [id, job] of pending) {
      if (job.worker !== w) continue;
      pending.delete(id);
      clearTimeout(job.timer);
      job.reject(err);
    }
    w.terminate().catch(() => {});
    log(`HEIC worker: ${err.message}`);
    pump();
  }

  function spawn() {
    const w = new Worker(script);
    w.busy = false;
    w.on('message', (msg) => {
      const job = pending.get(msg.id);
      pending.delete(msg.id);
      w.busy = false;
      if (job) {
        clearTimeout(job.timer);
        if (msg.error) log(`HEIC lỗi ${job.file}: ${msg.error}`);
        msg.error ? job.reject(userError('Không giải mã được ảnh HEIC này')) : job.resolve(msg);
      }
      pump();
    });
    w.on('error', (err) => drop(w, err));
    w.on('exit', (code) => drop(w, new Error(`Bộ giải mã HEIC dừng đột ngột (mã ${code})`)));
    workers.push(w);
    return w;
  }

  function pump() {
    while (high.length || low.length) {
      let w = workers.find((x) => !x.busy);
      if (!w && workers.length < size) {
        try { w = spawn(); } catch (err) {
          log(`Không tạo được HEIC worker: ${err.stack || err}`);
          for (const job of high.splice(0).concat(low.splice(0))) job.reject(err);
          return;
        }
      }
      if (!w) return;
      const job = high.length ? high.shift() : low.pop();
      w.busy = true;
      job.worker = w;
      job.timer = setTimeout(() => drop(w, userError('Giải mã HEIC quá lâu: ' + path.basename(job.file))), TIMEOUT);
      pending.set(job.id, job);
      w.postMessage({ id: job.id, file: job.file });
    }
  }

  return {
    decode(file, urgent) {
      return new Promise((resolve, reject) => {
        (urgent ? high : low).push({ id: ++seq, file, resolve, reject });
        pump();
      });
    },
  };
})();

/* ---------------- RAW: lấy ảnh JPEG xem trước nhúng trong file ---------------- */

function extractRawPreview(buf) {
  if (buf.toString('latin1', 0, 15) === 'FUJIFILMCCD-RAW') {
    const off = buf.readUInt32BE(84), len = buf.readUInt32BE(88);
    return { jpegs: [{ off, len }], orientation: 0 };
  }
  const order = buf.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return { jpegs: [], orientation: 0 };
  const le = order === 'II';
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 7: 1, 9: 4, 13: 4, 16: 8 };

  const jpegs = [];
  let orientation = 0;
  const seen = new Set();

  function values(entry) {
    const type = u16(entry + 2), count = u32(entry + 4);
    const size = (SIZE[type] || 1) * count;
    const at = size <= 4 ? entry + 8 : u32(entry + 8);
    const out = [];
    for (let i = 0; i < Math.min(count, 64); i++) {
      const o = at + i * (SIZE[type] || 1);
      if (o + 4 > buf.length) break;
      out.push(type === 3 ? u16(o) : u32(o));
    }
    return out;
  }

  function walk(ifd, depth) {
    if (!ifd || ifd + 2 > buf.length || seen.has(ifd) || depth > 8) return;
    seen.add(ifd);
    const n = u16(ifd);
    if (n > 1000) return;
    const tags = {};
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (e + 12 > buf.length) return;
      tags[u16(e)] = e;
    }
    const get = (t) => (tags[t] ? values(tags[t]) : []);
    if (depth === 0 && tags[0x112]) orientation = get(0x112)[0] || 0;

    const jOff = get(0x201)[0], jLen = get(0x202)[0];
    if (jOff && jLen) jpegs.push({ off: jOff, len: jLen });

    const comp = get(0x103)[0];
    const photometric = get(0x106)[0];
    const strips = get(0x111), counts = get(0x117);
    if ((comp === 6 || comp === 7) && photometric !== 32803 && photometric !== 34892 && strips.length === 1 && counts[0]) {
      jpegs.push({ off: strips[0], len: counts[0] });
    }
    for (const sub of get(0x14a)) walk(sub, depth + 1);
    const next = u32(ifd + 2 + n * 12);
    walk(next, depth);
  }

  walk(u32(4), 0);
  return { jpegs, orientation };
}

// Kiểm tra JPEG xem được (baseline / progressive)
function isViewableJpeg(buf, off, len) {
  if (off + 4 > buf.length || buf[off] !== 0xff || buf[off + 1] !== 0xd8) return false;
  let p = off + 2;
  const end = Math.min(buf.length, off + len);
  while (p + 4 < end) {
    if (buf[p] !== 0xff) return false;
    const m = buf[p + 1];
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) return true;
    if (m === 0xc3 || (m >= 0xc5 && m <= 0xcf && m !== 0xc8 && m !== 0xcc)) return false;
    if (m === 0xda) return false;
    p += 2 + buf.readUInt16BE(p + 2);
  }
  return false;
}

async function rawPreview(file) {
  const buf = await fs.promises.readFile(file);
  const { jpegs, orientation } = extractRawPreview(buf);
  const ok = jpegs
    .filter((j) => isViewableJpeg(buf, j.off, j.len))
    .sort((a, b) => b.len - a.len);
  for (const j of ok) {
    const jpeg = buf.subarray(j.off, j.off + j.len);
    try {
      const meta = await sharp(jpeg).metadata();
      if (meta.width) return { jpeg, orientation: meta.orientation ? 0 : orientation };
    } catch {}
  }
  const thumb = await exifr.thumbnail(buf).catch(() => null);
  if (thumb) return { jpeg: Buffer.from(thumb), orientation };
  throw userError('File RAW này không có ảnh xem trước');
}

// Xoay / lật theo thẻ Orientation của file RAW
function orient(img, o) {
  switch (o) {
    case 2: return img.flop();
    case 3: return img.rotate(180);
    case 4: return img.flip();
    case 5: return img.rotate(90).flop();
    case 6: return img.rotate(90);
    case 7: return img.rotate(270).flop();
    case 8: return img.rotate(270);
    default: return img.rotate();
  }
}

/* ---------------- Ảnh xem trước cỡ lớn ---------------- */

// Trả về đường dẫn file mà khung xem trước tải được trực tiếp.
async function getFull(file, urgent = true) {
  const ext = extOf(file);
  const kind = kindOf(ext);
  if (kind === 'native') return file;
  const key = await cacheKey(file, 'full');
  const out = path.join(cacheDir, 'full', key + '.jpg');
  if (await exists(out)) return out;
  return once('full:' + key, async () => {
    if (kind === 'heif') {
      const { width, height, data } = await heicPool.decode(file, urgent);
      return fullWritten(await writeAtomic(out, sharp(data, { raw: { width, height, channels: 4 } }).removeAlpha().jpeg({ quality: 90 })));
    }
    if (kind === 'raw') {
      const { jpeg, orientation } = await rawPreview(file);
      return fullWritten(await writeAtomic(out, orient(sharp(jpeg), orientation).jpeg({ quality: 92 })));
    }
    return fullWritten(await writeAtomic(out, sharp(file, { limitInputPixels: false }).rotate().jpeg({ quality: 92 })));
  });
}

/* ---------------- Ảnh thu nhỏ ---------------- */

// Lấy ảnh thu nhỏ của một ảnh
async function getThumb(file, size) {
  const ext = extOf(file);
  const kind = kindOf(ext);
  if (ext === 'bmp' || ext === 'ico') return file;
  const key = await cacheKey(file, 'thumb' + size);
  const out = path.join(cacheDir, 'thumbs', key + '.jpg');
  if (await exists(out)) return out;
  return once('thumb:' + key, () => thumbQueue(async () => {
    const resize = (img) => img.resize(size, size, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 });
    if (kind === 'raw') {
      const { jpeg, orientation } = await rawPreview(file);
      return writeAtomic(out, resize(orient(sharp(jpeg), orientation)));
    }
    if (kind === 'heif') {
      const full = path.join(cacheDir, 'full', (await cacheKey(file, 'full')) + '.jpg');
      if (await exists(full)) return writeAtomic(out, resize(sharp(full)));
      const { width, height, data } = await heicPool.decode(file, false);
      return writeAtomic(out, resize(sharp(data, { raw: { width, height, channels: 4 } }).removeAlpha()));
    }
    return writeAtomic(out, resize(sharp(file, { animated: false, limitInputPixels: false }).rotate()));
  }));
}

/* ---------------- Thông tin EXIF ---------------- */

const pad = (n) => String(n).padStart(2, '0');
const fmtDate = (d) => (d instanceof Date && !isNaN(d) ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '');

async function getMeta(file) {
  let x = {};
  try {
    x = (await exifr.parse(file, { tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: false, jfif: false, ihdr: false })) || {};
  } catch {}
  const st = await fs.promises.stat(file).catch(() => null);
  const exp = x.ExposureTime;
  return {
    make: x.Make ? String(x.Make).trim() : '',
    model: x.Model ? String(x.Model).trim() : '',
    lens: x.LensModel ? String(x.LensModel).trim() : '',
    fnumber: x.FNumber ? `ƒ/${+x.FNumber.toFixed(2)}` : '',
    exposure: exp ? (exp >= 1 ? `${+exp.toFixed(1)}s` : `1/${Math.round(1 / exp)}`) : '',
    iso: x.ISO ? String(x.ISO) : '',
    focal: x.FocalLengthIn35mmFormat ? `${x.FocalLengthIn35mmFormat}mm` : x.FocalLength ? `${+x.FocalLength.toFixed(1)}mm` : '',
    taken: fmtDate(x.DateTimeOriginal || x.CreateDate),
    modified: st ? fmtDate(st.mtime) : '',
    size: st ? st.size : 0,
    gps: typeof x.latitude === 'number' && typeof x.longitude === 'number' ? { lat: x.latitude, lon: x.longitude } : null,
    software: x.Software ? String(x.Software).trim() : '',
  };
}

/* ---------------- Chuyển đổi định dạng ---------------- */

const QUALITY = {
  high: { jpg: 92, webp: 90 },
  balanced: { jpg: 85, webp: 82 },
  small: { jpg: 75, webp: 70 },
};
const convertQueue = limiter(os.cpus().length >= 8 ? 3 : 2);
const sameFmt = (ext) => (ext === 'jpeg' || ext === 'jfif' ? 'jpg' : ext);
const exifDate = (d) => (d instanceof Date && !isNaN(d)
  ? `${d.getFullYear()}:${pad(d.getMonth() + 1)}:${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  : '');

// Lấy ngày chụp và máy ảnh để chép lại vào ảnh chuyển đổi
async function exifOf(file) {
  const x = (await exifr.parse(file, { tiff: true, exif: true, gps: false, xmp: false, icc: false, iptc: false }).catch(() => null)) || {};
  const ifd0 = {}, exif = {};
  if (x.Make) ifd0.Make = String(x.Make).trim();
  if (x.Model) ifd0.Model = String(x.Model).trim();
  const taken = exifDate(x.DateTimeOriginal || x.CreateDate);
  if (taken) { ifd0.DateTime = taken; exif.DateTimeOriginal = taken; exif.DateTimeDigitized = taken; }
  return { IFD0: ifd0, IFD2: exif };
}

// Đọc ảnh BMP không nén (8 / 24 / 32 bit) thành điểm ảnh RGBA
function decodeBmp(buf) {
  const bad = () => userError('Không đọc được ảnh BMP này');
  if (buf.length < 54 || buf.toString('latin1', 0, 2) !== 'BM') throw bad();
  const offset = buf.readUInt32LE(10), headerSize = buf.readUInt32LE(14);
  if (headerSize < 40) throw bad();
  const width = buf.readInt32LE(18), rawH = buf.readInt32LE(22);
  const bpp = buf.readUInt16LE(28), comp = buf.readUInt32LE(30);
  const height = Math.abs(rawH), topDown = rawH < 0;
  if (width <= 0 || !height || width > 30000 || height > 30000) throw bad();
  if (![8, 24, 32].includes(bpp) || !(comp === 0 || (comp === 3 && bpp === 32))) throw bad();
  const stride = Math.floor((bpp * width + 31) / 32) * 4;
  if (offset + stride * height > buf.length) throw bad();
  if (comp === 3 && (buf.readUInt32LE(54) !== 0x00ff0000 || buf.readUInt32LE(58) !== 0x0000ff00 || buf.readUInt32LE(62) !== 0x000000ff)) throw bad();
  let palette = null;
  if (bpp === 8) {
    const used = buf.readUInt32LE(46) || 256;
    palette = buf.subarray(14 + headerSize, 14 + headerSize + used * 4);
    if (palette.length < used * 4) throw bad();
  }
  const data = Buffer.alloc(width * height * 4);
  let alpha = false;
  for (let y = 0; y < height; y++) {
    let p = offset + (topDown ? y : height - 1 - y) * stride;
    let q = y * width * 4;
    for (let x = 0; x < width; x++, q += 4) {
      if (bpp === 8) {
        const c = buf[p++] * 4;
        data[q] = palette[c + 2]; data[q + 1] = palette[c + 1]; data[q + 2] = palette[c]; data[q + 3] = 255;
      } else {
        data[q] = buf[p + 2]; data[q + 1] = buf[p + 1]; data[q + 2] = buf[p];
        if (bpp === 32) { data[q + 3] = buf[p + 3]; if (buf[p + 3]) alpha = true; p += 4; } else { data[q + 3] = 255; p += 3; }
      }
    }
  }
  if (bpp === 32 && !alpha) for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { data, width, height };
}

// Ảnh BMP / ICO ở dạng sharp (dùng khi sao chép ảnh, chuyển đổi).
async function bmpOrIco(file) {
  if (extOf(file) === 'bmp') {
    const { data, width, height } = decodeBmp(await fs.promises.readFile(file));
    return sharp(data, { raw: { width, height, channels: 4 } });
  }
  const png = require('electron').nativeImage.createFromPath(file).toPNG();
  if (!png.length) throw userError('Không đọc được ảnh này');
  return sharp(png);
}

// Ảnh gốc ở dạng sharp, đã xoay đúng chiều. decoded = phải giải mã riêng (không còn EXIF gốc).
async function source(file) {
  const ext = extOf(file);
  const kind = kindOf(ext);
  if (kind === 'heif') {
    const { width, height, data } = await heicPool.decode(file, false);
    return { img: sharp(data, { raw: { width, height, channels: 4 } }).removeAlpha(), decoded: true };
  }
  if (kind === 'raw') {
    const { jpeg, orientation } = await rawPreview(file);
    return { img: orient(sharp(jpeg), orientation), decoded: true };
  }
  if (ext === 'bmp' || ext === 'ico') return { img: await bmpOrIco(file), decoded: true };
  return { img: sharp(file, { limitInputPixels: false, animated: false }).rotate(), decoded: false };
}

// Chuyển một ảnh sang jpg / webp / png, ghi ra out (không ghi đè ảnh gốc)
function convert(file, out, opts, cancelled = () => false) {
  return convertQueue(async () => {
    if (cancelled()) return null;
    const st = await fs.promises.stat(file);
    const { img, decoded } = await source(file);
    const limit = opts.format === 'webp' ? 16383 : Infinity;
    const side = Math.min(opts.maxSide || Infinity, limit);
    if (side !== Infinity) img.resize(side, side, { fit: 'inside', withoutEnlargement: true });
    if (opts.keepExif) {
      if (decoded) img.withExif(await exifOf(file));
      else img.keepExif();
    }
    img.keepIccProfile();
    const q = QUALITY[opts.quality] || QUALITY.balanced;
    if (opts.format === 'jpg') img.flatten({ background: '#ffffff' }).jpeg({ quality: q.jpg, mozjpeg: true });
    else if (opts.format === 'webp') img.webp({ quality: q.webp, effort: 5, smartSubsample: true });
    else img.png({ compressionLevel: 9, adaptiveFiltering: true });
    await writeAtomic(out, img);
    let size = (await fs.promises.stat(out)).size;
    if (!opts.maxSide && sameFmt(extOf(file)) === opts.format && size >= st.size) {
      await fs.promises.copyFile(file, out);
      size = st.size;
    }
    await fs.promises.utimes(out, st.atime, st.mtime).catch(() => {});
    return { inSize: st.size, outSize: size };
  });
}

/* ---------------- Bộ nhớ đệm ---------------- */

async function cacheSize() {
  let total = 0;
  for (const sub of ['thumbs', 'full']) {
    const dir = path.join(cacheDir, sub);
    for (const name of await fs.promises.readdir(dir).catch(() => [])) {
      const st = await fs.promises.stat(path.join(dir, name)).catch(() => null);
      if (st) total += st.size;
    }
  }
  return total;
}

async function clearCache() {
  for (const sub of ['thumbs', 'full']) {
    const dir = path.join(cacheDir, sub);
    await fs.promises.rm(dir, { recursive: true, force: true });
    await fs.promises.mkdir(dir, { recursive: true });
  }
}

// Ảnh dạng PNG để đưa vào Clipboard (mọi định dạng app mở được).
async function toPng(file) {
  const ext = extOf(file);
  if (ext === 'bmp' || ext === 'ico') return (await bmpOrIco(file)).png().toBuffer();
  return sharp(await getFull(file), { limitInputPixels: false }).png().toBuffer();
}

module.exports = { init, getThumb, getFull, getMeta, convert, toPng, cacheSize, clearCache };
