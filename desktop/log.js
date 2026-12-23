// NUTS & BOLTZ desktop - tiny crash/error log in userData/logs/loopborn.log.
// Synchronous on purpose: lines must reach disk even if the process dies next.
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_BYTES = 1024 * 1024; // rotate at 1 MB, keeping one old file
let file = null;
let oldFile = null;
let rendererLines = 0;
const RENDERER_LINE_CAP = 300; // a broken game loop must not fill the disk
const seen = new Map(); // message -> count, to fold repeats

function init(userDataDir) {
  try {
    const dir = path.join(userDataDir, 'logs');
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'loopborn.log');
    oldFile = path.join(dir, 'loopborn.old.log');
  } catch (e) {
    file = null;
  }
  return file;
}

function stringify(v) {
  if (v instanceof Error) return v.stack || String(v);
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch (e) {
    return String(v);
  }
}

function write(level, ...parts) {
  const line = `${new Date().toISOString()} [${level}] ${parts.map(stringify).join(' ')}\n`;
  if (level === 'error') process.stderr.write(line);
  if (!file) return;
  try {
    let size = 0;
    try {
      size = fs.statSync(file).size;
    } catch (e) {
      /* no file yet */
    }
    if (size + line.length > MAX_BYTES) {
      try {
        fs.rmSync(oldFile, { force: true });
        fs.renameSync(file, oldFile);
      } catch (e) {
        /* rotation is best effort */
      }
    }
    fs.appendFileSync(file, line);
  } catch (e) {
    /* logging must never crash the game */
  }
}

// Renderer console errors: fold repeats and cap the total per session.
function renderer(message, where) {
  const n = (seen.get(message) || 0) + 1;
  seen.set(message, n);
  if (n > 1 && n !== 10 && n !== 100 && n !== 1000) return;
  if (rendererLines >= RENDERER_LINE_CAP) return;
  rendererLines++;
  const repeat = n > 1 ? ` (seen ${n} times)` : '';
  write('renderer', message + repeat, where || '');
  if (rendererLines === RENDERER_LINE_CAP) write('renderer', 'renderer log cap reached; further renderer errors this session are not logged');
}

module.exports = {
  init,
  info: (...a) => write('info', ...a),
  warn: (...a) => write('warn', ...a),
  error: (...a) => write('error', ...a),
  renderer,
  get path() {
    return file;
  },
};
