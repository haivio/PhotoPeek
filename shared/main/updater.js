'use strict';

// Tự cập nhật bằng electron-updater, nguồn generic trên genio.vn
const { app, BrowserWindow, nativeTheme, net } = require('electron');

const CHO_DOI_NGUON = !app.isPackaged || process.env.GENIO_UPDATE_TEST === '1';
const BASE = ((CHO_DOI_NGUON && process.env.GENIO_UPDATE_URL) || 'https://genio.vn').replace(/\/+$/, '');
const CHU_KY = 60 * 60 * 1000;
const KHI_QUAY_LAI = 30 * 60 * 1000;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const MAU_CAP_NHAT = {
  pagesmith: ['#dc2626', '#b91c1c'], slidebloom: ['#d7380f', '#b52f0d'], triptrace: ['#2563eb', '#1d4ed8'],
  placestory: ['#0f766e', '#115e59'], wedcard: ['#db2777', '#be185d'], clipnest: ['#c2410c', '#9a3412'],
  photopeek: ['#b45309', '#92400e'], videopeek: ['#4f46e5', '#4338ca'], lancast: ['#d13438', '#b02a2e'],
};
// Xoá tên ứng dụng Windows lưu đệm ở hộp "Open with"
function xoaTenDem() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  try {
    const { execFile } = require('child_process');
    const khoa = 'HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\Shell\\MuiCache';
    for (const duoi of ['FriendlyAppName', 'ApplicationCompany']) {
      execFile('reg.exe', ['delete', khoa, '/v', `${process.execPath}.${duoi}`, '/f'], { windowsHide: true }, () => {});
    }
  } catch {}
}

