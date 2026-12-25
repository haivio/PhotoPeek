'use strict';

const $ = (id) => document.getElementById(id);
// Lấy câu báo lỗi từ lỗi IPC của Electron
const errText = (err) => String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });

/* ---------------- Trạng thái ---------------- */

let folders = [];
let driveRoots = [];
let prefs = {};
const scans = new Map();
let current = 'all';
let filter = 'all';
let query = '';
let inFolder = [];
let list = [];
let cur = null;
const picked = new Set();
let anchor = null;
let scale = 1, fitScale = 1, rot = 0, tx = 0, ty = 0;
let loadToken = 0;

const FMT = { jpg: 'JPEG', png: 'PNG', gif: 'GIF', webp: 'WebP', avif: 'AVIF', bmp: 'BMP', ico: 'ICO', svg: 'SVG', heic: 'HEIC', tiff: 'TIFF', dng: 'DNG (RAW)' };
const fmtOf = (ext) => (ext === 'jpeg' || ext === 'jfif' ? 'jpg' : ext === 'heif' || ext === 'hif' ? 'heic' : ext === 'tif' ? 'tiff' : ext);
const fmtLabel = (f) => FMT[f.fmt] || (f.kind === 'raw' ? `${f.fmt.toUpperCase()} (RAW)` : f.fmt.toUpperCase());
const fileUrl = (kind, p, extra = '') => `pp://${kind}/${encodeURIComponent(p)}${extra}`;
const thumbUrl = (f) => fileUrl('thumb', f.path, `?s=320&v=${Math.round(f.mtime)}`);
const fullUrl = (f) => fileUrl('full', f.path, `?v=${Math.round(f.mtime)}`);
const folderById = (id) => folders.find((d) => d.id === id);
const sep = (p) => p.replace(/[\\/]+$/, '').split(/[\\/]/);

function mb(bytes) {
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(1) + ' GB';
  if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}
function dateStr(ms) {
  const d = new Date(ms), p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/* ---------------- Khởi động ---------------- */

async function init() {
  applyState(await window.pp.state());
  current = prefs.current && (prefs.current === 'all' || folderById(prefs.current)) ? prefs.current : 'all';
  document.documentElement.style.setProperty('--thumb', prefs.thumbSize + 'px');
  document.documentElement.style.setProperty('--left', prefs.leftWidth + 'px');
  $('size').value = prefs.thumbSize;
  setTheme(prefs.theme || 'system', false);
  setView(prefs.view, false);
  setInfo(prefs.showInfo, false);
  setSide(prefs.showSources !== false, false);
  await refresh();
  updateCache();
  await Promise.all(folders.filter((d) => d.available).map((d) => scanOf(d.id).catch(() => null)));
  renderSources();
}

function applyState(st) {
  folders = st.folders;
  driveRoots = st.driveRoots;
  prefs = st.prefs;
  for (const id of scans.keys()) if (!folderById(id)) scans.delete(id);
}

async function scanOf(id) {
  const s = scans.get(id);
  if (s) return s;
  const p = window.pp.scan(id).then((r) => {
    r.files.forEach((f) => { f.fmt = fmtOf(f.ext); });
    r.files.sort((a, b) => collator.compare(a.rel, b.rel) || collator.compare(a.name, b.name));
    scans.set(id, r);
    return r;
  });
  scans.set(id, p);
  return p;
}

// Vẽ lại toàn bộ theo thư mục đang chọn.
async function refresh(keepPath) {
  renderSources();
  renderPath();
  const ids = current === 'all' ? folders.filter((d) => d.available).map((d) => d.id) : [current];
  const pending = ids.some((id) => !(scans.get(id) && scans.get(id).files));
  if (pending) gridMessage('Đang quét thư mục…');
  const results = await Promise.all(ids.map(scanOf));
  renderSources();
  const all = results.flatMap((r) => r.files);
  inFolder = all;
  if (filter !== 'all' && !all.some((f) => f.fmt === filter)) filter = 'all';
  renderChips();
  renderGrid();
  const target = list.find((f) => f.path === (keepPath || (cur && cur.path))) || list[0];
  if (target) select(target);
  else clearViewer();
  if (results.some((r) => r.truncated)) toast('Thư mục quá lớn, chỉ hiển thị 30.000 ảnh đầu tiên.');
}

/* ---------------- Cột thư mục ---------------- */

const ICO = {
  all: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  local: '<svg class="i" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  drive: '<svg class="gdrive" viewBox="0 0 24 24"><path d="M8.2 3h7.6l6.2 10.7-3.8 6.6H5.8L2 13.7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8.2 3 14.4 13.7H22M15.8 3 9.6 13.7 5.8 20.3M2 13.7h12.4l3.8 6.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" opacity=".7"/></svg>',
  plus: '<svg class="i" viewBox="0 0 24 24" style="width:15px;height:15px"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg class="i" viewBox="0 0 24 24" style="width:14px;height:14px"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  trash: '<svg class="i" viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
  unlink: '<svg class="i" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 13h6"/></svg>',
  copy: '<svg class="i" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  copyTo: '<svg class="i" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h6M13 10l3 3-3 3"/></svg>',
  convert: '<svg class="i" viewBox="0 0 24 24"><path d="M4 8h12l-3-3M20 16H8l3 3"/></svg>',
  sun: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg class="i" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
  monitor: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
};

function countOf(id) {
  const s = scans.get(id);
  return s && s.files ? s.files.length : '';
}

function subtitle(d) {
  if (!d.available) return 'Không truy cập được';
  if (d.kind === 'drive') {
    const root = driveRoots.find((r) => d.path.toLowerCase().startsWith(r.toLowerCase()));
    const rest = sep(d.path.slice(root ? root.length : 0)).filter(Boolean).slice(0, -1);
    return rest.length ? rest.join(' › ') : 'Google Drive';
  }
  const parts = sep(d.path);
  return parts.length > 1 ? parts.slice(0, -1).join('\\') + '\\' : '';
}

function srcRow(d) {
  const id = d ? d.id : 'all';
  const avail = folders.filter((x) => x.available);
  const n = d ? countOf(id) : avail.every((x) => countOf(x.id) !== '') ? avail.reduce((s, x) => s + countOf(x.id), 0) : '';
  return `<div class="src ${id === current ? 'on' : ''} ${d && !d.available ? 'off' : ''}" data-f="${id}" title="${esc(d ? d.path : 'Tất cả thư mục đã mở')}">
    <span class="src-ico">${ICO[d ? d.kind : 'all']}</span>
    <span class="src-name">${esc(d ? d.name : 'Tất cả thư mục')}${d ? `<span class="src-path">${esc(subtitle(d))}</span>` : ''}</span>
    <span class="src-n">${n}</span>
    ${d ? `<button class="src-x" title="Gỡ khỏi danh sách">${ICO.x}</button>` : ''}
  </div>`;
}

function renderSources() {
  const local = folders.filter((d) => d.kind === 'local');
  const drive = folders.filter((d) => d.kind === 'drive');
  const driveCard = driveRoots.length
    ? `<div class="drive-card"><div class="st ok">Đã nhận Google Drive</div>
        Ổ <b>${esc(driveRoots.map((r) => r.replace(/\\$/, '')).join(', '))}</b> của Google Drive for Desktop. Ảnh chưa có trên máy sẽ được tải khi bạn bấm xem.
        <div class="row"><button class="btn small" data-act="drive-pick">${ICO.drive} Thêm từ Drive</button></div></div>`
    : `<div class="drive-card"><div class="st no">Chưa thấy Google Drive</div>
        Cài <b>Google Drive for Desktop</b> và đăng nhập, ổ Drive sẽ hiện trong máy và thêm vào đây như thư mục thường.
        <div class="row"><button class="btn small" data-act="drive-dl">Tải về</button><button class="btn small" data-act="drive-check">Kiểm tra lại</button></div></div>`;
  $('sources').innerHTML = `
    <div class="src-title">Thư mục đã mở <button data-act="add" title="Thêm thư mục">${ICO.plus}</button></div>
    ${folders.length ? srcRow(null) : '<div class="src-path" style="padding:4px 8px">Chưa có thư mục nào</div>'}
    ${local.length ? '<div class="src-title">Trên máy</div>' : ''}
    ${local.map(srcRow).join('')}
    <div class="src-title">Google Drive</div>
    ${drive.map(srcRow).join('')}
    ${driveCard}
    <button class="add-src" data-act="add">${ICO.plus} Thêm thư mục</button>`;
}

$('sources').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]');
  if (act) {
    const a = act.dataset.act;
    if (a === 'add') return pickFolders();
    if (a === 'drive-pick') return pickFolders({ drive: true });
    if (a === 'drive-dl') return window.pp.downloadDrive();
    if (a === 'drive-check') {
      applyState(await window.pp.refreshDrive());
      renderSources();
      toast(driveRoots.length ? 'Đã tìm thấy Google Drive.' : 'Vẫn chưa thấy ổ Google Drive trên máy.');
      return;
    }
  }
  const row = e.target.closest('.src');
  if (!row) return;
  const id = row.dataset.f;
  if (e.target.closest('.src-x')) return removeFolder(id);
  document.body.classList.remove('side-open');
  if (id === current) return;
  current = id;
  filter = 'all';
  window.pp.setPrefs({ current });
  refresh();
});

