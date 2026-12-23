// NUTS & BOLTZ desktop - preload bridge (contextIsolation + sandbox stay on).
// Exposes window.loopbornDesktop. Nothing here ever throws into the page.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function sync(channel, ...args) {
  try {
    return ipcRenderer.sendSync(channel, ...args);
  } catch (e) {
    return undefined;
  }
}

function send(channel) {
  try {
    ipcRenderer.send(channel);
  } catch (e) {
    /* ignore */
  }
}

const version = String(sync('loopborn:version') || '0.0.0');

contextBridge.exposeInMainWorld('loopbornDesktop', {
  version,
  quit: () => send('loopborn:quit'),
  toggleFullscreen: () => send('loopborn:toggle-fullscreen'),
  // Synchronous save API: load -> string|null, save -> bool, remove -> bool.
  // save answers once the text is accepted; the main process writes it to disk a moment later (see saves.js).
  load: (key) => {
    const v = sync('loopborn:load', String(key));
    return typeof v === 'string' ? v : null;
  },
  save: (key, text) => sync('loopborn:save', String(key), typeof text === 'string' ? text : String(text)) === true,
  remove: (key) => sync('loopborn:remove', String(key)) === true,
});