const PS_LAM_MOI = String.raw`param([string]$Ma, [string]$TepChay = '', [string]$Ico = '')
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System; using System.IO; using System.Runtime.InteropServices;
public static class GenioAnhNho {
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IShellItem { }
  [ComImport, Guid("091162a4-bc96-411f-aae8-c5122cd03363"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface ISharedBitmap { [PreserveSig] int GetSharedBitmap(out IntPtr phbm); }
  [ComImport, Guid("F676C15D-596A-4ce2-8234-33996F445DB1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IThumbnailCache { [PreserveSig] int GetThumbnail(IShellItem item, uint cx, int flags, out ISharedBitmap bmp, IntPtr outFlags, IntPtr id); }
  [StructLayout(LayoutKind.Sequential)] public struct BITMAP { public int bmType, bmWidth, bmHeight, bmWidthBytes; public short bmPlanes, bmBitsPixel; public IntPtr bmBits; }
  [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int c, out BITMAP b);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern void SHChangeNotify(int wEventId, int uFlags, string dwItem1, IntPtr dwItem2);
  [DllImport("shell32.dll")] static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);
  // Báo cho Windows: mục này đã đổi (SHCNE_UPDATEITEM theo đường dẫn, xả ngay) để nó lấy lại biểu tượng của mục đó
  public static void BaoDoi(string duong) { SHChangeNotify(0x00002000, 0x0005 | 0x1000, duong, IntPtr.Zero); }
  // Báo cho Windows: biểu tượng đã đổi (SHCNE_ASSOCCHANGED), Explorer dựng lại danh sách biểu tượng đang giữ
  public static void BaoBieuTuong() { SHChangeNotify(0x08000000, 0x1000, IntPtr.Zero, IntPtr.Zero); }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItem ppv);
  static IShellItem Muc(string ten) { IShellItem it; SHCreateItemFromParsingName(ten, IntPtr.Zero, new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), out it); return it; }
  static IThumbnailCache Dem() { return (IThumbnailCache)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("50EF4544-AC9F-4A8E-B21B-8A26180DB13F"))); }
  // Buộc trích lại ảnh thu nhỏ ở các cỡ của bộ đệm; trả về số cỡ làm được
  public static int LamMoi(string ten) {
    IShellItem it = Muc(ten); IThumbnailCache c = Dem(); int n = 0;
    foreach (uint cx in new uint[] { 16, 32, 48, 96, 256, 768, 1280 }) { ISharedBitmap sb; if (c.GetThumbnail(it, cx, 4, out sb, IntPtr.Zero, IntPtr.Zero) == 0) n++; }
    return n;
  }
  // Điểm ảnh BGRA của ảnh thu nhỏ cỡ co x co (null nếu không lấy được đúng cỡ, đúng 32 bit)
  static byte[] DiemAnh(string ten, int co) {
    ISharedBitmap sb; if (Dem().GetThumbnail(Muc(ten), (uint)co, 0, out sb, IntPtr.Zero, IntPtr.Zero) != 0 || sb == null) return null;
    IntPtr h; if (sb.GetSharedBitmap(out h) != 0) return null;
    BITMAP b; if (GetObject(h, Marshal.SizeOf(typeof(BITMAP)), out b) == 0) return null;
    if (b.bmBits == IntPtr.Zero || b.bmBitsPixel != 32 || b.bmWidth != co || Math.Abs(b.bmHeight) != co) return null;
    byte[] px = new byte[co * co * 4]; Marshal.Copy(b.bmBits, px, 0, px.Length); return px;
  }
  static bool DauHopLe(byte[] d) { return d.Length > 150 && d[0] == 0x42 && d[1] == 0x4D && BitConverter.ToInt32(d, 10) == 150 && BitConverter.ToInt16(d, 28) == 32 && BitConverter.ToInt32(d, 18) == BitConverter.ToInt32(d, 22) && d.Length == 150 + BitConverter.ToInt32(d, 18) * BitConverter.ToInt32(d, 18) * 4; }
  // Ghi lại bản sao của ô tìm kiếm cho một ứng dụng trong một thư mục tỉ lệ; trả về 1 nếu đã ghi
  public static int GhiBanSao(string ten, string thuMuc, string tenTep) {
    string dich = Path.Combine(thuMuc, tenTep); byte[] dau = null;
    if (File.Exists(dich)) { byte[] d = File.ReadAllBytes(dich); if (DauHopLe(d)) dau = d; }
    if (dau == null) foreach (string t in Directory.GetFiles(thuMuc)) { if (new FileInfo(t).Length > 4000000) continue; byte[] d = File.ReadAllBytes(t); if (DauHopLe(d)) { dau = d; break; } }
    if (dau == null) return 0;
    int co = BitConverter.ToInt32(dau, 18); byte[] px = DiemAnh(ten, co); if (px == null) return 0;
    byte[] ra = new byte[150 + px.Length]; Array.Copy(dau, ra, 150); Array.Copy(px, 0, ra, 150, px.Length);
    File.WriteAllBytes(dich, ra); return 1;
  }
}
"@
$lamMoi = 0; $ghi = 0
foreach ($i in (New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items()) {
  if ($i.Path -notmatch ('(^|\.)' + [regex]::Escape($Ma) + '$')) { continue }
  $ten = 'shell:AppsFolder\' + $i.Path
  $lamMoi += [GenioAnhNho]::LamMoi($ten)
  $tep = $i.Path -replace '[^A-Za-z0-9]', '_'
  foreach ($g in (Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Packages') -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^Microsoft\.Windows\.(Search|Cortana)_' })) {
    $c = Join-Path $g.FullName 'LocalState\AppIconCache'
    if (-not (Test-Path $c)) { continue }
    foreach ($tl in (Get-ChildItem -Path $c -Directory)) { try { $ghi += [GenioAnhNho]::GhiBanSao($ten, $tl.FullName, $tep) } catch { } }
  }
}
# Shortcut ngoài Desktop, trong Start Menu, ghim trên thanh tác vụ: biểu tượng của chúng nằm trong BỘ ĐỆM BIỂU TƯỢNG của Windows
# (khác bộ đệm ảnh thu nhỏ ở trên), khoá theo đường dẫn file chạy nên cài đè hay gỡ cài lại vẫn ra biểu tượng cũ.
# Báo cho Windows từng shortcut trỏ tới file chạy này và chính file chạy đã đổi, rồi báo dựng lại danh sách biểu tượng.
$bao = 0
if ($TepChay -and (Test-Path -LiteralPath $TepChay)) {
  $noi = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'),
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'), (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\StartMenu')) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
  $ws = New-Object -ComObject WScript.Shell
  foreach ($d in $noi) {
    foreach ($l in (Get-ChildItem -LiteralPath $d -Filter *.lnk -Recurse -ErrorAction SilentlyContinue)) {
      try {
        $sc = $ws.CreateShortcut($l.FullName)
        if ($sc.TargetPath -ieq $TepChay) {
          # shortcut ghi được (ghim thanh tác vụ, shortcut riêng của người dùng): cho trỏ tới file biểu tượng riêng của bản này;
          # shortcut chung (Desktop / Start Menu của mọi người dùng) do bộ cài gán, ở đây không đủ quyền thì bỏ qua
          if ($Ico -and (Test-Path -LiteralPath $Ico) -and ($sc.IconLocation -notlike ($Ico + '*'))) { try { $sc.IconLocation = $Ico + ',0'; $sc.Save() } catch { } }
          [GenioAnhNho]::BaoDoi($l.FullName); $bao++
        }
      } catch { }
    }
  }
  [GenioAnhNho]::BaoDoi($TepChay)
  [GenioAnhNho]::BaoBieuTuong()
}
# Ô tìm kiếm / Start giữ ảnh của ứng dụng trong bộ nhớ: ghi lại bản sao trên đĩa rồi nó vẫn hiện ảnh cũ tới khi tiến trình chạy lại.
# Ô tìm kiếm / Start giữ ảnh cũ trong bộ nhớ tới khi tiến trình chạy lại; Windows tự chạy lại các tiến trình này khi mở Start.
if ($lamMoi -gt 0 -or $ghi -gt 0) {
  foreach ($t in "SearchApp", "SearchHost", "StartMenuExperienceHost") { Get-Process -Name $t -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue }
}
Write-Output ("{0} {1} {2}" -f $lamMoi, $ghi, $bao)
`;

