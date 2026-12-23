// NUTS & BOLTZ desktop - crash-safe save files in userData/saves/<key>.json.
// Every function returns a value and never throws (it is called over IPC).
'use strict';

const fs = require('fs');
const path = require('path');

const KEY_RE = /^[a-z0-9._-]{1,40}$/i;
const WIN_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i; // not valid file names on Windows
const MAX_BYTES = 5 * 1024 * 1024;
const FORMAT = 'loopborn-save';

let dir = null;
let log = { warn() {}, error() {} };

function init(userDataDir, logger) {
  if (logger) log = logger;
  dir = path.join(userDataDir, 'saves');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    log.error('saves: cannot create', dir, e);
  }
  return dir;
}

function validKey(key) {
  return typeof key === 'string' && KEY_RE.test(key) && !WIN_RESERVED.test(key) && key !== '.' && key !== '..';
}

function paths(key) {
  const main = path.join(dir, key + '.json');
  return { main, bak: main + '.bak', tmp: main + '.tmp' };
}

// Windows: antivirus or the indexer can hold a file for a moment; retry briefly.
function retry(fn) {
  let last;
  for (let i = 0; i < 6; i++) {
    try {
      return fn();
    } catch (e) {
      last = e;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (i + 1));
    }
  }
  throw last;
}

// Returns the stored text, or null if the file is missing or damaged.
function readFile(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') log.warn('saves: read failed', file, e.code || e.message);
    return null;
  }
  try {
    const o = JSON.parse(raw);
    if (o && o.format === FORMAT && typeof o.text === 'string') return o.text;
    log.warn('saves: unexpected content in', file);
  } catch (e) {
    log.warn('saves: damaged (not valid JSON)', file);
  }
  return null;
}

function isGood(file) {
  return readFile(file) !== null;
}

function load(key) {
  try {
    if (!dir || !validKey(key)) return null;
    const p = paths(key);
    const text = readFile(p.main);
    if (text !== null) return text;
    const backup = readFile(p.bak);
    if (backup !== null) log.warn('saves: using backup for', key);
    return backup;
  } catch (e) {
    log.error('saves: load', key, e);
    return null;
  }
}

function save(key, text) {
  let fd = null;
  let p = null;
  try {
    if (!dir || !validKey(key) || typeof text !== 'string') {
      log.warn('saves: rejected save for key', String(key).slice(0, 60));
      return false;
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) {
      log.warn('saves: rejected save over 5 MB for', key);
      return false;
    }
    p = paths(key);
    const body = JSON.stringify({ format: FORMAT, version: 1, key, savedAt: new Date().toISOString(), text });
    // 1) write the new data to a temp file and flush it to disk
    fd = fs.openSync(p.tmp, 'w');
    fs.writeSync(fd, body);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    // 2) keep the previous good file as .bak (a damaged main never replaces a good backup)
    if (fs.existsSync(p.main) && isGood(p.main)) retry(() => fs.renameSync(p.main, p.bak));
    // 3) move the new file into place
    retry(() => fs.renameSync(p.tmp, p.main));
    if (process.platform !== 'win32') {
      try {
        const dfd = fs.openSync(dir, 'r');
        fs.fsyncSync(dfd);
        fs.closeSync(dfd);
      } catch (e) {
        /* directory fsync is best effort */
      }
    }
    return true;
  } catch (e) {
    log.error('saves: save', key, e);
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (e2) {
        /* ignore */
      }
    }
    if (p) {
      try {
        fs.rmSync(p.tmp, { force: true });
      } catch (e2) {
        /* ignore */
      }
    }
    return false;
  }
}

function remove(key) {
  try {
    if (!dir || !validKey(key)) return false;
    const p = paths(key);
    for (const f of [p.main, p.bak, p.tmp]) retry(() => fs.rmSync(f, { force: true }));
    return true;
  } catch (e) {
    log.error('saves: remove', key, e);
    return false;
  }
}

module.exports = { init, load, save, remove, validKey, get dir() { return dir; } };