async function pickFolders(opts) {
  const st = await window.pp.pickFolders(opts);
  if (!st) return;
  applyState(st);
  current = st.prefs.current;
  filter = 'all';
  refresh();
}

async function addPaths(paths) {
  if (!paths.length) return;
  const st = await window.pp.addFolders(paths);
  applyState(st);
  current = st.prefs.current;
  filter = 'all';
  refresh();
}

// Gỡ thư mục khỏi danh sách trong app
async function removeFolder(id) {
  const d = folderById(id);
  if (!d) return;
  const n = countOf(id);
  const ok = await confirmBox({
    icon: 'unlink',
    title: `Gỡ “${d.name}” khỏi danh sách?`,
    message: `${n !== '' ? `${n.toLocaleString('vi-VN')} ảnh trong thư mục này sẽ không còn hiện trong PhotoPeek. ` : ''}Thư mục và ảnh trên máy vẫn giữ nguyên, bạn có thể thêm lại bất cứ lúc nào.`,
    extra: `<div class="dlg-path">${ICO[d.kind]}<span>${esc(d.path)}</span></div>`,
    ok: 'Gỡ khỏi danh sách',
  });
  if (!ok) return;
  const { state, removed } = await window.pp.removeFolder(id);
  applyState(state);
  scans.delete(id);
  if (current === id) current = 'all';
  if (cur && cur.folder === id) cur = null;
  refresh();
  if (removed) {
    const name = sep(removed.path).pop();
    toast(`Đã gỡ “${name}” khỏi danh sách. Thư mục và ảnh trên máy vẫn còn nguyên.`, async () => {
      applyState(await window.pp.restoreFolder(removed));
      current = removed.id;
      refresh();
    });
  }
}

function renderPath() {
  const d = folderById(current);
  const parts = d ? sep(d.path) : ['Tất cả thư mục'];
  $('path').innerHTML = parts.map((p) => `<span>${esc(p)}</span>`).join('<span class="sep">›</span>');
  $('path').title = d ? d.path : '';
}

/* ---------------- Bộ lọc & lưới ảnh ---------------- */