// Làm mới biểu tượng ứng dụng sau khi cập nhật (một lần mỗi phiên bản)
function xoaBieuTuongDem(product, log = () => {}) {
  if (process.platform !== 'win32' || !app.isPackaged || !product) return;
  try {
    const fs = require('fs'), path = require('path'), os = require('os');
    const ma = String(product).replace(/[^a-z0-9]/gi, '');
    const dau = path.join(app.getPath('userData'), 'bieu-tuong-dem-6.txt');
    if (!ma || (fs.existsSync(dau) && fs.readFileSync(dau, 'utf8') === app.getVersion())) return;
    let ico = '';
    try { const t = fs.readdirSync(process.resourcesPath).find((f) => /^bieu-tuong-[0-9a-f]{8}\.ico$/.test(f)); if (t) ico = path.join(process.resourcesPath, t); } catch {}
    const tep = path.join(os.tmpdir(), 'genio-lam-moi-bieu-tuong-' + ma + '.ps1');
    fs.writeFileSync(tep, '\ufeff' + PS_LAM_MOI, 'utf8');
    require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tep, ma, process.execPath, ico], { windowsHide: true, timeout: 60000 }, (loi, ra) => {
      fs.rm(tep, { force: true }, () => {});
      if (loi) return log('Chưa làm mới được biểu tượng ở ô tìm kiếm: ' + String(loi.message || loi).slice(0, 200));
      try { if (parseInt(String(ra).trim(), 10) > 0) fs.writeFileSync(dau, app.getVersion()); } catch {}
    });
  } catch {}
}

