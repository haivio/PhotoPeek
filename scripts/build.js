'use strict';

// Build tiến trình chính bằng esbuild (--release: nén và biên dịch sang bytecode V8)
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SHARED = path.join(ROOT, 'shared');
const release = process.argv.includes('--release');
const t0 = Date.now();

async function main() {
  fs.rmSync(DIST, { recursive: true, force: true });
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'main.js')], outfile: path.join(DIST, 'main.js'),
    bundle: true, platform: 'node', format: 'cjs', target: 'node20', packages: 'external',
    loader: { '.key': 'text' }, minify: release, legalComments: 'none', charset: 'utf8', logLevel: 'warning',
  });
  if (release) compileMain();
  console.log(`Build xong trong ${((Date.now() - t0) / 1000).toFixed(1)} giây${release ? ' (bản phát hành)' : ''}`);
}

// Biên dịch dist/main.js sang bytecode V8
function compileMain() {
  const { spawnSync } = require('child_process');
  const electron = require('electron');
  const src = path.join(DIST, 'main.js'), jsc = path.join(DIST, 'app.jsc');
  const r = spawnSync(electron, [path.join(__dirname, 'compile-jsc.js'), src, jsc], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8',
  });
  if (r.status !== 0 || !fs.existsSync(jsc)) throw new Error('Không biên dịch được bytecode: ' + (r.stderr || r.stdout));
  fs.writeFileSync(src, "'use strict';\nrequire('bytenode');\nrequire('./app.jsc');\n");
  console.log(`Tiến trình chính → bytecode (${(fs.statSync(jsc).size / 1024).toFixed(0)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
