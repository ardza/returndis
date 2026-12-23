// Long test of the real desktop app (the installed NutsBoltz.exe on Windows; the unpacked Linux build works too).
// It starts the app with --remote-debugging-port and drives the page over the DevTools protocol, with nothing but Node 22.
//   node tools/exe-soak.js --exe <path to NutsBoltz.exe> [--out soak] [--solo 10] [--coop 10] [--port 9333] [--skip gpu,window]
// What it does, in order (each step is timed and logged):
//   1. fresh start: studio intro, then the main menu
//   2. solo play, then couch play (two simulated controllers), in real time with the game's own frame loop,
//      across all three floors and their bosses (tools/exe-soak-pilot.js plays; a quiet helper keeps it moving);
//      the last part of couch play lets the robots die, so new loops start
//   3. crash recovery: the page is crashed in the middle of a fight; the game must come back and the loop must continue
//   4. the window: minimise and restore, another window in front, resize, fullscreen on and off (Windows only)
//   5. the whole app is killed in the middle of a fight; on the next start the saved loop must still be there
//   6. the graphics process is killed again and again; the app must restart itself without hardware acceleration
//   7. a normal quit from the game's own menu bridge
// Measured all along: memory (JS heap, also after garbage collection at every new loop, and the whole app's memory),
// frame times, long stalls, the game's own errors, page errors and every line of the game's log file.
// Results in --out: report.md (also added to the GitHub job summary), summary.json, the log, screenshots.
// Exit code 1 if a check failed.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn, spawnSync } = require('child_process');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const EXE = path.resolve(arg('exe', ''));
const OUT = path.resolve(arg('out', 'soak'));
const SOLO = +arg('solo', 10), COOP = +arg('coop', 10), PORT = +arg('port', 9333);
const SKIP = new Set(String(arg('skip', '')).split(',').filter(Boolean));
const WIN = process.platform === 'win32';
const USERDATA = WIN ? path.join(process.env.APPDATA, 'NutsBoltz') : path.join(os.homedir(), '.config', 'NutsBoltz');
const LOG = path.join(USERDATA, 'logs', 'loopborn.log');
const PILOT = fs.readFileSync(path.join(__dirname, 'exe-soak-pilot.js'), 'utf8');
const T0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const secs = () => Math.round((Date.now() - T0) / 1000);
const say = (s) => console.log(`[${String(secs()).padStart(5)} s] ${s}`);
fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true });

// ---------------------------------------------------------------- results
const R = { checks: [], phases: [], mem: [], gcHeap: [], frames: [], stalls: [], pageErrors: [], consoleErrors: [], gameErrors: [], pilot: null, events: [], startup: [] };
const check = (name, ok, detail = '') => { if (typeof ok !== 'string') ok = !!ok; R.checks.push({ name, ok: ok === true ? 'pass' : ok === false ? 'FAIL' : ok, detail: String(detail).slice(0, 600) }); say(`${ok === true ? 'PASS' : ok === false ? 'FAIL' : String(ok).toUpperCase()}  ${name}${detail ? ' - ' + String(detail).slice(0, 300) : ''}`); };
let phase = null;
const logLines = () => { try { return fs.readFileSync(LOG, 'utf8').split(/\r?\n/).filter(Boolean); } catch (e) { return []; } };
const startPhase = (name) => { endPhase(); phase = { name, from: secs(), logFrom: logLines().length }; say('== ' + name); };
const endPhase = () => { if (!phase) return; const lines = logLines().slice(phase.logFrom); phase.to = secs(); phase.errors = lines.filter((l) => /\[(error|renderer)\]/.test(l)); phase.warnings = lines.filter((l) => /\[warn\]/.test(l)); R.phases.push(phase); phase = null; };