function startUpdater({ product, name, getWindow, mau, log = () => {} }) {
  xoaTenDem();
  xoaBieuTuongDem(product, log);
  const [M1, M2] = (Array.isArray(mau) && mau.length === 2 ? mau : MAU_CAP_NHAT[product]) || ['#7c3aed', '#9333ea'];
  let popup = null;
  let dangTai = false;
  let updater = null;

  /* ---------------- Cửa sổ báo ---------------- */

  const ICON = {
    tai: '<path d="M12 3v12m0 0-4-4m4 4 4-4M5 21h14"/>',
  };

  function trang({ tieuDe, phu, noiDung = '', nut = [], tienDo = null, loi = '', icon = 'tai' }) {
    const toi = nativeTheme.shouldUseDarkColors;
    const css = `
      :root { color-scheme: ${toi ? 'dark' : 'light'}; --nen: ${toi ? '#1f1e23' : '#ffffff'}; --chu: ${toi ? '#f5f4f7' : '#17151c'};
        --phu: ${toi ? '#b6b3bd' : '#5b5865'}; --vien: ${toi ? '#33313a' : '#e6e2d9'}; --o: ${toi ? '#28272d' : '#f6f4ef'}; --tim: ${M1}; }
      * { box-sizing: border-box; } html, body { margin: 0; height: 100%; }
      body { font: 14px/1.55 "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif; background: var(--nen); color: var(--chu);
        display: flex; flex-direction: column; padding: 22px 24px; border: 1px solid var(--vien); border-radius: 14px; -webkit-user-select: none; user-select: none; }
      .dau { display: flex; gap: 14px; align-items: center; -webkit-app-region: drag; }
      .ico { width: 44px; height: 44px; border-radius: 12px; background: linear-gradient(135deg, ${M1}, ${M2}); display: grid; place-items: center; flex-shrink: 0; }
      .ico svg { width: 24px; height: 24px; stroke: #fff; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
      h1 { margin: 0; font-size: 17px; } .phu { color: var(--phu); font-size: 13px; }
      .nd { margin-top: 16px; flex: 1; overflow: auto; padding: 12px 14px; border-radius: 10px; background: var(--o); color: var(--phu); white-space: pre-line; font-size: 13px; }
      .nd:empty { display: none; } .loi { color: #dc2626; margin-top: 12px; font-size: 13px; }
      .thanh { margin-top: 16px; height: 8px; border-radius: 99px; background: var(--o); overflow: hidden; } .thanh i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, ${M1}, ${M2}); transition: width .2s; }
      .pt { margin-top: 6px; font-size: 12px; color: var(--phu); text-align: right; }
      .nut { display: flex; justify-content: flex-end; gap: 8px; margin-top: auto; padding-top: 18px; }
      a { display: inline-flex; align-items: center; height: 36px; padding: 0 16px; border-radius: 9px; text-decoration: none; font-weight: 600; font-size: 13px; color: var(--chu); border: 1px solid var(--vien); }
      a.chinh { background: linear-gradient(135deg, ${M1}, ${M2}); color: #fff; border-color: transparent; }
      a:hover { filter: brightness(1.08); }`;
    return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>${css}</style></head><body>
      <div class="dau"><div class="ico"><svg viewBox="0 0 24 24">${ICON[icon] || ICON.tai}</svg></div><div><h1>${esc(tieuDe)}</h1><div class="phu">${esc(phu)}</div></div></div>
      <div class="nd">${esc(noiDung)}</div>
      ${tienDo !== null ? `<div class="thanh"><i id="tt" style="width:${tienDo}%"></i></div><div class="pt" id="pt">${tienDo}%</div>` : ''}
      ${loi ? `<div class="loi">${esc(loi)}</div>` : ''}
      <div class="nut">${nut.map(([nhan, hanh, chinh]) => `<a href="genio://${hanh}"${chinh ? ' class="chinh"' : ''}>${esc(nhan)}</a>`).join('')}</div>
    </body></html>`;
  }

  function moPopup(noi) {
    const cha = getWindow && getWindow();
    if (!popup || popup.isDestroyed()) {
      popup = new BrowserWindow({
        width: 460, height: 400, parent: cha || undefined, modal: false, show: false, frame: false, resizable: false,
        minimizable: false, maximizable: false, skipTaskbar: true, backgroundColor: nativeTheme.shouldUseDarkColors ? '#1f1e23' : '#ffffff',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
      });
      popup.setMenu(null);
      popup.webContents.on('will-navigate', (e, url) => { e.preventDefault(); bam(url.replace('genio://', '').replace(/\/$/, '')); });
      popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      const hien = () => { if (popup && !popup.isDestroyed() && !popup.isVisible()) popup.show(); };
      popup.once('ready-to-show', hien);
      setTimeout(hien, 2000);
      popup.on('closed', () => { popup = null; });
      if (cha && !cha.isDestroyed()) {
        const len = () => { if (popup && !popup.isDestroyed() && popup.isVisible()) popup.moveTop(); };
        cha.on('focus', len);
        popup.once('closed', () => { if (!cha.isDestroyed()) cha.removeListener('focus', len); });
      }
    }
    popup.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(trang(noi)));
  }
  const dongPopup = (caKhiTai) => { if (popup && !popup.isDestroyed() && (caKhiTai || !dangTai)) popup.close(); };

  let banMoi = null;
  let hoanDen = 0;
  let daTaiXong = false;
  let ptCu = -1;
  function bam(hanh) {
    if (hanh === 'de-sau') { hoanDen = Date.now() + 6 * 60 * 60 * 1000; return dongPopup(); }
    if (hanh === 'dong') return dongPopup();
    if (hanh === 'an') return dongPopup(true);
    if (hanh === 'cap-nhat' && updater && !dangTai) {
      dangTai = true;
      ptCu = -1;
      moPopup({ tieuDe: `Đang tải ${name} ${banMoi}`, phu: 'Bạn vẫn dùng ứng dụng bình thường trong lúc tải.', tienDo: 0, nut: [['Ẩn', 'an']] });
      updater.downloadUpdate().catch((err) => loiTai(err));
    }
    if (hanh === 'cai-dat' && updater) {
      setImmediate(() => updater.quitAndInstall(true, true));
    }
  }
  function loiTai(err) {
    dangTai = false;
    const cha = getWindow && getWindow();
    if (cha && !cha.isDestroyed()) cha.setProgressBar(-1);
    log('Cập nhật lỗi: ' + (err && err.stack ? err.stack : err));
    moPopup({ tieuDe: 'Chưa cập nhật được', phu: `${name} ${banMoi || ''}`, loi: 'Không tải được bản mới. Kiểm tra mạng rồi thử lại sau.', nut: [['Đóng', 'dong', true]] });
  }

  /* ---------------- Kiểm tra bản mới ---------------- */

  const choPhep = app.isPackaged || process.env.GENIO_UPDATE_TEST === '1';
  if (choPhep) {
    try {
      ({ autoUpdater: updater } = require('electron-updater'));
    } catch (err) {
      log('Thiếu electron-updater, bỏ qua tự cập nhật: ' + err.message);
    }
  }
  if (updater) {
    updater.setFeedURL({ provider: 'generic', url: `${BASE}/cap-nhat/${product}` });
    try {
      const fs = require('fs');
      const path = require('path');
      const cauHinh = path.join(app.getPath('userData'), 'app-update.yml');
      fs.writeFileSync(cauHinh, `provider: generic\nurl: ${BASE}/cap-nhat/${product}\nupdaterCacheDirName: ${product}-updater\n`);
      updater.updateConfigPath = cauHinh;
    } catch (err) {
      log('Không ghi được app-update.yml: ' + err.message);
    }
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.disableDifferentialDownload = true;
    updater.forceDevUpdateConfig = !app.isPackaged;
    updater.logger = { info: () => {}, warn: (m) => log('Cập nhật: ' + m), error: (m) => log('Cập nhật lỗi: ' + m), debug: () => {} };

    updater.on('update-available', (info) => {
      if (dangTai) return;
      banMoi = info.version;
      const ghiChu = Array.isArray(info.releaseNotes) ? info.releaseNotes.map((n) => n.note).join('\n') : (info.releaseNotes || '');
      log(`Có bản mới ${info.version} (đang dùng ${app.getVersion()})`);
      moPopup({
        tieuDe: `Có bản mới ${name} ${info.version}`,
        phu: `Bạn đang dùng bản ${app.getVersion()}. Cập nhật mất khoảng một phút, dữ liệu của bạn giữ nguyên.`,
        noiDung: String(ghiChu).replace(/<[^>]+>/g, '').trim() || 'Cải thiện và sửa lỗi.',
        nut: [['Để sau', 'de-sau'], ['Cập nhật ngay', 'cap-nhat', true]],
      });
    });
    updater.on('download-progress', (p) => {
      const pt = Math.max(0, Math.min(100, Math.round(p.percent || 0)));
      const cha = getWindow && getWindow();
      if (cha && !cha.isDestroyed()) cha.setProgressBar(pt / 100);
      if (popup && !popup.isDestroyed() && pt !== ptCu && (pt - ptCu >= 2 || pt === 100)) {
        ptCu = pt;
        moPopup({ tieuDe: `Đang tải ${name} ${banMoi}`, phu: `${(p.transferred / 1048576).toFixed(1)} / ${(p.total / 1048576).toFixed(1)} MB`, tienDo: pt, nut: [['Ẩn', 'an']] });
      }
    });
    updater.on('update-downloaded', () => {
      dangTai = false;
      daTaiXong = true;
      const cha = getWindow && getWindow();
      if (cha && !cha.isDestroyed()) cha.setProgressBar(-1);
      moPopup({
        tieuDe: `Đã tải xong ${name} ${banMoi}`,
        phu: 'Ứng dụng sẽ đóng, cài bản mới rồi tự mở lại. Hãy lưu công việc đang làm trước khi cài.',
        nut: [['Để sau', 'de-sau'], ['Cài và mở lại', 'cai-dat', true]],
      });
      updater.autoInstallOnAppQuit = true;
    });
    updater.on('error', (err) => { if (dangTai) loiTai(err); else log('Kiểm tra cập nhật: ' + (err && err.message ? err.message : err)); });
  }

  let lanKiemTra = 0;
  async function kiemTraBanMoi() {
    if (!updater || dangTai || !net.isOnline()) return;
    if (daTaiXong || Date.now() < hoanDen || (banMoi && popup && !popup.isDestroyed())) return;
    lanKiemTra = Date.now();
    try { await updater.checkForUpdates(); } catch (err) { log('Không kiểm tra được bản mới: ' + (err && err.message ? err.message : err)); }
  }

  const chay = () => kiemTraBanMoi();
  let daChay = false;
  const chayDau = () => { if (daChay) return; daChay = true; chay(); };
  const t0 = Date.now();
  const doiCuaSo = setInterval(() => {
    const w = getWindow && getWindow();
    const san = w && !w.isDestroyed() && w.isVisible() && !w.webContents.isLoading();
    if (san || Date.now() - t0 > 10000) { clearInterval(doiCuaSo); setTimeout(chayDau, san ? 700 : 0); }
  }, 250);
  setInterval(chay, CHU_KY);
  app.on('browser-window-focus', () => { if (lanKiemTra && Date.now() - lanKiemTra > KHI_QUAY_LAI) kiemTraBanMoi(); });

  return { checkNow: chay };
}

module.exports = { startUpdater };
