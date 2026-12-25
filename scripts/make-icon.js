'use strict';

// Tạo build/icon.png (512×512) từ logo SVG
const path = require('path');
const sharp = require('sharp');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ffcf7a"/><stop offset="1" stop-color="#ff8a3d"/></linearGradient></defs>
  <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#g)"/>
  <g fill="none" stroke="#1a1206" stroke-width="34" stroke-linecap="round" stroke-linejoin="round">
    <path d="M86 256s68-130 170-130 170 130 170 130-68 130-170 130S86 256 86 256z"/>
    <circle cx="256" cy="256" r="54"/>
  </g>
</svg>`;

sharp(Buffer.from(svg))
  .resize(512, 512)
  .png()
  .toFile(path.join(__dirname, '..', 'build', 'icon.png'))
  .then(() => console.log('Đã tạo build/icon.png'));
