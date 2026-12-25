'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('pp', {
  state: () => ipcRenderer.invoke('state'),
  pickFolders: (opts) => ipcRenderer.invoke('folders:pick', opts),
  addFolders: (paths) => ipcRenderer.invoke('folders:add', paths),
  removeFolder: (id) => ipcRenderer.invoke('folders:remove', id),
  restoreFolder: (f) => ipcRenderer.invoke('folders:restore', f),
  refreshDrive: () => ipcRenderer.invoke('folders:refreshDrive'),
  scan: (id) => ipcRenderer.invoke('folder:scan', id),
  setPrefs: (patch) => ipcRenderer.invoke('prefs:set', patch),
  meta: (file) => ipcRenderer.invoke('image:meta', file),
  showInFolder: (file) => ipcRenderer.invoke('image:show', file),
  copyImage: (file) => ipcRenderer.invoke('image:copy', file),
  trash: (files) => ipcRenderer.invoke('images:trash', files),
  copyFiles: (files) => ipcRenderer.invoke('images:copyFiles', files),
  copyTo: (files) => ipcRenderer.invoke('images:copyTo', files),
  convert: (files, opts) => ipcRenderer.invoke('images:convert', files, opts),
  cancelConvert: () => ipcRenderer.invoke('images:convertCancel'),
  cacheSize: () => ipcRenderer.invoke('cache:size'),
  clearCache: () => ipcRenderer.invoke('cache:clear'),
  downloadDrive: () => ipcRenderer.invoke('drive:download'),
  pathOf: (file) => webUtils.getPathForFile(file),
  on: (channel, cb) => {
    if (!['folder:changed', 'menu:add', 'convert:progress'].includes(channel)) return;
    ipcRenderer.on(channel, (_, ...args) => cb(...args));
  },
});