function renderChips() {
  const count = {};
  inFolder.forEach((f) => { count[f.fmt] = (count[f.fmt] || 0) + 1; });
  const entries = Object.entries(count).sort((a, b) => b[1] - a[1]);
  const chips = [['all', 'Tất cả', inFolder.length], ...entries.map(([k, n]) => [k, k.toUpperCase(), n])];
  $('chips').innerHTML = inFolder.length
    ? chips.map(([k, l, n]) => `<span class="chip ${k === filter ? 'on' : ''}" data-k="${k}">${l} · ${n}</span>`).join('')
    : '';
  $('stBreak').innerHTML = entries.map(([k, n]) => `${k.toUpperCase()} <b>${n}</b>`).join(' · ');
}
$('chips').addEventListener('click', (e) => {
  const k = e.target.dataset.k;
  if (!k) return;
  filter = k;
  renderChips();
  renderGrid();
  if (!list.includes(cur) && list[0]) select(list[0]);
});

function gridMessage(html) {
  $('grid').innerHTML = `<div class="grid-msg">${html}</div>`;
}

const thumbObserver = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    const img = en.target;
    thumbObserver.unobserve(img);
    img.src = img.dataset.src;
  }
}, { root: $('grid'), rootMargin: '400px 0px' });

function renderGrid() {
  thumbObserver.disconnect();
  const q = query.toLowerCase();
  list = inFolder.filter((f) => (filter === 'all' || f.fmt === filter) && (!q || f.name.toLowerCase().includes(q)));
  $('stTotal').textContent = list.length.toLocaleString('vi-VN') + ' ảnh';
  if (picked.size) {
    const shown = new Set(list.map((f) => f.path));
    for (const p of picked) if (!shown.has(p)) picked.delete(p);
  }
  renderPickbar();
  $('grid').classList.toggle('picking', picked.size > 0);
  if (!folders.length) {
    gridMessage(`<b>Chưa mở thư mục nào</b><br>Bấm “Thêm thư mục” hoặc kéo thả thư mục vào cửa sổ.<br>
      <button class="btn primary" data-act="add">${ICO.local} Thêm thư mục</button>`);
    return;
  }
  if (!list.length) {
    gridMessage(inFolder.length ? 'Không có ảnh nào khớp với bộ lọc.' : 'Thư mục này chưa có ảnh nào.');
    return;
  }
  const html = list.map((f, i) => `
    <div class="tile${f === cur ? ' sel' : ''}${picked.has(f.path) ? ' pick' : ''}" data-i="${i}" title="${esc(f.rel ? f.rel + '\\' + f.name : f.name)}">
      <div class="thumb"><img data-src="${esc(thumbUrl(f))}" alt="" draggable="false"><span class="check"></span></div>
      <span class="badge ${f.kind === 'heif' ? 'heic' : f.kind === 'raw' ? 'raw' : ''}">${f.fmt.toUpperCase()}</span>
      ${f.live ? '<span class="badge live">LIVE</span>' : ''}
      <div class="name">${esc(f.name)}</div>
      <span class="meta">${dateStr(f.mtime)}</span>
      <span class="meta">${mb(f.size)}</span>
    </div>`).join('');
  $('grid').innerHTML = html;
  for (const img of $('grid').querySelectorAll('img')) {
    img.onload = () => img.classList.add('ok');
    img.onerror = () => img.parentElement.classList.add('err');
    thumbObserver.observe(img);
  }
}
$('grid').addEventListener('click', (e) => {
  if (e.target.closest('[data-act="add"]')) return pickFolders();
  const t = e.target.closest('.tile');
  if (!t) return;
  const f = list[+t.dataset.i];
  if (e.shiftKey) return pickRange(f, e.ctrlKey || picked.size > 0);
  if (e.ctrlKey || picked.size || e.target.closest('.check')) return togglePick(f);
  anchor = f;
  select(f);
});

/* ---------------- Chọn nhiều ảnh ---------------- */

const targets = () => (picked.size ? list.filter((f) => picked.has(f.path)) : cur ? [cur] : []);

function paintPicks() {
  const tiles = $('grid').children;
  if (list.length && tiles.length === list.length) list.forEach((f, i) => tiles[i].classList.toggle('pick', picked.has(f.path)));
  $('grid').classList.toggle('picking', picked.size > 0);
  renderPickbar();
}

// Chọn / bỏ chọn một ảnh
function togglePick(f) {
  if (picked.has(f.path)) picked.delete(f.path);
  else {
    picked.add(f.path);
    select(f);
  }
  anchor = f;
  paintPicks();
}

function pickRange(f, add) {
  const a = list.indexOf(anchor && list.includes(anchor) ? anchor : cur || f);
  const b = list.indexOf(f);
  if (!add) picked.clear();
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) picked.add(list[i].path);
  select(f);
  paintPicks();
}

function pickAll() {
  for (const f of list) picked.add(f.path);
  paintPicks();
}

function clearPicks() {
  picked.clear();
  paintPicks();
}

function renderPickbar() {
  const bar = $('pickbar');
  bar.hidden = !picked.size;
  if (!picked.size) return;
  const files = targets();
  $('pickN').textContent = `Đã chọn ${files.length.toLocaleString('vi-VN')} ảnh`;
  $('pickSize').textContent = mb(files.reduce((s, f) => s + f.size, 0));
  $('pickAll').hidden = files.length === list.length;
  for (const b of bar.querySelectorAll('.pick-acts [data-act]')) b.toggleAttribute('data-pro', files.length > 1);
}

$('pickbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  if (a === 'all') return pickAll();
  if (a === 'none') return clearPicks();
  const files = targets();
  if (a === 'copy') copyFiles(files);
  if (a === 'copyto') copyTo(files);
  if (a === 'convert') openConvert(files);
  if (a === 'trash') trashFiles(files);
});

/* ---------------- Xem ảnh ---------------- */

function loadingText(f) {
  const d = folderById(f.folder);
  if (d && d.kind === 'drive') return 'Đang tải từ Google Drive…';
  if (f.kind === 'heif') return 'Đang giải mã HEIC…';
  if (f.kind === 'raw') return 'Đang đọc ảnh xem trước từ RAW…';
  return 'Đang tải ảnh…';
}

