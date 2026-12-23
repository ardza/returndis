// Nuts & Boltz - Electron main process.
// Wraps the plain HTML/JS game (index.html + src/*.js) in a desktop window.
'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, powerSaveBlocker } = require('electron');
const log = require('./log');
const saves = require('./saves');

const ROOT = path.join(__dirname, '..');
const INDEX = path.join(ROOT, 'index.html');
const ICON = path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png');

// --safe-mode (or LOOPBORN_SAFE_MODE=1) starts without hardware acceleration.
// --gpu-fallback is added by the app itself when it relaunches after GPU crashes.
const SAFE_MODE = process.argv.includes('--safe-mode') || process.env.LOOPBORN_SAFE_MODE === '1';
const GPU_FALLBACK = process.argv.includes('--gpu-fallback');
if (SAFE_MODE || GPU_FALLBACK) app.disableHardwareAcceleration();

// Keep the game loop, timers and Web Audio running at full speed even when the
// window is in the background or covered (co-op players may alt-tab).
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// Let the AudioContext start without waiting for a click (a gamepad press does
// not count as a user gesture for Chromium's autoplay policy).
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// The game used to be called LOOPBORN and kept its saves under that name. Copy them over once; the old folder is left alone.
function bringOldSaves() {
  try {
    const now = path.join(app.getPath('userData'), 'saves');
    const old = path.join(app.getPath('appData'), 'LOOPBORN', 'saves');
    if (!fs.existsSync(now) && fs.existsSync(old)) fs.cpSync(old, now, { recursive: true });
  } catch { /* start with fresh saves rather than not at all */ }
}

