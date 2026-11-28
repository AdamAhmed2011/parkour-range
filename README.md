# Parkour Range

A first-person parkour game in the browser: sprint, slide, wall-run, and
rocket-jump with a bazooka. Built with **TypeScript**, **three.js** (3D
graphics) and **cannon-es** (physics for the furniture and rockets).

## Running it

You need [Node.js](https://nodejs.org) installed. In this folder:

```
npm install        # once: downloads three.js, TypeScript, Vite
npm run dev        # starts the game at http://127.0.0.1:8080
```

Leave `npm run dev` running. Every time you save a file, the browser reloads
with your change. If you make a TypeScript mistake, the error shows in the
terminal and in the browser.

Other commands:

| Command | What it does |
|---|---|
| `npm run typecheck` | Checks the whole program for type errors without running it |
| `npm run selftest` | Opens the game in a hidden browser, lets a robot play every section, prints PASS/FAIL (needs `npm run dev` running) |
| `npm run build` | Makes a finished version in `dist/` you can upload to any web host |

You can also open `http://127.0.0.1:8080/?selftest` in your own browser to
watch the self-test results.

## Desktop app (Windows, macOS, Linux)

The same game also runs as a normal desktop program, using
[Electron](https://www.electronjs.org) (a window with its own built-in
Chrome). The game code doesn't change; `electron/main.cjs` just makes the
window and loads the built game into it.

| Command | What it does |
|---|---|
| `npm run desktop` | Builds the game and opens it in a desktop window |
| `npm run desktop:dev` | Opens the desktop window on the dev server (run `npm run dev` first); F12 opens the dev tools |
| `npm run dist` | Makes an installer for the computer you're on, in `release/` |
| `npm run dist:win` / `dist:mac` / `dist:linux` | Same, for one OS |

What you get in `release/`:

- **Windows**: `…-windows-setup.exe` (installer) and `…-windows-portable.exe` (runs without installing)
- **macOS**: `.dmg` and `.zip`, for Intel (`x64`) and Apple Silicon (`arm64`) Macs
- **Linux**: `.AppImage` (make it executable, then double-click) and `.tar.gz`

A Mac app can only be built on a Mac, and the Linux AppImage on Linux, so
GitHub builds those for you (`.github/workflows/desktop.yml`):

1. Build the Windows version on your PC: `npm run dist:win`.
2. On GitHub, go to **Releases → Draft a new release**, make a new tag
   (e.g. `v1.0.1`), attach the `.exe` files from `release/`, and publish.
3. About 5–10 minutes later the Mac and Linux versions appear on the same
   release by themselves.

To add them to an older release, open the **Actions** tab → **Desktop builds**
→ **Run workflow** and type that release's tag.

In the desktop app, **F11** switches fullscreen. Best times and settings are
saved in the app's own folder, separate from the browser version.

**Code signing.** The installers aren't signed (that needs paid certificates),
so the first launch shows a warning:
- Windows SmartScreen: click *More info* → *Run anyway*.
- macOS: right-click the app → *Open* → *Open*. If macOS says the app is
  "damaged", run `xattr -cr "/Applications/Parkour Range.app"` in Terminal.

The app icon is `build/icon.png` (1024×1024). Replace it with your own and
rebuild; the Windows, Mac and Linux icon files are made from it.

## Where things are (`src/`)

Start with **`config.ts`**: every number that controls the feel of the game
is there, with a comment. Try changing `sprintSpeed` or `jumpSpeed` and save.

| File | What it is |
|---|---|
| `main.ts` | The starting point: creates the game |
| `game.ts` | Connects all the parts and runs the game loop |
| `config.ts` | All the tuning numbers (speeds, gravity, bazooka...) |
| `player.ts` | Movement: running, jumping, sliding, wall running |
| `collision.ts` | The boxes the player bumps into and stands on |
| `cameraRig.ts` | First-person camera: mouse look, head bob, field of view |
| `avatar.ts` | Your body (capsule + legs) and its animation |
| `bazooka.ts` | The rocket launcher, rockets, explosions, smoke |
| `levels.ts` | **The levels** (one per mechanic + a final run). Easiest place to add or change a level |
| `level.ts` | The tools the levels are built with (platforms, walls, slide bars...) |
| `tutorial.ts` | The how-to signs beside each new obstacle |
| `menu.ts` | Start / pause menu, level list, Controls screen |
| `bindings.ts` | Which key does what (players can change them in the menu) |
| `landing.ts` | The ring that shows where you'll land |
| `abilities.ts` | Works out how far the player can jump, so the level's gaps always fit |
| `race.ts` | Checkpoints, timer, best time |
| `furniture.ts` | The chairs and table (physics objects you can blast) |
| `hud.ts` | Everything on screen: timer, speed, messages, settings |
| `input.ts` | Keyboard and mouse (and combines touch + controller input) |
| `touch.ts` | On-screen joystick and buttons for phones and tablets |
| `gamepad.ts` | Game controller support (Xbox, PlayStation...) |
| `platform.ts` | Works out the device (Android, iPhone, desktop) |
| `audio.ts` | Sound effects (made in code, no sound files) |
| `scene.ts` | Renderer, lights, sky, ground |
| `selftest.ts` | The robot tests |
| `style.css` | How the on-screen text and panels look |

`index.html` holds the on-screen panels, and `public/chair-table.glb` is the
furniture model. `legacy/index-single-file.html` is the old one-file version,
kept for reference.

## Two ideas worth knowing

- **Fixed time step**: the game logic runs exactly 120 times per second, no
  matter how fast your computer draws frames (`game.ts`, `step()`). That makes
  movement smooth and identical on every computer.
- **The level adapts**: gaps are computed from the player's abilities
  (`abilities.ts`), so if you make the player jump higher, the course
  stretches to match. Run `npm run selftest` afterwards to check it's still
  beatable.
