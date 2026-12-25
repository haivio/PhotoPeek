'use strict';

// Cửa sổ chính co giãn được, nhớ cỡ và vị trí giữa các lần mở
const { app, screen } = require('electron');
const fs = require('fs');
const path = require('path');

const TOI_THIEU = { minWidth: 640, minHeight: 520 };
const file = () => path.join(app.getPath('userData'), 'cua-so.json');

function docTrangThai() {
  try {
    const s = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if ([s.x, s.y, s.width, s.height].every(Number.isFinite)) return s;
  } catch {}
  return null;
}

/** Kiểm tra thanh tiêu đề của cửa sổ còn nằm trong một màn hình. */
function conThayDuoc(b) {
  return screen.getAllDisplays().some(({ workArea: a }) => {
    const rong = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
    const cao = Math.min(b.y + Math.min(b.height, 40), a.y + a.height) - Math.max(b.y, a.y);
    return rong >= 120 && cao >= 20;
  });
}

/** Thu cỡ đã lưu về vừa màn hình chứa cửa sổ. */
function vuaManHinh(s, toiThieu) {
  const a = screen.getDisplayMatching({ x: s.x, y: s.y, width: s.width, height: s.height }).workArea;
  const rong = Math.max(s.width, toiThieu.minWidth), cao = Math.max(s.height, toiThieu.minHeight);
  if (rong <= a.width + 16 && cao <= a.height + 16) return { x: s.x, y: s.y, width: rong, height: cao };
  const width = Math.min(rong, a.width), height = Math.min(cao, a.height);
  return {
    x: Math.max(a.x, Math.min(s.x, a.x + a.width - width)), y: Math.max(a.y, Math.min(s.y, a.y + a.height - height)),
    width, height,
  };
}

/** Tuỳ chọn cỡ / vị trí cho new BrowserWindow. */
function viTriCuaSo(toiThieu = TOI_THIEU) {
  const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const s = docTrangThai();
  const rong = Math.min(a.width, Math.max(toiThieu.minWidth, Math.round(a.width * 0.86)));
  const cao = Math.min(a.height, Math.max(toiThieu.minHeight, Math.round(a.height * 0.88)));
  const macDinh = { x: a.x + Math.round((a.width - rong) / 2), y: a.y + Math.round((a.height - cao) / 2), width: rong, height: cao };
  const b = s && conThayDuoc(s) ? vuaManHinh(s, toiThieu) : macDinh;
  return { ...b, ...toiThieu, resizable: true, movable: true, maximizable: true, fullscreenable: true };
}

/** Phóng to nếu lần trước đang phóng to (hoặc lần đầu mở), và lưu cỡ / vị trí khi đổi. */
function nhoCuaSo(win) {
  const s = docTrangThai();
  if (!s || s.maximized) win.maximize();
  let hen = null;
  const ghi = () => {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    const b = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
    try {
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      fs.writeFileSync(file(), JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() }));
    } catch {}
  };
  const luu = () => { clearTimeout(hen); hen = setTimeout(ghi, 400); };
  for (const su of ['resize', 'move', 'maximize', 'unmaximize']) win.on(su, luu);
  win.on('close', () => { clearTimeout(hen); ghi(); });
}

module.exports = { viTriCuaSo, nhoCuaSo, TOI_THIEU };