// ---------------------------------------------------------------- the operating system side
const ps = (script) => { const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 60000 }); return (r.stdout || '').trim(); };
const exeName = path.basename(EXE).replace(/\.exe$/i, '');
function appProcs() {          // [{pid, ppid, type, mb}] of every process of the app
  if (WIN) {
    const j = ps(`Get-CimInstance Win32_Process -Filter "Name='${exeName}.exe'" | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; ppid = $_.ParentProcessId; cmd = $_.CommandLine; ws = $_.WorkingSetSize; pb = $_.PrivatePageCount } } | ConvertTo-Json -Compress`);
    let a = []; try { a = JSON.parse(j || '[]'); } catch (e) {} if (!Array.isArray(a)) a = [a];
    return a.filter(Boolean).map((p) => ({ pid: p.pid, ppid: p.ppid, type: (/--type=([\w-]+)/.exec(p.cmd || '') || [, 'main'])[1], mb: Math.round((p.pb || p.ws || 0) / 1048576) }));
  }
  const out = [];
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0'); if (!cmd.join(' ').startsWith(EXE + ' ') && cmd[0] !== EXE) continue;   // Chromium rewrites the command line of its helpers
      const st = fs.readFileSync(`/proc/${d}/status`, 'utf8'), rss = +(/VmRSS:\s+(\d+)/.exec(st) || [, 0])[1], ppid = +(/PPid:\s+(\d+)/.exec(st) || [, 0])[1];
      out.push({ pid: +d, ppid, type: (/--type=([\w-]+)/.exec(cmd.join(' ')) || [, 'main'])[1], mb: Math.round(rss / 1024) });
    } catch (e) {}
  }
  return out;
}
const kill = (pid) => { try { if (WIN) spawnSync('taskkill', ['/F', '/PID', String(pid)]); else process.kill(pid, 'SIGKILL'); } catch (e) {} };
const killAll = () => { if (WIN) spawnSync('taskkill', ['/F', '/T', '/IM', exeName + '.exe']); else for (const p of appProcs()) kill(p.pid); };
const WINAPI = `Add-Type @"
using System; using System.Runtime.InteropServices;
public static class W { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hh, bool r);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); }
"@
$p = Get-Process -Name '${exeName}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { 'no window'; exit }
$h = $p.MainWindowHandle
`;
const winOp = (body) => (WIN ? ps(WINAPI + body) : 'not on Windows');
const desktopShot = (name) => { if (!WIN) return; ps(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size); $bmp.Save('${path.join(OUT, 'shots', name + '-desktop.png').replace(/'/g, "''")}'); $g.Dispose(); $bmp.Dispose()`); };