function clearViewer() {
  cur = null;
  $('big').removeAttribute('src');
  stopLive();
  $('stage').classList.add('empty');
  $('spin').classList.remove('show');
  $('counter').hidden = true;
  $('livebtn').classList.remove('show');
  $('stageMsg').innerHTML = folders.length ? '<div>Chọn một ảnh để xem</div>' : '<div><b>Chào mừng đến với PhotoPeek</b>Thêm thư mục ảnh ở cột bên trái để bắt đầu.</div>';
  $('stageMsg').classList.add('show');
  $('info').innerHTML = '';
}

function select(f) {
  if (!f) return;
  cur = f;
  const i = list.indexOf(f);
  document.querySelectorAll('.tile.sel').forEach((t) => t.classList.remove('sel'));
  const tile = $('grid').querySelector(`.tile[data-i="${i}"]`);
  if (tile) { tile.classList.add('sel'); tile.scrollIntoView({ block: 'nearest' }); }
  $('counter').hidden = false;
  $('counter').textContent = `${(i + 1).toLocaleString('vi-VN')} / ${list.length.toLocaleString('vi-VN')}`;
  $('livebtn').classList.toggle('show', !!f.live);
  $('stage').classList.remove('empty');
  $('stageMsg').classList.remove('show');
  stopLive();
  rot = 0;

  const token = ++loadToken;
  const url = fullUrl(f);
  const spinTimer = setTimeout(() => {
    if (token !== loadToken) return;
    $('spin').textContent = loadingText(f);
    $('spin').classList.add('show');
    $('big').classList.add('fading');
  }, 180);
  const pre = new Image();
  pre.onload = () => {
    if (token !== loadToken) return;
    clearTimeout(spinTimer);
    $('spin').classList.remove('show');
    const big = $('big');
    big.classList.remove('fading');
    big.src = url;
    big.dataset.w = pre.naturalWidth;
    big.dataset.h = pre.naturalHeight;
    fit();
    renderInfo(f, pre.naturalWidth, pre.naturalHeight);
    prefetch(i);
  };
  pre.onerror = async () => {
    if (token !== loadToken) return;
    clearTimeout(spinTimer);
    $('spin').classList.remove('show');
    $('big').removeAttribute('src');
    let reason = '';
    if (f.kind !== 'native') {
      try {
        const res = await fetch(url);
        if (!res.ok) reason = await res.text();
      } catch {}
    }
    if (token !== loadToken) return;
    $('stageMsg').innerHTML = `<div><b>Không mở được ảnh này</b>${esc(reason || 'File có thể bị hỏng hoặc định dạng chưa hỗ trợ.')}</div>`;
    $('stageMsg').classList.add('show');
    renderInfo(f);
  };
  pre.src = url;
  renderInfo(f);
}

// Chuẩn bị sẵn ảnh kế tiếp / trước đó
function prefetch(i) {
  for (const j of [i + 1, i - 1]) {
    const f = list[j];
    if (f && f.kind !== 'native') new Image().src = fullUrl(f);
  }
}

function step(d) {
  if (!list.length) return;
  const i = Math.max(0, list.indexOf(cur));
  select(list[(i + d + list.length) % list.length]);
}

/* ---------------- Phóng to / kéo / xoay ---------------- */

function apply() {
  const img = $('big');
  img.style.width = img.dataset.w + 'px';
  img.style.height = img.dataset.h + 'px';
  img.style.transform = `translate(-50%,-50%) translate(${tx}px,${ty}px) rotate(${rot}deg) scale(${scale})`;
  $('zoomLbl').textContent = Math.abs(scale - fitScale) < 0.001 ? 'Vừa' : Math.round(scale * 100) + '%';
}
function fit() {
  const img = $('big');
  if (!img.dataset.w) return;
  const st = $('stage').getBoundingClientRect();
  const w = +img.dataset.w, h = +img.dataset.h;
  const sw = rot % 180 ? h : w, sh = rot % 180 ? w : h;
  const full = !!document.fullscreenElement;
  fitScale = Math.min((st.width - (full ? 0 : 48)) / sw, (st.height - (full ? 0 : 96)) / sh, 1);
  scale = fitScale;
  tx = ty = 0;
  apply();
}
function zoom(k, cx, cy) {
  const old = scale;
  scale = Math.min(Math.max(scale * k, fitScale * 0.5, 0.02), 8);
  if (cx !== undefined) {
    const r = $('stage').getBoundingClientRect();
    const px = cx - r.left - r.width / 2 - tx, py = cy - r.top - r.height / 2 - ty;
    tx -= px * (scale / old - 1);
    ty -= py * (scale / old - 1);
  }
  apply();
}
$('zIn').onclick = () => zoom(1.25);
$('zOut').onclick = () => zoom(0.8);
$('fit').onclick = fit;
$('actual').onclick = () => { scale = 1; tx = ty = 0; apply(); };
$('rot').onclick = () => { rot = (rot + 90) % 360; fit(); };
$('stage').addEventListener('wheel', (e) => {
  if (!cur) return;
  e.preventDefault();
  zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY);
}, { passive: false });
$('stage').addEventListener('dblclick', (e) => { if (!e.target.closest('button')) fit(); });
let drag = null;
$('stage').addEventListener('mousedown', (e) => {
  if (e.button !== 0 || e.target.closest('button') || !cur) return;
  drag = [e.clientX - tx, e.clientY - ty];
  $('stage').classList.add('panning');
});
addEventListener('mousemove', (e) => { if (drag) { tx = e.clientX - drag[0]; ty = e.clientY - drag[1]; apply(); } });
addEventListener('mouseup', () => { drag = null; $('stage').classList.remove('panning'); });
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('fs').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $('stage').requestFullscreen());
document.addEventListener('fullscreenchange', () => requestAnimationFrame(fit));
new ResizeObserver(() => fit()).observe($('stage'));

