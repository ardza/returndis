# Nuts & Boltz

*Every death is a return.*

A top-down 2D twin-stick bullet-hell roguelite with a time loop, for one player or two on the same screen.
You play sleek robots fighting down through three floors. After your first escape, a fourth opens. Every loop reshuffles the rooms, guns and mods.
It is plain JavaScript and Canvas: no build step, and all art and sound are made in code.

**Play in a browser:** open `index.html`. **Play as a Windows app:** see below.

## Controls

| | Keyboard + mouse | Controller (PlayStation / Xbox) | Player 2 on keyboard |
|---|---|---|---|
| Move | WASD | Left stick | Arrows |
| Aim | Automatic; move the mouse to aim by hand | Automatic; hold the right stick to aim by hand | Automatic |
| Aim the Arc Longbow | Always by hand, with the mouse | Always by hand, with the right stick | Automatic |
| Fire (hold) | Left click | R2 / RT | `/` |
| Alt-fire | Right click or E | L2 or R1 / LT or RB | `,` |
| Dash, vault low cover | Space or Shift | Cross or Circle / A or B | `.` or Right Shift |
| Melee (cuts bullets) | V or middle click | Square / X when nothing is near | K |
| Interact, or hold to revive your partner | F | Square / X when something is near | Enter |
| Use a gadget (one-use abilities you found, up to four, one per slot) | 1 2 3 4 | D-pad up, right, down, left | 7 8 9 0 |
| Quick gadget (the first one you have, without letting go of the stick) | Q | Triangle / Y | L |
| Pause | Esc | Options / Menu | Esc |

When a gun overheats, press fire again inside the bright window to Overclock it.

## Saving

Pause and choose **Save game** at any time. Loading or dying never removes a save.
There are three separate games. Each keeps its own unlocks, so a new game starts with nothing, and deleting a game deletes its unlocks too.
Saving mid-fight restarts that fight when you load. The game also keeps one automatic copy in case it closes unexpectedly.

## Desktop version (Windows .exe)

Nuts & Boltz runs in any modern browser, and it also ships as a desktop app built with
[Electron](https://www.electronjs.org/). The desktop app is the same `index.html` + `src/*.js`
in its own window. It adds a few desktop-only features:

- **F11** or **Alt+Enter** toggles fullscreen. **Ctrl+Shift+I** opens the developer tools.
- Saves are files in `%APPDATA%\NutsBoltz\saves\`. Each save is written to a temp file
  first and the previous copy is kept as a `.bak`, so a crash or power cut can't wipe progress.
- Errors and crashes are logged to `%APPDATA%\NutsBoltz\logs\loopborn.log`.
- If the game crashes, it reloads itself, at most 3 times a minute. After that it shows a
  message with the log path. If the graphics driver keeps crashing, the game restarts
  once with hardware acceleration off.
- **Safe mode**: start the game with `--safe-mode` (for example, add it to the end of the
  shortcut's *Target*) to turn hardware acceleration off. This helps with broken graphics drivers.

### Run it on your computer (any OS)

You need [Node.js](https://nodejs.org/) 22.12 or newer.

```bash
npm install     # once; downloads Electron
npm start       # opens Nuts & Boltz in a desktop window
```

### Build the Windows .exe on Windows

```bash
npm install
npm run dist:win
```

This writes two files to `dist/`:

- `NutsBoltz-<version>-x64-portable.exe` is a single file you can run from anywhere,
  with no install. It unpacks itself on each start, so it takes a few seconds to open.
- `NutsBoltz-<version>-x64-setup.exe` is a normal installer with Start-menu and
  desktop shortcuts and an uninstaller.

If electron-builder gives you trouble, `npm run pack:win` is a simpler fallback. It
writes the `dist/NutsBoltz-win32-x64/` folder (run `NutsBoltz.exe` inside it) and a `.zip`
of that folder.

The builds are not code-signed, so Windows SmartScreen may say *"Windows protected your
PC"* the first time. Click **More info → Run anyway**.

On Linux or macOS, `npx electron-builder --win portable --x64` also works without Wine.
The NSIS installer needs Wine with 32-bit support.

### Download the .exe from GitHub (no setup needed)

Every push to a `claude/**` branch, every `v*` tag and every manual run builds the .exe
on GitHub's Windows machines:

1. Open the repository on GitHub and go to the **Actions** tab.
2. Click **Build Windows exe** on the left, then the newest run with a green check.
3. Under **Artifacts** at the bottom, download **NutsBoltz-windows**. It is a .zip with
   both .exe files inside. You must be signed in to GitHub to download it.

To start a build by hand, go to **Actions → Build Windows exe → Run workflow**. When you
push a version tag (for example `git tag v0.1.0 && git push origin v0.1.0`), the .exe files
are also attached to a GitHub **Release**. Anyone can download them from the **Releases** page.