// ---------------------------------------------------------------- DevTools protocol
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.wait = new Map(); this.handlers = {}; this.closed = false;
    ws.addEventListener('message', (m) => { let d; try { d = JSON.parse(m.data); } catch (e) { return; } if (d.id && this.wait.has(d.id)) { const w = this.wait.get(d.id); this.wait.delete(d.id); clearTimeout(w.to); d.error ? w.no(new Error(d.error.message)) : w.ok(d.result); } else if (d.method) (this.handlers[d.method] || []).forEach((f) => { try { f(d.params || {}); } catch (e) {} }); });
    ws.addEventListener('close', () => { this.closed = true; for (const w of this.wait.values()) { clearTimeout(w.to); w.no(new Error('connection closed')); } this.wait.clear(); }); }
  static async open(url) { const ws = new WebSocket(url); await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', () => no(new Error('websocket error')), { once: true }); }); return new CDP(ws); }
  send(method, params = {}, ms = 30000) { if (this.closed) return Promise.reject(new Error('connection closed')); const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((ok, no) => { this.wait.set(id, { ok, no, to: setTimeout(() => { this.wait.delete(id); no(new Error(method + ' timed out')); }, ms) }); }); }
  on(ev, f) { (this.handlers[ev] = this.handlers[ev] || []).push(f); }
  close() { try { this.ws.close(); } catch (e) {} }
}
let cdp = null, proc = null, crashed = false;
async function target(ms = 60000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); const p = l.find((x) => x.type === 'page' && /index\.html/.test(x.url)); if (p && p.webSocketDebuggerUrl) return p; } catch (e) {}
    await sleep(250);
  }
  return null;
}
async function connect(ms = 60000) {
  if (cdp) cdp.close(); cdp = null; crashed = false;
  const t = await target(ms); if (!t) return false;
  const c = await CDP.open(t.webSocketDebuggerUrl);
  c.on('Runtime.exceptionThrown', (p) => { const d = p.exceptionDetails || {}; R.pageErrors.push({ at: secs(), phase: phase && phase.name, text: ((d.exception && d.exception.description) || d.text || '').slice(0, 1200) }); });
  c.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error' || p.type === 'assert') R.consoleErrors.push({ at: secs(), phase: phase && phase.name, text: (p.args || []).map((a) => a.value !== undefined ? String(a.value) : a.description || '').join(' ').slice(0, 1200) }); });
  c.on('Inspector.targetCrashed', () => { crashed = true; });
  await c.send('Runtime.enable'); await c.send('Page.enable'); await c.send('Inspector.enable').catch(() => {});
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: PILOT }).catch(() => {});
  await c.send('Runtime.evaluate', { expression: PILOT }).catch(() => {});
  cdp = c; return true;
}
async function js(expr, ms = 15000) {
  if (!cdp || cdp.closed) return undefined;
  try { const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, ms); return r.exceptionDetails ? undefined : r.result.value; } catch (e) { return undefined; }
}
// The driver's wishes for the autopilot. A page that was reloaded (after a crash) or a new start gets a fresh autopilot,
// which waits; it is given these wishes again as soon as it answers.
const wish = {};
const mode = (m) => { Object.assign(wish, m); return js(`window.AP && (Object.assign(AP.mode, ${JSON.stringify(m)}), AP.fresh = false, true)`); };
async function status() {
  const s = await js('window.AP ? AP.status() : null');
  if (s && s.ready && s.fresh && Object.keys(wish).length) { await js(`window.AP && (Object.assign(AP.mode, ${JSON.stringify(wish)}), AP.fresh = false, true)`); say('gave the new autopilot its instructions again'); }
  return s;
}
async function shot(name) { try { const r = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 75 }, 20000); fs.writeFileSync(path.join(OUT, 'shots', name + '.jpg'), Buffer.from(r.data, 'base64')); } catch (e) { say('screenshot ' + name + ' failed: ' + e.message); } }
async function waitFor(fn, ms, every = 500) { const t = Date.now(); while (Date.now() - t < ms) { const s = await status(); if (s && s.ready && fn(s)) return s; await sleep(every); } return null; }
function launch(extra = []) {
  const args = [`--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox']), ...extra];
  proc = spawn(EXE, args, { stdio: 'ignore', detached: false });
  proc.exitCode_ = null; proc.on('exit', (c) => { proc.exitCode_ = c; });
  say(`started ${path.basename(EXE)} ${args.join(' ')} (pid ${proc.pid})`);
  return proc;
}
async function memSample(tag) {
  const procs = appProcs(), total = procs.reduce((a, p) => a + p.mb, 0);
  let heap = null; try { const h = await cdp.send('Runtime.getHeapUsage', {}, 10000); heap = Math.round(h.usedSize / 1048576); } catch (e) {}
  const s = { at: secs(), tag, heapMB: heap, appMB: total, procs: procs.length, byType: procs.reduce((o, p) => { o[p.type] = (o[p.type] || 0) + p.mb; return o; }, {}) };
  R.mem.push(s); return s;
}
async function gcHeap(tag) {
  try { await cdp.send('HeapProfiler.enable', {}, 10000); await cdp.send('HeapProfiler.collectGarbage', {}, 30000); const h = await cdp.send('Runtime.getHeapUsage', {}, 10000); const s = { at: secs(), tag, heapMB: +(h.usedSize / 1048576).toFixed(1) }; R.gcHeap.push(s); say(`heap after garbage collection (${tag}): ${s.heapMB} MB`); return s; } catch (e) { return null; }
}
async function frames(tag) { const f = await js('(() => { const F = AP.frames; F.seconds = Math.round((performance.now() - F.from) / 1000); AP.resetFrames(); return F; })()'); if (f && f.n) { f.tag = tag; f.avg = +(f.sum / f.n).toFixed(1); R.frames.push(f); } return f; }
async function pilotState() { const p = await js('window.AP ? { id: AP.id, stats: AP.stats, events: AP.events.slice(-200), stalls: AP.stalls, errs: AP.errs, stuck: AP.stuckScreens || [], pilotErrs: AP.pilotErrs || 0 } : null', 30000); return p; }
// every autopilot (one per page: a crash or a new start makes a new one) keeps its own totals; the newest copy of each counts
const pilots = new Map();
const keepPilot = (p) => { if (p && p.id) pilots.set(p.id, p); };
function pilotTotals() {
  const T = { loops: 0, rooms: 0, bosses: 0, bossKills: 0, deaths: 0, wins: 0, items: 0, floors: {}, help: {} }, stuck = [];
  for (const p of pilots.values()) {
    const s = p.stats; for (const k of ['loops', 'rooms', 'bosses', 'bossKills', 'deaths', 'wins', 'items']) T[k] += s[k] || 0;
    for (const k in s.floors) T.floors[k] = (T.floors[k] || 0) + s.floors[k]; for (const k in s.help) T.help[k] = (T.help[k] || 0) + s.help[k];
    for (const e of p.errs) R.gameErrors.push(e); for (const x of p.stalls) R.stalls.push(x); stuck.push(...p.stuck); R.events.push(...p.events.map((e) => `[page ${p.id}] ${e[0]} s ${e[1]}`));
  }
  return { T, stuck, pages: pilots.size };
}

// ---------------------------------------------------------------- play for a while, watching
async function playFor(minutes, label, opts = {}) {
  const end = Date.now() + minutes * 60000; let lastMem = 0, lastPilot = Date.now(), lastLoop = null, lastFloor = null, lastShot = Date.now(), n = 0, last = null;
  while (Date.now() < end) {
    await sleep(2000);
    if (!proc || proc.exitCode_ !== null) { check(`${label}: the app is running`, false, 'the app exited during play, exit code ' + (proc && proc.exitCode_)); return last; }
    if (crashed) { check(`${label}: the page did not crash`, false, 'renderer crashed during normal play'); await connect(); }
    const s = await status(); if (!s || !s.ready) { if (++n > 15) { check(`${label}: the page answers`, false, 'no answer for 30 s'); return last; } continue; } n = 0; last = s;
    if (opts.mortalAt && Date.now() > end - (minutes * 60000) * (1 - opts.mortalAt) && !s.mode.mortal) { await mode({ mortal: true }); say('the helper stops healing now, so the robots can die'); }
    if (s.loop !== lastLoop && s.screen === 'play') { if (lastLoop !== null) await gcHeap(`${label} loop ${s.loop}`); lastLoop = s.loop; }
    if (s.floor !== lastFloor && s.screen === 'play') { lastFloor = s.floor; await sleep(1500); await shot(`${label}-loop${s.loop}-floor${s.floor}`); }
    if (s.boss && !s._shotBoss) { const k = `${label}-loop${s.loop}-floor${s.floor}-boss`; if (!fs.existsSync(path.join(OUT, 'shots', k + '.jpg'))) await shot(k); }
    if (Date.now() - lastShot > 180000) { lastShot = Date.now(); await shot(`${label}-${secs()}s`); }
    if (Date.now() - lastPilot > 60000) { lastPilot = Date.now(); keepPilot(await pilotState()); }
    if (Date.now() - lastMem > 30000) { lastMem = Date.now(); const m = await memSample(label); say(`${label}: ${s.screen} loop ${s.loop} floor ${s.floor} ${s.room || ''} | rooms ${s.stats.rooms} bosses ${s.stats.bossKills}/${s.stats.bosses} deaths ${s.stats.deaths} wins ${s.stats.wins} | frame avg ${s.frames.avg} ms max ${s.frames.max} ms | heap ${m.heapMB} MB, app ${m.appMB} MB | errors ${s.errs}`); }
  }
  await frames(label);
  return last;
}
async function inFight(ms = 120000) { return waitFor((s) => s.screen === 'play' && s.enemies > 0 && !s.cleared && s.room && !/^start/.test(s.room), ms, 1000); }

// ---------------------------------------------------------------- the test
(async () => {
  if (!fs.existsSync(EXE)) { console.error('no app at ' + EXE); process.exit(2); }
  try { fs.rmSync(USERDATA, { recursive: true, force: true }); } catch (e) {}
  killAll(); await sleep(1000);

  // 1. fresh start
  startPhase('fresh start');
  const t1 = Date.now(); launch();
  if (!(await connect(60000))) { check('the app opens a page for the game', false, 'no page within 60 s'); return finish(); }
  const menu = await waitFor((s) => s.screen === 'title' && s.st > 0.3, 60000, 250);
  check('fresh start reaches the main menu', !!menu, menu ? `${Math.round((Date.now() - t1) / 1000)} s after starting the exe, with the studio intro` : 'not within 60 s');
  await shot('01-title');
  await mode({ run: true, coop: false, mortal: false, floorBudget: Math.max(60, SOLO * 60 / 3 - 15) });

  // 2. solo, then couch play
  startPhase('solo play');
  await frames('start and menus');
  await waitFor((s) => s.screen === 'play', 60000);
  await gcHeap('solo loop start');
  await playFor(SOLO, 'solo');
  startPhase('to couch play');
  await mode({ want: 'quit' });
  const term = await waitFor((s) => (s.screen === 'terminal' || s.screen === 'title') && !s.mode.run, 30000);
  check('Options -> Quit to menu works with a controller', !!term, term ? '' : 'did not reach the menu in 30 s');
  await mode({ run: true, want: null, coop: true, floorBudget: Math.max(60, COOP * 0.7 * 60 / 3 - 15) });
  const two = await waitFor((s) => s.screen === 'play' && s.coop && s.players.length === 2, 60000);
  check('couch play starts with two controllers', !!two, two ? '' : JSON.stringify(await status()).slice(0, 300));
  startPhase('couch play');
  await gcHeap('couch loop start');
  await playFor(COOP, 'couch', { mortalAt: 0.7 });
  await gcHeap('after play');
  keepPilot(await pilotState());
  await mode({ mortal: false });

  // 3. crash the page in the middle of a fight
  startPhase('page crash');
  let f = await inFight(150000);
  if (!f) check('page crash test', 'skipped', 'no fight found in 150 s');
  else {
    say(`crashing the page in a fight: loop ${f.loop}, floor ${f.floor}, ${f.room}, ${f.enemies} monsters`);
    keepPilot(await pilotState());
    const tc = Date.now(); cdp.send('Page.crash', {}, 5000).catch(() => {});
    await sleep(3000);
    const back = await connect(30000) && await waitFor((s) => s.screen === 'title' || s.screen === 'terminal', 45000, 250);
    check('after a crash the game comes back by itself', !!back, back ? `menu again ${Math.round((Date.now() - tc) / 1000)} s after the crash, no intro` : 'no menu within 45 s');
    const lg = logLines().slice(-40).join('\n');
    check('the crash is in the log and the page reloads with ?nointro', /renderer gone/.test(lg) && /reloading game page/.test(lg), /renderer gone/.test(lg) ? '' : 'no "renderer gone" line');
    await shot('03-after-crash');
    await mode({ run: true, coop: true, want: 'continue', floorBudget: 60 });
    const cont = await waitFor((s) => s.screen === 'play', 60000);
    const ok = cont && cont.loop === f.loop && cont.floor === f.floor;
    check('the loop can be continued after the crash', ok, cont ? `before: loop ${f.loop} floor ${f.floor}; after: loop ${cont.loop} floor ${cont.floor} (${cont.room})` : 'no play within 60 s');
    await mode({ want: null }); await sleep(20000);
    const st = await status(); check('play goes on after the crash', !!(st && st.screen && st.frames.n > 100), st ? `${st.screen}, ${st.frames.n} frames` : 'no answer');
    keepPilot(await pilotState());
  }

  // 4. the window
  if (!WIN || SKIP.has('window')) check('window tests', 'skipped', WIN ? 'asked to skip' : 'only on Windows');
  else {
    startPhase('window');
    const alive = async (what) => { await sleep(3000); const a = await status(), b = (await sleep(2000), await status()); const ok = !!(a && b && proc.exitCode_ === null && b.raw > a.raw); check(`window: ${what}`, ok, a && b ? `${b.win}, screen ${b.screen}, ${b.raw - a.raw} frames in 2 s` : 'no answer'); return b; };
    await mode({ noFrames: true });
    say(winOp('[W]::ShowWindow($h, 6) | Out-Null; Start-Sleep 5; "minimised: " + [W]::IsIconic($h); [W]::ShowWindow($h, 9) | Out-Null; [W]::SetForegroundWindow($h) | Out-Null; "restored"'));
    await alive('minimise for 5 s, then restore');
    const np = spawn('notepad.exe', [], { stdio: 'ignore' }); np.on('error', (e) => say('notepad: ' + e.message)); await sleep(2500);
    say(ps(`(New-Object -ComObject WScript.Shell).AppActivate(${np.pid}) | Out-Null; 'notepad in front'`)); await sleep(5000); desktopShot('04-another-window-in-front');
    say(winOp('[W]::SetForegroundWindow($h) | Out-Null; "game in front again"')); try { np.kill(); } catch (e) {}
    await alive('another window in front for 5 s (alt-tab), then back');
    say(winOp('[W]::MoveWindow($h, 10, 10, 1000, 625, $true) | Out-Null; Start-Sleep 2; [W]::MoveWindow($h, 0, 0, 1600, 1000, $true) | Out-Null; Start-Sleep 2; [W]::MoveWindow($h, 20, 20, 1296, 839, $true) | Out-Null; "resized"'));
    await alive('resize smaller, larger, back');
    // GitHub's Windows desktop is only 1024x768, smaller than the window, so "off" means back to the size it had before
    const fsBefore = await js('({ w: innerWidth, h: innerHeight })');
    await js('window.loopbornDesktop.toggleFullscreen()'); await sleep(2500);
    const fsOn = await js('({ w: innerWidth, h: innerHeight, sw: screen.width, sh: screen.height })');
    check('window: fullscreen on (the game\'s own bridge)', !!(fsOn && fsOn.w >= fsOn.sw - 1 && fsOn.h >= fsOn.sh - 1), JSON.stringify(fsOn)); desktopShot('04-fullscreen'); await shot('04-fullscreen');
    say(winOp('[W]::SetForegroundWindow($h) | Out-Null; Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("{F11}"); "F11 sent"')); await sleep(2500);
    const fsOff = await js('({ w: innerWidth, h: innerHeight, sw: screen.width, sh: screen.height })');
    check('window: F11 key turns fullscreen off', !!(fsOff && fsBefore && fsOff.w === fsBefore.w && fsOff.h === fsBefore.h && (fsOff.w !== fsOn.w || fsOff.h !== fsOn.h)), `before ${JSON.stringify(fsBefore)}, after F11 ${JSON.stringify(fsOff)}`);
    await alive('after fullscreen on and off');
    await mode({ noFrames: false });
  }

  // 5. kill the whole app in the middle of a fight
  startPhase('app killed');
  f = await inFight(150000);
  if (!f) check('app killed in a fight', 'skipped', 'no fight found');
  else {
    const before = f; say(`killing the whole app in a fight: loop ${f.loop}, floor ${f.floor}, ${f.room}; save: ${JSON.stringify(f.save)}`);
    keepPilot(await pilotState());
    killAll(); await sleep(4000);
    check('the app is gone after being killed', appProcs().length === 0, appProcs().length + ' processes left');
    const savesDir = path.join(USERDATA, 'saves'), files = fs.existsSync(savesDir) ? fs.readdirSync(savesDir) : [];
    check('save files are on disk after the kill', files.some((x) => /^loopborn\.(save|run)/.test(x)), files.join(', '));
    const bad = files.filter((x) => x.endsWith('.json')).filter((x) => { try { JSON.parse(fs.readFileSync(path.join(savesDir, x), 'utf8')); return false; } catch (e) { return true; } });
    check('no save file is damaged', bad.length === 0, bad.join(', '));
    const t5 = Date.now(); launch();
    await connect(60000); await mode({ run: true, coop: true, want: 'continue', floorBudget: 60 });
    const again = await waitFor((s) => s.screen === 'play', 90000);
    const ok = again && again.loop === before.loop && again.floor === before.floor && again.save && before.save && again.save.loops >= before.save.loops;
    check('after a kill, the next start continues the same loop', ok, again ? `before: loop ${before.loop} floor ${before.floor} ${JSON.stringify(before.save)}; after: loop ${again.loop} floor ${again.floor} ${JSON.stringify(again.save)} (${Math.round((Date.now() - t5) / 1000)} s to play)` : 'no play within 90 s');
    await mode({ want: null }); await playFor(1, 'after kill');
    keepPilot(await pilotState());
  }

  // 6. the graphics process
  if (SKIP.has('gpu')) check('graphics process test', 'skipped', 'asked to skip');
  else {
    startPhase('graphics process killed');
    const mainBefore = proc.pid; let kills = 0;
    for (let i = 0; i < 4 && proc.pid === mainBefore && proc.exitCode_ === null; i++) {
      const g = appProcs().filter((p) => p.type === 'gpu-process'); if (!g.length) { say('no graphics process found'); break; }
      for (const p of g) kill(p.pid); kills++; say(`killed the graphics process (${g.map((p) => p.pid)}), time ${kills}`); await sleep(6000);
    }
    await sleep(6000);
    const lg = logLines().slice(phase.logFrom).join('\n');
    const relaunched = /GPU FALLBACK/.test(lg);
    check('repeated graphics crashes make the app restart without hardware acceleration', relaunched ? true : kills ? false : 'skipped', relaunched ? `after ${kills} kills` : kills ? 'no "GPU FALLBACK" start in the log:\n' + lg.split('\n').slice(-8).join('\n') : 'no graphics process to kill');
    if (relaunched) {
      // the app restarted itself as a new process, with the same command line (and so the same debugging port)
      proc = { pid: (appProcs().find((p) => p.type === 'main') || {}).pid, exitCode_: null };
      const ok = await connect(60000) && await waitFor((s) => s.screen === 'title' || s.screen === 'play', 60000);
      check('the restarted app reaches the main menu', !!ok, ok ? '' : 'no menu within 60 s');
      await mode({ run: true, coop: true, want: 'continue', floorBudget: 60 });
      const p = await waitFor((s) => s.screen === 'play', 60000); check('and plays without hardware acceleration', !!p, p ? `loop ${p.loop} floor ${p.floor}` : '');
      await playFor(1, 'software drawing'); await shot('06-after-graphics-fallback');
      keepPilot(await pilotState());
    }
  }

  // 7. quit the normal way
  startPhase('quit');
  await memSample('end'); await gcHeap('end');
  keepPilot(await pilotState());
  await js('window.loopbornDesktop.quit()', 3000);
  const tq = Date.now(); while (Date.now() - tq < 20000 && appProcs().length) await sleep(500);
  check('Quit from the game closes every process', appProcs().length === 0, appProcs().length ? appProcs().length + ' processes left after 20 s' : `${Math.round((Date.now() - tq) / 100) / 10} s`);
  const lastLines = logLines().slice(-3).join(' | '); check('the log ends with a clean quit', /quit \(exit code 0\)/.test(lastLines), lastLines.slice(-300));
  finish();
})().catch((e) => { check('the test itself ran to the end', false, e.stack); finish(); });

// ---------------------------------------------------------------- report
function finish() {
  endPhase(); if (cdp) cdp.close(); killAll();
  try { fs.copyFileSync(LOG, path.join(OUT, 'loopborn.log')); } catch (e) {}
  const EXPECT = { 'page crash': /renderer gone|reloading game page/, 'graphics process killed': /child process gone.*GPU|GPU process crashed repeatedly|relaunching once|GPU FALLBACK/, 'app killed': /^$/ };
  for (const p of R.phases) {
    const unexpected = p.errors.filter((l) => !(EXPECT[p.name] && EXPECT[p.name].test(l)));
    check(`log has no unexpected errors: ${p.name}`, unexpected.length === 0, unexpected.slice(0, 6).join('\n'));
  }
  const PT = pilotTotals();
  const uniq = (a) => [...new Map(a.map((x) => [x.text || x.e, x])).values()];
  check('no page errors (uncaught exceptions)', R.pageErrors.length === 0, uniq(R.pageErrors).slice(0, 5).map((x) => `[${x.phase}] ${x.text}`).join('\n'));
  check('the game\'s own error list stayed empty', R.gameErrors.length === 0, uniq(R.gameErrors).slice(0, 5).map((x) => x.e).join('\n'));
  // memory: JS heap after garbage collection at each new loop
  const gc = R.gcHeap.filter((x) => /loop/.test(x.tag));
  if (gc.length >= 3) { const first = gc[0].heapMB, lastH = gc[gc.length - 1].heapMB, grow = lastH - first; check('memory does not keep climbing between loops', grow < 40 || lastH < first * 1.5 ? true : 'warn', `JS heap after garbage collection at loop starts: ${gc.map((x) => x.heapMB).join(' -> ')} MB`); }
  const app = R.mem.filter((m) => m.appMB); if (app.length > 4) check('whole app memory (information)', 'info', `${app[0].appMB} MB at the start, ${Math.max(...app.map((m) => m.appMB))} MB at most, ${app[app.length - 1].appMB} MB at the end`);
  const playF = R.frames.filter((f) => f && /play/.test(f.tag || ''));
  const md = [];
  md.push('## Nuts & Boltz: long test of the installed .exe', '');
  md.push(`Ran for ${Math.round(secs() / 60)} min on ${os.type()} ${os.release()}, ${os.cpus().length} cores${WIN ? ', no graphics card (software drawing)' : ''}. Solo ${SOLO} min, couch play ${COOP} min.`, '');
  const fails = R.checks.filter((c) => c.ok === 'FAIL');
  md.push(fails.length ? `**${fails.length} check(s) failed.**` : '**All checks passed.**', '');
  md.push('| check | result | detail |', '|---|---|---|');
  for (const c of R.checks) md.push(`| ${c.name} | ${c.ok === 'FAIL' ? '**FAIL**' : c.ok} | ${String(c.detail).replace(/\|/g, '/').replace(/\n/g, '<br>').slice(0, 400)} |`);
  { const s = PT.T, h = s.help; md.push('', '### What was played', `Over ${PT.pages} page starts: ${s.loops} loops begun or continued, ${s.rooms} rooms entered, floors entered ${JSON.stringify(s.floors)} (floor: times), ${s.bosses} boss rooms entered, ${s.bossKills} bosses beaten, ${s.deaths} deaths, ${s.wins} wins, ${s.items} pickup presses.`, `Helper: ${h.weaken || 0} small hits on monsters, ${h.heal || 0} heals, ${h.bossJump || 0} jumps to a boss, ${h.unstick || 0} moves when stuck, ${h.clearFight || 0} fights ended, ${h.screenRescue || 0} stuck screens rescued${PT.stuck.length ? ' (' + PT.stuck.join(', ') + ')' : ''}.`); }
  md.push('', '### Frame times (software drawing on this machine)', '| part | frames | avg ms | max ms | <=17 | <=25 | <=34 | <=50 | <=100 | <=250 | <=1000 | more |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const f of R.frames.filter((x) => x && x.n)) md.push(`| ${f.tag} | ${f.n} | ${f.avg} | ${Math.round(f.max)} | ${f.hist.join(' | ')} |`);
  if (R.stalls.length) { md.push('', `### Long frames (over 250 ms): ${R.stalls.length}`, '| at s | ms | screen | room | monsters | bullets |', '|---|---|---|---|---|---|'); for (const s of R.stalls.slice(0, 25)) md.push(`| ${s.at} | ${s.ms} | ${s.screen} | ${s.room} | ${s.enemies} | ${s.bullets} |`); }
  md.push('', '### Memory', '| at s | part | JS heap MB | whole app MB | processes |', '|---|---|---|---|---|'); for (const m of R.mem.filter((_, i, a) => i % Math.ceil(a.length / 20) === 0 || i === a.length - 1)) md.push(`| ${m.at} | ${m.tag} | ${m.heapMB} | ${m.appMB} | ${m.procs} |`);
  md.push('', 'JS heap after garbage collection: ' + R.gcHeap.map((x) => `${x.tag} ${x.heapMB} MB`).join('; '));
  const logs = R.phases.map((p) => ({ name: p.name, e: p.errors.length, w: p.warnings.length }));
  md.push('', '### Game log', logs.map((l) => `${l.name}: ${l.e} errors, ${l.w} warnings`).join('; '));
  { // the desktop app notes save writes that took over 100 ms (they happen just after the game is answered, so they no longer hold up a frame)
    const all = logLines(), slow = all.map((l) => /saves: writing (\S+) took (\d+) ms/.exec(l)).filter(Boolean).map((m) => ({ key: m[1], ms: +m[2] }));
    md.push('', `Save writes over 100 ms: ${slow.length}${slow.length ? `, longest ${Math.max(...slow.map((x) => x.ms))} ms (${slow.slice(0, 12).map((x) => x.key + ' ' + x.ms).join(', ')})` : ''}.`);
    say(`save writes over 100 ms: ${slow.length}${slow.length ? ', longest ' + Math.max(...slow.map((x) => x.ms)) + ' ms' : ''}`);
    const warns = [...new Set(all.filter((l) => /\[(warn|error|renderer)\]/.test(l)).map((l) => l.replace(/^\S+ /, '')))];
    if (warns.length) md.push('', 'Every distinct warning and error line in the log:', '```', ...warns.slice(0, 30), '```');
  }
  md.push('', 'The full log, screenshots and summary.json are in the artifact.');
  fs.writeFileSync(path.join(OUT, 'report.md'), md.join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(R, null, 1));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
  console.log('\n' + md.join('\n'));
  process.exit(fails.length ? 1 : 0);
}