/* ---------------- Live Photo ---------------- */

function stopLive() {
  const v = $('liveVideo');
  v.pause();
  v.removeAttribute('src');
  v.load();
  v.classList.remove('show');
  $('livebtn').classList.remove('on');
}
$('livebtn').onclick = () => {
  const v = $('liveVideo');
  if (v.classList.contains('show')) return stopLive();
  if (!cur || !cur.live) return;
  v.src = fileUrl('file', cur.live);
  v.classList.add('show');
  $('livebtn').classList.add('on');
  v.play().catch(() => { stopLive(); toast('Không phát được video Live Photo (máy chưa hỗ trợ giải mã HEVC).'); });
};
$('liveVideo').onended = stopLive;
$('liveVideo').onerror = () => { if ($('liveVideo').getAttribute('src')) { stopLive(); toast('Không phát được video Live Photo (máy chưa hỗ trợ giải mã HEVC).'); } };

/* ---------------- Bảng thông tin ---------------- */

async function renderInfo(f, w, h) {
  const d = folderById(f.folder);
  const dir = d ? (f.rel ? d.path.replace(/\\$/, '') + '\\' + f.rel : d.path) : '';
  const draw = (m) => {
    if (cur !== f) return;
    const mp = w && h ? ` (${(w * h / 1e6).toFixed(1)} MP)` : '';
    const shot = m && (m.fnumber || m.exposure || m.iso || m.focal)
      ? `<div class="shot"><div>${esc(m.fnumber || '-')}<small>Khẩu</small></div><div>${esc(m.exposure || '-')}<small>Tốc độ</small></div><div>${esc(m.iso || '-')}<small>ISO</small></div><div>${esc(m.focal || '-')}<small>Tiêu cự</small></div></div>`
      : '';
    const cam = m && (m.make || m.model || m.lens || m.gps)
      ? `<div class="sec"><h3>Máy ảnh</h3><dl class="kv">
          ${m.make ? `<dt>Hãng</dt><dd>${esc(m.make)}</dd>` : ''}
          ${m.model ? `<dt>Đời máy</dt><dd>${esc(m.model)}</dd>` : ''}
          ${m.lens ? `<dt>Ống kính</dt><dd>${esc(m.lens)}</dd>` : ''}
          ${m.software ? `<dt>Phần mềm</dt><dd>${esc(m.software)}</dd>` : ''}
          ${m.gps ? `<dt>Vị trí</dt><dd><a href="https://www.google.com/maps?q=${m.gps.lat},${m.gps.lon}" target="_blank">${m.gps.lat.toFixed(5)}, ${m.gps.lon.toFixed(5)}</a></dd>` : ''}
        </dl></div>`
      : '';
    $('info').innerHTML = `
      <h2>${esc(f.name)}</h2>
      <div class="sub">${esc(fmtLabel(f))}${f.live ? ' · Live Photo' : ''}</div>
      ${shot}
      <div class="sec"><h3>Tệp</h3><dl class="kv">
        <dt>Kích thước</dt><dd>${w && h ? `${w} × ${h}${mp}` : '…'}</dd>
        <dt>Dung lượng</dt><dd>${mb(m && m.size ? m.size : f.size)}</dd>
        ${m && m.taken ? `<dt>Ngày chụp</dt><dd>${esc(m.taken)}</dd>` : ''}
        <dt>Ngày sửa</dt><dd>${esc(m && m.modified ? m.modified : dateStr(f.mtime))}</dd>
        <dt>Thư mục</dt><dd>${esc(dir)}</dd>
        ${d && d.kind === 'drive' ? '<dt>Nguồn</dt><dd>Google Drive</dd>' : ''}
      </dl></div>
      ${cam}
      <div class="actions">
        <button class="btn" data-act="show">${ICO.local}Hiện trong thư mục</button>
        <button class="btn" data-act="copy">${ICO.copy}Sao chép ảnh</button>
        <button class="btn" data-act="convert">${ICO.convert}Chuyển đổi / Nén…</button>
        <button class="btn danger" data-act="trash">${ICO.trash}Đưa vào Thùng rác</button>
      </div>`;
  };
  draw(f.meta);
  if (!f.meta) {
    f.meta = await window.pp.meta(f.path).catch(() => null);
    draw(f.meta);
  }
}

$('info').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || !cur) return;
  const f = cur;
  if (b.dataset.act === 'show') window.pp.showInFolder(f.path);
  if (b.dataset.act === 'copy') copyImage(f);
  if (b.dataset.act === 'convert') openConvert([f]);
  if (b.dataset.act === 'trash') trashFiles([f]);
});

async function copyImage(f) {
  try {
    await window.pp.copyImage(f.path);
    toast('Đã sao chép ảnh, dán (Ctrl+V) vào Zalo, Word, Paint…');
  } catch (err) {
    toast('Không sao chép được ảnh: ' + errText(err));
  }
}

// Chép ảnh vào Clipboard (nhiều ảnh: chép file, một ảnh: chép hình)
async function copyFiles(files) {
  if (files.length === 1) return copyImage(files[0]);
  if (!files.length) return;
  try {
    await window.pp.copyFiles(files.map((f) => f.path));
    toast(`Đã sao chép ${files.length} ảnh, dán (Ctrl+V) vào thư mục, Zalo…`);
  } catch (err) {
    toast('Không sao chép được ảnh' + '.');
  }
}

async function copyTo(files) {
  if (!files.length) return;
  const r = await window.pp.copyTo(files.map((f) => f.path)).catch((err) => { toast('Không sao chép được ảnh' + '.'); return null; });
  if (!r) return;
  const msg = `Đã sao chép ${r.copied} ảnh tới “${sep(r.dir).pop()}”` + (r.failed ? ` (${r.failed} ảnh lỗi)` : '') + '.';
  toast(msg, r.first ? () => window.pp.showInFolder(r.first) : null, 'Mở thư mục');
}

