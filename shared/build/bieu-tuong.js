'use strict';

// Ghi biểu tượng riêng cho shortcut của ứng dụng
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Nạp thư viện sharp từ ứng dụng hoặc thư mục bên cạnh
function napSharp(goc) {
  for (const d of [goc, ...['PhotoPeek', 'PageSmith', 'TripTrace', 'WedCard'].map((a) => path.join(goc, '..', a))]) {
    try { return require(path.join(d, 'node_modules', 'sharp')); } catch {}
  }
  throw new Error('Không tìm thấy thư viện sharp để tạo file biểu tượng');
}

// Tạo file .ico nhiều cỡ (16 → 256) từ ảnh PNG
async function taoIco(png) {
  const sharp = napSharp(process.cwd());
  const co = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
  const anh = [];
  for (const c of co) anh.push(await sharp(png).resize(c, c, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png({ compressionLevel: 9 }).toBuffer());
  const dau = Buffer.alloc(6 + 16 * co.length);
  dau.writeUInt16LE(0, 0); dau.writeUInt16LE(1, 2); dau.writeUInt16LE(co.length, 4);
  let viTri = dau.length;
  co.forEach((c, i) => {
    const o = 6 + i * 16;
    dau.writeUInt8(c >= 256 ? 0 : c, o); dau.writeUInt8(c >= 256 ? 0 : c, o + 1);
    dau.writeUInt8(0, o + 2); dau.writeUInt8(0, o + 3);
    dau.writeUInt16LE(1, o + 4); dau.writeUInt16LE(32, o + 6);
    dau.writeUInt32LE(anh[i].length, o + 8); dau.writeUInt32LE(viTri, o + 12);
    viTri += anh[i].length;
  });
  return Buffer.concat([dau, ...anh]);
}

// Ghi resources\bieu-tuong-<mã>.ico, trả về tên file
async function ghiBieuTuong(ctx) {
  const goc = ctx.packager.projectDir;
  const nguon = path.join(goc, 'build', 'icon.png');
  if (!fs.existsSync(nguon)) throw new Error('Thiếu build/icon.png');
  const png = fs.readFileSync(nguon);
  const ma = crypto.createHash('sha256').update(png).digest('hex').slice(0, 8);
  const thuMuc = path.join(ctx.appOutDir, 'resources');
  for (const f of fs.readdirSync(thuMuc)) if (/^bieu-tuong-[0-9a-f]{8}\.ico$/.test(f)) fs.rmSync(path.join(thuMuc, f), { force: true });
  const ten = `bieu-tuong-${ma}.ico`;
  const cu = process.cwd();
  process.chdir(goc);
  const icoSan = path.join(goc, 'build', 'icon.ico');
  try { fs.writeFileSync(path.join(thuMuc, ten), fs.existsSync(icoSan) ? fs.readFileSync(icoSan) : await taoIco(png)); } finally { process.chdir(cu); }
  console.log('  • biểu tượng cho shortcut:', ten);
  return ten;
}

module.exports = { ghiBieuTuong, taoIco };
