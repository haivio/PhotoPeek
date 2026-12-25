'use strict';

// Giải mã HEIC trong luồng riêng
const { parentPort } = require('worker_threads');
const fs = require('fs');
const decode = require('heic-decode');

parentPort.on('message', async ({ id, file }) => {
  try {
    const buffer = await fs.promises.readFile(file);
    const { width, height, data } = await decode({ buffer });
    const out = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    parentPort.postMessage({ id, width, height, data: out }, [out.buffer]);
  } catch (err) {
    parentPort.postMessage({ id, error: String(err && err.message ? err.message : err) });
  }
});