const strip = (files) => `<div class="strip">${files.slice(0, 5).map((f) => `<img src="${esc(thumbUrl(f))}" alt="">`).join('')}${files.length > 5 ? `<span>+${(files.length - 5).toLocaleString('vi-VN')}</span>` : ''}</div>`;

async function trashFiles(files) {
  if (!files.length) return;
  const onDrive = files.some((f) => (folderById(f.folder) || {}).kind === 'drive');
  const one = files.length === 1;
  const ok = await confirmBox({
    icon: 'trash',
    danger: true,
    title: one ? `Đưa “${files[0].name}” vào Thùng rác?` : `Đưa ${files.length.toLocaleString('vi-VN')} ảnh vào Thùng rác?`,
    message: (onDrive
      ? `${one ? 'Ảnh này nằm' : 'Có ảnh nằm'} trên Google Drive nên cũng sẽ vào Thùng rác của Google Drive (khôi phục được trong 30 ngày).`
      : `Bạn có thể khôi phục lại ${one ? 'ảnh' : 'các ảnh này'} từ Thùng rác của Windows.`)
      + (files.some((f) => f.live && /\.mov$/i.test(f.live)) ? ' Đoạn video Live Photo đi kèm cũng vào Thùng rác.' : ''),
    extra: strip(files),
    ok: 'Đưa vào Thùng rác',
  });
  if (!ok) return;
  const done = await window.pp.trash(files.map((f) => f.path)).catch((err) => { toast('Không xoá được: ' + errText(err)); return []; });
  if (!done.length) {
    toast('Không xoá được ảnh, file có thể đang được mở ở chương trình khác.');
    return;
  }
  const gone = new Set(done);
  const old = list;
  const ci = old.indexOf(cur);
  for (const id of new Set(files.map((f) => f.folder))) {
    const s = scans.get(id);
    if (s && s.files) s.files = s.files.filter((f) => !gone.has(f.path));
  }
  inFolder = inFolder.filter((f) => !gone.has(f.path));
  for (const p of gone) picked.delete(p);
  renderSources();
  renderChips();
  renderGrid();
  if (!cur || gone.has(cur.path)) {
    const next = old.slice(ci + 1).find((f) => !gone.has(f.path)) || old.slice(0, Math.max(ci, 0)).reverse().find((f) => !gone.has(f.path));
    next ? select(next) : clearViewer();
  }
  const fail = files.length - done.length;
  toast((done.length === 1 ? `Đã đưa “${sep(done[0]).pop()}” vào Thùng rác.` : `Đã đưa ${done.length} ảnh vào Thùng rác.`) + (fail ? ` ${fail} ảnh không xoá được.` : ''));
}

/* ---------------- Hộp thoại xác nhận ---------------- */

function confirmBox({ title, message, extra = '', ok = 'Đồng ý', danger = false, icon = 'trash' }) {
  return new Promise((resolve) => {
    const d = $('modal');
    $('mIco').innerHTML = ICO[icon];
    $('mIco').className = 'dlg-ico' + (danger ? ' danger' : '');
    $('mTitle').textContent = title;
    $('mMsg').textContent = message;
    $('mExtra').innerHTML = extra;
    $('mOk').textContent = ok;
    $('mOk').className = 'btn ' + (danger ? 'danger-fill' : 'primary');
    const finish = (v) => {
      d.onclose = null;
      if (d.open) d.close();
      resolve(v);
    };
    $('mOk').onclick = () => finish(true);
    $('mNo').onclick = () => finish(false);
    d.onclose = () => finish(false);
    d.showModal();
    (danger ? $('mNo') : $('mOk')).focus();
  });
}

for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('mousedown', (e) => {
    if (e.target === d && !(conv && conv.running)) d.close();
  });
}

/* ---------------- Chuyển đổi & nén ---------------- */

const CONV_DEFAULT = { format: 'jpg', quality: 'balanced', maxSide: 0, keepExif: true, dest: 'same' };
const FMT_HINT = {
  jpg: 'Mở được ở mọi nơi: Zalo, Word, điện thoại, máy in…',
  webp: 'Nhẹ hơn JPG khoảng 25-35% ở cùng chất lượng. Hợp để đăng web; vài phần mềm cũ chưa mở được.',
  png: 'Không mất chút chất lượng nào, nhưng ảnh chụp sẽ nặng hơn nhiều. Hợp cho ảnh chụp màn hình, hình có chữ.',
};
const Q_HINT = {
  high: 'Gần như y hệt ảnh gốc, giảm dung lượng ít.',
  balanced: 'Mắt thường không thấy khác ảnh gốc, nhưng nhẹ hơn nhiều. Nên dùng.',
  small: 'Nhẹ nhất, hợp gửi qua mạng. Phóng to sát có thể thấy khác chút.',
};
let conv = null;

function savedText(a, b) {
  if (!a) return '';
  const pct = Math.round((1 - b / a) * 100);
  return `${mb(a)} → ${mb(b)}` + (pct > 0 ? ` · nhẹ hơn ${pct}%` : pct < 0 ? ` · nặng hơn ${-pct}%` : '');
}

function openConvert(files) {
  if (!files.length) return;
  conv = { files, opts: { ...CONV_DEFAULT, ...(prefs.convert || {}) }, running: false };
  const one = files.length === 1;
  $('convTitle').textContent = one ? 'Chuyển đổi & nén ảnh' : `Chuyển đổi & nén ${files.length.toLocaleString('vi-VN')} ảnh`;
  $('convSub').textContent = one ? `${files[0].name} · ${mb(files[0].size)}` : `Tổng dung lượng ${mb(files.reduce((s, f) => s + f.size, 0))}`;
  $('convSize').value = String(conv.opts.maxSide);
  if ($('convSize').selectedIndex < 0) $('convSize').value = '0';
  $('convExif').checked = conv.opts.keepExif;
  $('conv').classList.remove('busy', 'finished');
  $('convProg').hidden = true;
  $('convGo').hidden = false;
  $('convOpen').hidden = true;
  $('convCancel').textContent = 'Huỷ';
  $('convCancel').disabled = false;
  paintConv();
  $('conv').showModal();
  $('convGo').focus();
}

