# How Parkour Range is built

This explains the big parts of the code and how they fit together. For how to
install, run and package the game, see [README.md](README.md). Every file in
`src/` also starts with a short comment saying what it does; this page is the
map that connects them.

## JavaScript / TypeScript for programmers

If you know another language (Python, Java, C#, C++...) but not JS/TS, this
is the minimum you need to read the code. `src/game.ts` and `src/main.ts`
have `[JS]` / `[TS]` comments explaining each of these where they first appear.

**JavaScript** is what browsers run. **TypeScript** is JavaScript plus type
annotations. `tsc` (`npm run typecheck`) checks the types and then strips
them, so they never change how the program behaves.

| You see | It means |
|---|---|
| `const x = 1` / `let y = 2` | variable that can't / can be reassigned |
| `x: number`, `f(a: string): void` | type annotations (TS only). `void` = returns nothing |
| `number` | the only number type: a 64-bit float for ints and decimals alike |
| `Box[]` | array (growable list) of `Box` |
| `'play' \| 'orbit'` | a type that allows only those exact strings (like an enum) |
| `Player \| null` | "a Player, or nothing" |
| `{ x: 1, y: 2 }` | object literal: a bundle of named values (like a dict / struct) |
| `(a, b) => a + b` | arrow function (lambda). Functions are values: they can be stored and passed around |
| `obj.onFall = () => {...}` | a **callback**: "call this function when that happens" |
| `===`, `!==` | equal / not equal. Always use these, never `==`, which converts types |
| `a ?? b` | `a`, unless it's `null`/`undefined`, then `b` |
| `a?.b` / `f?.()` | read `b` / call `f` only if it exists; otherwise just `undefined` |
| `x!` | (TS) "I promise this isn't null" |
| `field!: Type` | (TS) "this field gets set later, not in the constructor" |
| `x as T` | (TS) cast: treat `x` as type `T`. No effect when the code runs |
| `` `Time ${t}` `` | template string, like a Python f-string |
| `[...a, ...b]` | spread: a new array with everything from `a` then `b` |
| `const { a, b } = obj` | destructuring: `const a = obj.a, b = obj.b` |
| `list.map / filter / find` | transform each item / keep matching items / first match |
| `if (x)` | true unless `x` is `false`, `0`, `''`, `null`, `undefined` or `NaN` ("falsy") |
| `get paused() {...}` | getter: used like a field, runs code when read |
| `readonly`, `private` | (TS) can't be reassigned / only usable inside the class |
| `import { A } from './a'` | use `A`, which `src/a.ts` marked with `export` |

**The browser calls you; you don't loop.** A web page must never run an
endless `while (true)` loop, because the page would freeze. Instead you hand the
browser functions to call later:

- `renderer.setAnimationLoop(fn)`: call `fn` before every screen refresh (the game loop)
- `element.addEventListener('click', fn)`: call `fn` on every click
- `setTimeout(fn, 1200)`: call `fn` once, 1.2 seconds from now
- **Promises** (`.then(fn)`): call `fn` when something slow finishes, such as a download

A function given this way still sees the variables around where it was written,
even when it runs much later. This is called a **closure**.

**Browser things used in the code:** `document` is the web page (its HTML
elements, found with `document.getElementById('id')`); `localStorage` is a
small key → text store that survives closing the browser; `console.log` and
`console.error` print to the developer console (press F12).

## The big picture

```
index.html ──► main.ts ──► Game (game.ts)
                              │
     ┌────────────┬───────────┼──────────────┬──────────────┐
  WORLD        PLAYER       LEVEL         WEAPON           SCREEN
  scene.ts     player.ts    level.ts      bazooka.ts       hud.ts
  atmosphere   cameraRig    levels.ts     furniture.ts     menu.ts
               avatar.ts    clockwork.ts  breakable.ts     tutorial.ts
               landing.ts   race.ts                        audio / music
               collision.ts abilities.ts
                                          INPUT: input.ts, bindings.ts,
  SETTINGS: config.ts, difficulty.ts,           touch.ts, gamepad.ts
            platform.ts
```

`main.ts` only creates a `Game` and starts it. **`game.ts` is the hub**: it
owns one of every part, passes data between them, and runs the loop. The
other files mostly don't import each other; they expose methods and callbacks
(`onExplode`, `onFall`, `onFinish`...) that `Game` connects.

## 1. The game loop (`game.ts`)

The loop is split in two so the game plays the same on a 30 Hz laptop and a
240 Hz monitor:

| Part | How often | What it does |
|---|---|---|
| `step(dt)` | exactly **120 times per second** of game time (`SIM.fixedStep`) | all the rules: moving platforms, the player, firing, rockets, physics, timer |
| `render(dt)` | once per screen frame | camera, animations, effects, HUD text, drawing |

`advance()` keeps a "time bank" (`acc`). Each frame adds the real time that
passed and runs `step()` as many times as fit. Because the player's position
is only updated in steps, `render()` draws it **between** the last two steps
(`prevPos` → `pos`), so movement looks smooth at any frame rate.

The fixed step also makes the game **deterministic**: the same inputs give the
same result every time. The self-test depends on this.

`Game` also handles modes (`play` vs the `orbit` overview camera), pausing,
the menu flow (start → play → level complete → next level), and saving the
last level and difficulty in `localStorage`.

## 2. Movement and collision (`player.ts`, `collision.ts`, `cameraRig.ts`)

The player does **not** use the physics engine. Real physics is good for
tumbling chairs but bad for tight parkour controls, so movement is hand-written:

- The player is a **capsule** (a standing cylinder with round ends).
- The level is a list of **boxes** that are never rotated (AABBs, `collision.ts`).
- Each step, `Player.update()` works out the velocity from your input, moves
  the capsule, and pushes it back out of any box it overlaps, first sideways
  (`resolveHorizontal`) and then up and down (`resolveVertical`, which also
  decides whether you're standing on something).

`player.ts` contains every move as its own small function: `groundMove`,
`airMove`, `slideMove`, `updateJump` (with "coyote time", meaning you can
still jump just after leaving an edge, and "jump buffering", meaning a press
just before landing still counts), and `updateWallRun` / `probeWall` (looks
sideways for a wall to run along).

`cameraRig.ts` stores the look direction as two angles (yaw = left/right,
pitch = up/down) and rebuilds the camera from them each frame. It also adds
head bob, field-of-view changes with speed, the wall-run tilt and screen shake.
`avatar.ts` animates the visible body and legs; `landing.ts` predicts where
you'll land and draws the ring.

All the numbers behind the feel (speeds, gravity, jump power) are in
**`config.ts`**, in one place.

## 3. Levels (`level.ts`, `levels.ts`, `abilities.ts`, `clockwork.ts`)

**`levels.ts` is the level list**: each level is a short script, for example:

```ts
L.start(0, 0, 0, 6, 6);        // start pad
L.place(gap, 0, 4, 4);         // next platform, `gap` metres ahead
L.turn(1);                     // turn right
L.wallRun(-1, gap, 1, 4, 4);   // a wall to run along over a gap
```

**`level.ts` is the toolbox** those scripts use. A "cursor" walks forward
through the level and places each platform exactly `gap` metres past the last
one. `buildLevel()` runs a level's script and returns a `Level`: its
platforms, collision boxes, segments (one per obstacle), the finish, the
cracked walls and the moving parts.

The gaps are **calculated, not hand-typed**. `abilities.ts` replays the
player's own gravity rules to work out how far a jump, wall run or rocket
jump really goes, and `makeGaps()` sizes each gap from that, scaled by the
difficulty. If you change jump power in `config.ts`, the levels adjust so
they stay possible.

For speed, all boxes of the same material are merged into **one mesh**, so a
whole level is drawn in a handful of draw calls.

**`clockwork.ts`** runs everything that moves on a timer: sliding platforms
and lifts, floors that crumble after you land, blocks that blink on and off,
and lasers. Their positions come from the level's own clock, never the real
clock, so they line up the same on every run. They move their collision boxes
**in place**, so the player's normal collision code just sees the boxes move.

**`race.ts`** keeps the timer. It starts when you leave the start pad, notices
the finish platform, saves best times, and calls `onFall` when you drop below
the level.

**Indoor levels (World 5) are tile maps** instead of scripts. `maps.ts` draws
each one as rows of letters (`#` wall, `.` floor, `^` spikes, `t` turret...),
and `tilemap.ts` turns a map into the same kind of `Level`: merged walls, floors
and ceilings, spikes, traps and enemies (`enemies.ts`), with the start,
checkpoints and finish as its "platforms", so the timer and respawning work
unchanged. `route.ts` searches a map for a way from start to finish (the level
editor, `editor.ts`, uses it too), and `maprobot.ts` plays that route in the
self-test.

## 4. The bazooka and physics (`bazooka.ts`, `furniture.ts`, `breakable.ts`, `scene.ts`)

`scene.ts` creates the three.js renderer, camera and lights, plus a
**cannon-es** physics world. The physics world is only used for things that
should tumble: the chairs and table, and rocket hit tests.

`bazooka.ts`: `fire()` launches a rocket from the camera along the crosshair;
`step()` moves rockets and checks for hits; `explode()` pushes the player away
from the blast. Shooting the ground under you makes you fly up: a
**rocket jump**. In the air you only get a few boosts (`BAZOOKA.airBoosts`); they refill
when you land or catch a wall.
`game.ts` queues button presses during the cooldown, so a quick double-tap
isn't lost.

`furniture.ts` loads `public/chair-table.glb`, gives each piece a physics
body, and copies the physics positions back onto the 3D models each step.
`breakable.ts` makes the cracked brick walls that a nearby blast smashes into
debris.

## 5. Look and sound (`atmosphere.ts`, `audio.ts`, `music.ts`)

None of this affects gameplay.

- `atmosphere.ts`: sky gradient, sun or moon, stars, drifting clouds, floating
  islands, birds and light specks, with a different time of day per level
  (`THEMES`). Each kind of object is one merged or instanced mesh, to keep it fast.
- `audio.ts`: every sound effect is generated from noise and tones with the
  Web Audio API, so there are no sound files.
- `music.ts`: a tiny sequencer that writes the background music in code
  (150 BPM, A minor), scheduling notes slightly ahead so the beat stays steady
  even if the game stutters.

## 6. Input (`input.ts`, `bindings.ts`, `touch.ts`, `gamepad.ts`, `platform.ts`)

Everything is turned into **actions** (`'jump'`, `'fire'`, `'slide'`...) so
the game never checks for a specific key.

- `bindings.ts`: which keys and buttons trigger each action. Players can
  rebind them in the menu, and the choices are saved.
- `input.ts`: keyboard, mouse and pointer lock. It answers questions like
  `isHeld('sprint')` and `takePress('fire')`.
- `touch.ts`: on-screen joystick and buttons for phones and tablets.
- `gamepad.ts`: Xbox, PlayStation and other controllers, including rumble.
- `platform.ts`: detects the device (touch, Android, phone) so the game can
  show touch controls and use lighter graphics.

Signs and hints always show the controls you're currently using: `input.label(action)`
gives the right key, button or touch label.

## 7. Screens (`hud.ts`, `menu.ts`, `tutorial.ts`, `style.css`)

The 3D view is a canvas; everything on top of it is ordinary HTML.

- `hud.ts`: crosshair, cooldown, speed, timer, messages, the settings sliders
  and the debug panel. It only rewrites text when it changes, because
  touching the page every frame is slow.
- `menu.ts`: start/pause menu, the level list, the Easy/Hard switch and the
  Controls screen.
- `tutorial.ts`: a sign beside the first obstacle of each kind, plus an
  on-screen tip when you reach it.

## 8. Difficulty (`difficulty.ts`)

Easy and Hard use the **same levels**. A difficulty changes:

1. how levels are built: gap and platform sizes (read by `level.ts`), and how
   fast the clockwork runs;
2. some movement and bazooka settings, written into `config.ts` by
   `applyDifficulty()` before each level is built.

Easy also turns on automatic sprinting, the landing ring, and respawning on
the last platform instead of restarting the level.

## 9. The self-test (`selftest.ts`, `scripts/selftest.mjs`)

Opening the game with `?selftest` runs a **robot player** instead of the
normal loop. It sets `game.botInput` and calls `game.step()` directly, so it
plays through the real game code. It measures jumps, fires the bazooka, and
attempts every section of every level, printing PASS or FAIL for each.

`npm run selftest` does the same in a hidden Edge/Chrome window (through the
DevTools protocol) and prints the results in the terminal. Run it after
changing movement numbers or levels, to check every jump is still possible.

## 10. Other platforms (`electron/`, `android/`, `.github/workflows/`)

The game code is the same everywhere; only the wrapper differs.

- `electron/main.cjs`: opens a desktop window and loads the built game.
- `android/` + `capacitor.config.json`: the Android app (Capacitor wraps the
  built game in a WebView).
- `.github/workflows/deploy.yml`: builds the game and publishes it to GitHub
  Pages on every push to `main`.
- `.github/workflows/desktop.yml`: builds the Mac, Linux and Android
  versions when you publish a release.

`legacy/index-single-file.html` is the original one-file version of the game,
kept for reference. The current game doesn't use it.
