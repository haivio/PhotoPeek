'use strict';

// Bật Electron fuses và ghi biểu tượng shortcut sau khi đóng gói
const path = require('path');
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');
const { ghiBieuTuong } = require('../shared/build/bieu-tuong.js');

exports.default = async function afterPack(ctx) {
  const exe = path.join(ctx.appOutDir, `${(ctx.packager.config.win && ctx.packager.config.win.executableName) || ctx.packager.appInfo.productFilename}.exe`);
  await flipFuses(exe, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: false,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });
  console.log('  • đã khoá app (Electron fuses):', path.basename(exe));
  await ghiBieuTuong(ctx);
};