function paintConv() {
  const o = conv.opts;
  for (const g of $('conv').querySelectorAll('.opts')) {
    for (const b of g.children) b.classList.toggle('on', b.dataset.v === String(o[g.dataset.name]));
  }
  $('convFmtHint').textContent = FMT_HINT[o.format];
  $('convQField').hidden = o.format === 'png';
  $('convQHint').textContent = Q_HINT[o.quality];
  $('convExifHint').hidden = !conv.files.some((f) => f.kind === 'heif' || f.kind === 'raw');
}

$('conv').addEventListener('click', (e) => {
  const b = e.target.closest('.opts button');
  if (!b || !conv || conv.running) return;
  conv.opts[b.parentElement.dataset.name] = b.dataset.v;
  paintConv();
});
$('convSize').onchange = (e) => { conv.opts.maxSide = +e.target.value; };
$('convExif').onchange = (e) => { conv.opts.keepExif = e.target.checked; };
$('conv').addEventListener('cancel', (e) => { if (conv && conv.running) e.preventDefault(); });
$('convCancel').onclick = () => {
  if (!conv.running) return $('conv').close();
  window.pp.cancelConvert();
  $('convCancel').disabled = true;
  $('convProgText').textContent = 'Đang dừng, chờ xong các ảnh đang xử lý…';
};

function setProgress(p) {
  if (!conv || !conv.running) return;
  $('convBar').style.width = (p.total ? (p.done / p.total) * 100 : 0) + '%';
  $('convProgText').textContent = `${p.done.toLocaleString('vi-VN')} / ${p.total.toLocaleString('vi-VN')} ảnh` + (p.inBytes ? ` · ${savedText(p.inBytes, p.outBytes)}` : '');
}
window.pp.on('convert:progress', setProgress);

$('convGo').onclick = async () => {
  const c = conv;
  prefs.convert = c.opts;
  window.pp.setPrefs({ convert: c.opts });
  c.running = true;
  $('conv').classList.add('busy');
  $('convGo').hidden = true;
  $('convProg').hidden = false;
  setProgress({ done: 0, total: c.files.length, inBytes: 0, outBytes: 0 });
  let r = null;
  try {
    r = await window.pp.convert(c.files.map((f) => f.path), c.opts);
  } catch (err) {
    toast('Lỗi khi chuyển đổi: ' + errText(err));
  }
  c.running = false;
  $('conv').classList.remove('busy');
  $('convCancel').disabled = false;
  if (!r) {
    $('convGo').hidden = false;
    $('convProg').hidden = true;
    return;
  }
  const ok = r.done - r.failed.length;
  $('conv').classList.add('finished');
  $('convBar').style.width = (r.done / r.total) * 100 + '%';
  $('convProgText').innerHTML = (r.cancelled ? `<b>Đã dừng</b> sau ${ok} / ${r.total} ảnh` : `<b>Xong ${ok.toLocaleString('vi-VN')} ảnh</b>`)
    + (r.inBytes ? ` · ${esc(savedText(r.inBytes, r.outBytes))}` : '')
    + (r.failed.length ? `<br><span class="err">${r.failed.length} ảnh lỗi: ${esc(r.failed.slice(0, 3).join(', '))}${r.failed.length > 3 ? '…' : ''}</span>` : '');
  $('convCancel').textContent = 'Đóng';
  $('convOpen').hidden = !r.first;
  $('convOpen').onclick = () => window.pp.showInFolder(r.first);
  if (c.opts.dest !== 'pick' && ok) {
    for (const id of new Set(c.files.map((f) => f.folder))) scans.delete(id);
    refresh(cur && cur.path);
  }
};

/* ---------------- Tooltip ---------------- */

let tipEl = null, tipTimer = 0;
function hideTip() {
  clearTimeout(tipTimer);
  tipEl = null;
  $('tip').classList.remove('show');
}
function showTip(el) {
  if (!el.isConnected || el !== tipEl) return;
  const tip = $('tip');
  const m = el.dataset.tip.match(/^(.*\S)\s*\(([^()]{1,10})\)$/);
  tip.innerHTML = m ? `${esc(m[1])}<kbd>${esc(m[2])}</kbd>` : esc(el.dataset.tip);
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let top = r.bottom + 8;
  const above = top + h > innerHeight - 8 || r.top + r.height / 2 > innerHeight * 0.6;
  if (above) top = r.top - h - 8;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
  tip.style.left = left + 'px';
  tip.style.top = top + 'px';
  tip.classList.toggle('above', above);
  tip.classList.add('show');
}
document.addEventListener('mouseover', (e) => {
  const el = e.target.closest('[title], [data-tip]');
  if (el === tipEl) return;
  hideTip();
  if (!el || el.closest('dialog')) return;
  if (el.hasAttribute('title')) {
    el.dataset.tip = el.getAttribute('title');
    el.removeAttribute('title');
  }
  if (!el.dataset.tip) return;
  tipEl = el;
  tipTimer = setTimeout(() => showTip(el), el.classList.contains('tile') || el.classList.contains('src') ? 700 : 350);
});
document.documentElement.addEventListener('mouseleave', hideTip);
addEventListener('mousedown', hideTip, true);
addEventListener('wheel', hideTip, { capture: true, passive: true });
addEventListener('keydown', hideTip, true);
addEventListener('blur', hideTip);

/* ---------------- Sáng / tối ---------------- */

