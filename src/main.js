// Boots the game once every content file has registered: the studio intro first, then the title screen.
(() => { 'use strict';
  const G = window.G, q = new URLSearchParams(location.search);
  // Not after the desktop app has recovered from a crash (?nointro), and not in the automatic checks unless they ask (?intro).
  const skip = typeof StudioIntro === 'undefined' || q.has('nointro') || (navigator.webdriver && !q.has('intro'));
  let started = false;
  const start = () => { if (started) return; started = true; G.start(); };
  if (skip) return start();
  // Whatever goes wrong in the intro, the game still starts.
  const giveUp = setTimeout(() => { document.querySelectorAll('.ardza-intro').forEach(e => e.remove()); start(); }, 25000);
  const done = () => { clearTimeout(giveUp); start(); };
  try { StudioIntro.play({ volume: G.isMuted && G.isMuted() ? 0 : G.getVolume ? G.getVolume() : 0.7 }).then(done, done); } catch (e) { document.querySelectorAll('.ardza-intro').forEach(x => x.remove()); done(); }
})();