// Only one copy of the game at a time; a second launch focuses the first.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  bringOldSaves();
  log.init(app.getPath('userData'));
  saves.init(app.getPath('userData'), log);
  log.info(
    `Nuts & Boltz ${app.getVersion()} starting; electron ${process.versions.electron}, ${process.platform} ${process.arch}`,
    `packaged=${app.isPackaged}`,
    SAFE_MODE ? 'SAFE MODE (no hardware acceleration)' : '',
    GPU_FALLBACK ? 'GPU FALLBACK (relaunched after GPU crashes)' : ''
  );

  process.on('uncaughtException', (e) => log.error('main uncaughtException', e));
  process.on('unhandledRejection', (e) => log.error('main unhandledRejection', e));

  let win = null;
  let sleepBlock = null;
  let quitting = false;
  let crashDialogOpen = false;
  const rendererCrashes = []; // timestamps (ms)
  const gpuCrashes = [];
  let relaunching = false;

  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  function toggleFullscreen() {
    if (win && !win.isDestroyed()) win.setFullScreen(!win.isFullScreen());
  }

  // ---------------------------------------------------------------- start-up times
  // Logged as "startup <step> <ms> ms", counted from the start of this process.
  // The Windows smoke test on GitHub reads these lines.
  const marks = {};
  function mark(step) {
    if (marks[step] != null) return;
    marks[step] = Math.round(performance.now());
    log.info(`startup ${step} ${marks[step]} ms`);
  }
  // Watch the page until the title screen runs: the intro first (if it plays), then the menu.
  // Reads only; stops by itself after 90 s.
  let watchId = 0;
  function watchUntilMenu(menuStep) {
    const t0 = Date.now();
    const id = ++watchId; // a newer watch (after a crash reload) replaces this one
    const tick = () => {
      if (id !== watchId || !win || win.isDestroyed() || quitting || Date.now() - t0 > 90000) return;
      win.webContents
        .executeJavaScript(
          "(function(){try{return {intro:!!document.querySelector('.ardza-intro'),menu:!!(window.G&&G.S&&G.S.t>0)}}catch(e){return {}}})()",
          false
        )
        .then((r) => {
          if (id !== watchId) return;
          if (r && r.intro && menuStep === 'main-menu') mark('intro-playing');
          if (r && r.menu) mark(menuStep);
          else setTimeout(tick, 100);
        })
        .catch(() => setTimeout(tick, 250));
    };
    tick();
  }

  function recent(list, windowMs) {
    const now = Date.now();
    while (list.length && now - list[0] > windowMs) list.shift();
    return list.length;
  }

  // ---------------------------------------------------------------- IPC bridge
  // Only answer our own page (file:// in the main frame of our window).
  function trusted(e) {
    try {
      return !!win && e.sender === win.webContents && e.senderFrame && e.senderFrame.url.startsWith('file://');
    } catch (err) {
      return false;
    }
  }
  function syncHandler(channel, fn, fallback) {
    ipcMain.on(channel, (e, ...args) => {
      let result = fallback;
      try {
        if (trusted(e)) result = fn(...args);
      } catch (err) {
        log.error(`ipc ${channel}`, err);
      }
      e.returnValue = result;
    });
  }
  syncHandler('loopborn:version', () => app.getVersion(), '0.0.0');
  syncHandler('loopborn:load', (key) => saves.load(key), null);
  syncHandler('loopborn:save', (key, text) => saves.save(key, text), false);
  syncHandler('loopborn:remove', (key) => saves.remove(key), false);
  ipcMain.on('loopborn:quit', (e) => {
    if (trusted(e)) app.quit();
  });
  ipcMain.on('loopborn:toggle-fullscreen', (e) => {
    if (trusted(e)) toggleFullscreen();
  });

  // ---------------------------------------------------------------- crash handling
  function showCrashDialog() {
    if (crashDialogOpen || !win || win.isDestroyed()) return;
    crashDialogOpen = true;
    const logPath = log.path || path.join(app.getPath('userData'), 'logs', 'loopborn.log');
    log.error('renderer crashed repeatedly; showing crash dialog instead of reloading');
    dialog
      .showMessageBox(win, {
        type: 'error',
        title: 'Nuts & Boltz',
        message: 'Nuts & Boltz stopped working',
        detail:
          'The game crashed several times in a row, so it was not restarted again.\n\n' +
          'Your saved progress is kept. If this keeps happening, try starting the game with --safe-mode ' +
          '(no hardware acceleration) and send this log file to the developers:\n\n' +
          logPath,
        buttons: ['Quit', 'Try again', 'Open log folder'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then(({ response }) => {
        crashDialogOpen = false;
        if (response === 1 && win && !win.isDestroyed()) {
          rendererCrashes.length = 0;
          win.loadFile(INDEX, { query: { nointro: '1' } });
        } else {
          if (response === 2) shell.showItemInFolder(logPath);
          app.quit();
        }
      })
      .catch((e) => {
        log.error('crash dialog', e);
        app.quit();
      });
  }

  function relaunchWithoutGpu() {
    if (relaunching) return;
    relaunching = true;
    log.error('GPU process crashed repeatedly; relaunching once with hardware acceleration off');
    // A portable build runs from a temp folder that is deleted when it exits,
    // so relaunch the portable .exe itself rather than the extracted copy.
    const execPath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    const args = process.argv.slice(1).filter((a) => a !== '--gpu-fallback');
    args.push('--gpu-fallback');
    saves.flush(); // app.exit skips the quit events
    app.relaunch({ execPath, args });
    app.exit(0);
  }

  app.on('child-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return;
    log.error('child process gone', { type: d.type, reason: d.reason, exitCode: d.exitCode, name: d.name || d.serviceName });
    if (d.type === 'GPU' && !SAFE_MODE && !GPU_FALLBACK && !quitting) {
      gpuCrashes.push(Date.now());
      if (recent(gpuCrashes, 120000) >= 2) relaunchWithoutGpu();
    }
  });

  // ---------------------------------------------------------------- window
  function createWindow() {
    win = new BrowserWindow({
      title: 'Nuts & Boltz',
      width: 1280,
      height: 800,
      minWidth: 960,
      minHeight: 600,
      resizable: true,
      useContentSize: true,
      backgroundColor: '#000000',
      autoHideMenuBar: true,
      show: false, // shown right below, after the aspect ratio is set
      icon: ICON,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        spellcheck: false,
      },
    });

    // 16:10 like the 1280x800 start size (fullscreen ignores this).
    win.setAspectRatio(16 / 10);
    win.setMenuBarVisibility(false);

    // Keep the title fixed even if index.html sets <title> to something else.
    win.on('page-title-updated', (e) => e.preventDefault());

    mark('window-created');
    // Show the (black) window at once, so starting the game gives feedback straight away
    // instead of after the game's scripts have run (about a second on a normal PC).
    win.show();
    mark('window-shown');
    win.once('ready-to-show', () => {
      mark('first-frame'); // Chromium has painted the page once
      if (!win.isFocused()) win.focus();
    });

    const wc = win.webContents;

    // Desktop hotkeys. before-input-event fires before the page sees the key,
    // so they work whatever the game does with the keyboard.
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const key = input.key;
      if (key === 'F11' || (key === 'Enter' && input.alt)) {
        event.preventDefault();
        if (!input.isAutoRepeat) toggleFullscreen();
      } else if ((key === 'I' || key === 'i') && input.control && input.shift) {
        event.preventDefault();
        wc.toggleDevTools();
      }
    });

    // The game is a single local page: never navigate away from it. Links to
    // the web (if any) open in the user's normal browser instead.
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e, url) => {
      if (!url.startsWith('file://')) {
        e.preventDefault();
        if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      }
    });

    // Errors from the game page go to the log file.
    wc.on('console-message', (e) => {
      if (e.level === 'error') log.renderer(e.message, `${e.sourceId || ''}:${e.lineNumber || 0}`);
    });
    wc.on('preload-error', (_e, preloadPath, err) => log.error('preload error', preloadPath, err));
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (isMainFrame) log.error('page failed to load', { code, desc, url });
    });
    // Missing or unreadable game files (e.g. a src/*.js that was not packaged).
    wc.session.webRequest.onErrorOccurred((d) => {
      if (d.url.startsWith('file://')) log.error('failed to load file', d.url, d.error);
    });
    wc.on('unresponsive', () => log.warn('game page is unresponsive'));
    wc.on('responsive', () => log.info('game page is responsive again'));

    // Renderer crash: reload, at most 3 times a minute, then ask instead of looping.
    wc.on('render-process-gone', (_e, d) => {
      log.error('renderer gone', { reason: d.reason, exitCode: d.exitCode });
      if (d.reason === 'clean-exit' || quitting || !win || win.isDestroyed()) return;
      rendererCrashes.push(Date.now());
      if (recent(rendererCrashes, 60000) <= 3) {
        log.info(`reloading game page (crash ${rendererCrashes.length} in the last minute)`);
        win.loadFile(INDEX, { query: { nointro: '1' } });
        delete marks['menu-after-reload'];
        watchUntilMenu('menu-after-reload');
      } else {
        showCrashDialog();
      }
    });

    // Gamepad input does not reset the OS idle timer, so stop the display
    // from sleeping while the game window is focused.
    win.on('focus', () => {
      if (sleepBlock === null) sleepBlock = powerSaveBlocker.start('prevent-display-sleep');
    });
    win.on('blur', () => {
      if (sleepBlock !== null) {
        powerSaveBlocker.stop(sleepBlock);
        sleepBlock = null;
      }
    });

    win.on('closed', () => {
      win = null;
    });

    win.loadFile(INDEX);
    watchUntilMenu('main-menu');
  }

  Menu.setApplicationMenu(null);

  app.whenReady().then(() => {
    mark('electron-ready');
    createWindow();
  }).catch((e) => log.error('startup failed', e));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  app.on('before-quit', () => {
    quitting = true;
    saves.flush();
  });
  app.on('will-quit', () => saves.flush());
  process.on('exit', () => saves.flush());

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('quit', (_e, code) => log.info(`quit (exit code ${code})`));
}
