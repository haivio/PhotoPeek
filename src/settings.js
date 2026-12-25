'use strict';

// Cài đặt và danh sách thư mục đã mở (settings.json)
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  folders: [],
  current: 'all',
  thumbSize: 132,
  view: 'grid',
  leftWidth: 400,
  showInfo: true,
  showSources: true,
  theme: 'system',
  convert: { format: 'jpg', quality: 'balanced', maxSide: 0, keepExif: true, dest: 'same' },
};

function createSettings(file) {
  let data = { ...DEFAULTS };
  try {
    data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {}

  let timer = null;
  function saveNow() {
    clearTimeout(timer);
    timer = null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
      fs.renameSync(file + '.tmp', file);
    } catch (err) {
      console.error('Không lưu được cài đặt:', err);
    }
  }

  return {
    get: () => data,
    set(patch) {
      Object.assign(data, patch);
      clearTimeout(timer);
      timer = setTimeout(saveNow, 300);
    },
    flush: () => { if (timer) saveNow(); },
  };
}

module.exports = { createSettings };