const THEMES = { system: ['Theo Windows', ICO.monitor], light: ['Sáng', ICO.sun], dark: ['Tối', ICO.moon] };
function setTheme(t, save = true) {
  if (!THEMES[t]) t = 'system';
  prefs.theme = t;
  $('themeBtn').innerHTML = THEMES[t][1];
  $('themeBtn').dataset.tip = `Giao diện: ${THEMES[t][0]}`;
  if (save) window.pp.setPrefs({ theme: t });
}
$('themeBtn').onclick = () => {
  const order = Object.keys(THEMES);
  setTheme(order[(order.indexOf(prefs.theme) + 1) % order.length]);
  toast(`Giao diện: ${THEMES[prefs.theme][0]}`);
};

/* ---------------- Giao diện khác ---------------- */

function setView(v, save = true) {
  $('grid').classList.toggle('list', v === 'list');
  $('vGrid').classList.toggle('on', v !== 'list');
  $('vList').classList.toggle('on', v === 'list');
  if (save) window.pp.setPrefs({ view: v });
}
$('vGrid').onclick = () => setView('grid');
$('vList').onclick = () => setView('list');

// Ẩn / hiện cột "Thư mục đã mở"
function setSide(show, save = true) {
  document.body.classList.toggle('noside', !show);
  $('sideBtn').dataset.tip = `${show ? 'Ẩn' : 'Hiện'} cột thư mục (Ctrl+B)`;
  $('sideBtn').removeAttribute('title');
  if (save) window.pp.setPrefs({ showSources: show });
}
// Cửa sổ hẹp (ghép nửa màn hình)
const narrow = () => innerWidth <= 1100;
$('sideBtn').onclick = () => {
  if (narrow()) document.body.classList.toggle('side-open');
  else setSide(document.body.classList.contains('noside'));
};
$('sideScrim').onclick = () => document.body.classList.remove('side-open');
addEventListener('resize', () => { if (!narrow()) document.body.classList.remove('side-open'); });

function setInfo(show, save = true) {
  $('viewer').classList.toggle('noinfo', !show);
  $('infoBtn').classList.toggle('on', show);
  if (save) window.pp.setPrefs({ showInfo: show });
}
$('infoBtn').onclick = () => setInfo($('viewer').classList.contains('noinfo'));

$('size').oninput = (e) => document.documentElement.style.setProperty('--thumb', e.target.value + 'px');
$('size').onchange = (e) => window.pp.setPrefs({ thumbSize: +e.target.value });

let qTimer;
$('q').oninput = (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => {
    query = e.target.value.trim();
    renderGrid();
    if (list.length && !list.includes(cur)) select(list[0]);
  }, 120);
};

$('openBtn').onclick = () => pickFolders();
window.pp.on('menu:add', () => pickFolders());

$('splitter').onmousedown = (e) => {
  e.preventDefault();
  $('splitter').classList.add('drag');
  const left = $('sources').getBoundingClientRect().right;
  const mv = (ev) => document.documentElement.style.setProperty('--left', Math.round(Math.min(Math.max(ev.clientX - left, 220), innerWidth - left - 360)) + 'px');
  const up = () => {
    removeEventListener('mousemove', mv);
    removeEventListener('mouseup', up);
    $('splitter').classList.remove('drag');
    window.pp.setPrefs({ leftWidth: parseInt(getComputedStyle(document.documentElement).getPropertyValue('--left'), 10) });
  };
  addEventListener('mousemove', mv);
  addEventListener('mouseup', up);
};

function toast(msg, action, label = 'Hoàn tác') {
  const t = $('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(label)}</button>` : ''}`;
  t.classList.add('show');
  if (action) t.querySelector('button').onclick = () => { t.classList.remove('show'); action(); };
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), action ? 8000 : 4000);
}

async function updateCache() {
  $('stCache').textContent = mb(await window.pp.cacheSize());
}
$('clearCache').onclick = async () => {
  await window.pp.clearCache();
  updateCache();
  toast('Đã xoá bộ nhớ đệm. Ảnh thu nhỏ sẽ được tạo lại khi cần.');
};
setInterval(updateCache, 30000);

window.pp.on('folder:changed', (id) => {
  scans.delete(id);
  if (current === 'all' || current === id) refresh(cur && cur.path);
  else renderSources();
});

/* ---------------- Phím tắt ---------------- */
addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.target.tagName === 'INPUT') {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('q').focus(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'b') { e.preventDefault(); $('sideBtn').click(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'c' && targets().length) { e.preventDefault(); copyFiles(targets()); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'a' && list.length) { e.preventDefault(); pickAll(); return; }
  if (e.key === 'Escape' && picked.size) { clearPicks(); return; }
  if (e.ctrlKey || e.altKey) return;
  const cols = () => {
    if ($('grid').classList.contains('list')) return 1;
    return getComputedStyle($('grid')).gridTemplateColumns.split(' ').length;
  };
  const map = {
    ArrowLeft: () => step(-1), ArrowRight: () => step(1),
    ArrowUp: () => step(-cols()), ArrowDown: () => step(cols()),
    Home: () => list[0] && select(list[0]), End: () => list.length && select(list[list.length - 1]),
    '+': () => zoom(1.25), '=': () => zoom(1.25), '-': () => zoom(0.8), '0': fit, '1': () => $('actual').click(),
    r: () => $('rot').click(), i: () => $('infoBtn').click(), f: () => $('fs').click(),
    Delete: () => trashFiles(targets()),
  };
  const fn = map[e.key] || map[e.key.toLowerCase()];
  if (fn) { e.preventDefault(); fn(); }
});

/* ---------------- Kéo thả ---------------- */
let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('dropzone').classList.add('show'); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('dropzone').classList.remove('show'); } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('dropzone').classList.remove('show');
  addPaths([...e.dataTransfer.files].map((f) => window.pp.pathOf(f)).filter(Boolean));
});

init();
