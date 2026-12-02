# Changelog

All notable changes to Parkour Range are listed here, newest first.
Version numbers follow `major.minor.patch` (see the README).

## [Unreleased]

## [1.0.3] - 2026-12-02

The biggest update yet: four new worlds (40 new levels, 55 in all), enemies, a level editor,
new graphics and music. (There is no 1.0.2: this follows straight on from 1.0.1.)

### Added
- **World 5: Indoors** (5-1 to 5-10): Entry, Wall Runs, Vent Crawl, Rocket Lab, Spike Works, Security,
  The Hunt, Ductwork, Demolition and Lockdown. Doom-style levels built from rooms on several floors:
  - **No platforms**: real floors, walls and ceilings. Climb between floors with jumps, wall runs, jump pads
    and rocket jumps.
  - **Spikes** on the floor, **spike traps** that pop up and down, and **spiked walls** scattered at random,
    so you can't just wall-run your way through the whole level.
  - **Low vents and ducts** to slide under, **cracked walls** to blast open, and **switches** to shoot that open gates.
  - **Rocket jumps work anywhere** indoors.
  - **Another way**: most levels have a second route (a sniper alley, a maintenance shaft, a corridor of
    mines, a hole you blast in the floor...), so the way through isn't always the same.
  - Big checkpoint pads (3 by 3 tiles), with "CHECKPOINT 2 / 6" under the timer.
- **Enemies**:
  - **Turrets** on the walls that wake when they see you and fire glowing shots.
  - **Heavy turrets** that fire bursts of three and take two rockets.
  - **Snipers** that put a red laser on you before they fire a fast shot.
  - **Drones** that patrol, **saws** that slide back and forth, and **chasers** that roll after you.
  - **Mines** that go off a moment after you get close.
  - Shoot them with the bazooka. Each has its own model: wall plates, spinning rotors, glowing cores.
- **Level editor** (main menu → Level editor): paint walls, floors, spikes, traps, vents, pads, enemies and
  more on a grid. Raise floors with the height brush, add signs, undo and redo. A route checker tells you
  whether your level can be finished (and shows the way). Play-test it, save it to **My levels**, export it
  to a file to share, import a friend's, or open one of the game's own levels to change it.
- **A new look indoors**: metal wall panels, diamond-plate floors, hazard stripes along the ledges, and
  ceiling lamps that light pools on the floor, with darker, gloomier corners between them.
- **Six new songs** for the indoor world: Low Light, Sublevel, Neon Vents, Iron Lungs, Afterhours and Containment.
- **A new player look**: a helmet with a visor, a chest plate, a backpack, shoulder pads and boots
  (see it in third person: press V).
- **The death message says what got you**: Fell off!, Spiked!, Shot!, Caught!, Sliced!, Zapped! or Boom!,
  with a new death sound.
- **Stronger winds**: crosswinds (World 3) push harder.
- **55 levels in five worlds** (the menu groups them; levels are numbered like "2-3").
  - **World 1** (1-1 to 1-15): the original levels. "Final Run" is now called **Grand Tour**.
  - **World 2: Clockwork** (2-1 to 2-10): moving platforms, lifts, cracked floors that fall,
    blinking blocks and lasers (jump the low ones, slide under the high ones, time the sweeping ones).
  - **World 3: Gadgets** (3-1 to 3-10): jump pads, speed strips, grind rails, crosswinds
    (some in gusts) and updrafts that carry you up.
  - **World 4: Demolition Works** (4-1 to 4-10): shoot targets to open gates and raise bridges
    (some only stay up for a few seconds), push crates to climb on them, and blast crane crates
    out over gaps to use as stepping stones.
  - **World 5: Indoors** (5-1 to 5-10): see above.
- **Hard mode checkpoints**: gold-edged platforms in long levels. Fall and you go back to the last one you reached.
- **New graphics**: glowing edges, lasers and pads (bloom), metal panel floors, dark hulls under the
  platforms, reflections that match each level's sky, a soft vignette, dust when you land, sparks
  on rails and speed lines when you go really fast.
- A **Graphics** setting (0 = fast, 1 = high). Phones start on fast. If the game can't keep up,
  it lowers its resolution a little by itself (and goes back up when it can).
- Each world has its own colours (steel and cyan, brass and violet, light steel and pink, rust and red)
  and its own scenery far away: giant turning gears, wind turbines, construction cranes and smokestacks.
  A sea of clouds now drifts far below every level, and a beam of light marks the finish.
- Textures: metal floor panels, cracks on cracked floors, hazard stripes on gates, wooden crates.
- **More music**: songs made in code. Each world has two that take turns between levels, the expert
  levels have a faster one, and the very last level has its own finale.
- **Unlock frame rate** setting: the game draws as fast as it can (less input lag; uses more power).
- **Potato** graphics (Settings → Graphics 0): no shadows, fewer pixels, no far scenery, clouds or
  particles, for very weak computers and phones.
- **Two-way switches** (Drawbridge, Trick Shot, Works Tower): red raises red but lowers blue, and blue
  the other way round. Cross before you flip the other one!
- Rockets fall in an arc, with a dotted line showing where they'll land.
- Crates run on visible tracks, with lights showing which way they'll slide.
- Each outdoor world takes turns between three songs, plus two fast ones for expert levels; the indoor
  world takes turns between its six.
- **Platform counter** under the timer ("PLATFORM 5 / 14"), and a punny compliment when you skip a
  platform ("Hop-tastic!", "Un-be-leap-able!", "Plat-FORGET-about-it!"...). The finish shows how many you skipped.
- New sounds for pads, speed strips, rails, targets, gates and crates.

### Changed
- **Faster drawing**: about 2.5 times faster on High and on fast mode. Glow is worked out at a quarter of
  the pixels, edges are smoothed with FXAA instead of costly multisampling, the colour grade is merged into
  the final pass, the cloud sea reads a ready-made texture, clouds have their lighting worked out once per
  level, unused particles aren't drawn, the sky is only drawn where nothing covers it, and fast mode uses
  simpler materials and redraws shadows every other frame.
- Much stronger wind and updrafts (and higher updraft climbs).
- Skip compliments only for a real, long jump over ordinary platforms (no more random ones after a
  respawn or on moving platforms).
- Tutorial signs are bigger and stand off to the side about 6 m ahead of you, facing you.
- Faster game logic: the physics engine sleeps when the furniture has settled, and the aim arc is
  only worked out again when you move or turn.
- Longer slides: hold slide to keep sliding for up to 1.6 s; let go to stand up.
- **Rocket jumps only work from a platform before an orange edge** (outdoor levels; indoors they work anywhere). Everywhere else the bazooka still
  fires (for targets, walls and crates) but no longer launches you, so it can't skip the other sections.
  The air-shot dots under the crosshair turn grey where rocket jumps are off.
- Crane crates hang higher (you can see them), have a bullseye, and any hit sends them all the way out.
- Floor crates are easier to push (you don't have to walk into them dead straight).
- World 1's easier levels have a harder end in Hard mode (a slide jump in Slide, level wall runs in
  Wall Run and Wall Mix, more lasers in Laser Grid).
- The overview camera now fits the whole level. Levels with a dark sky draw their platforms lighter.

- After you die, enemies wait a moment: nothing attacks while you're still standing where you were put
  back (up to 6 s, to look around), or for a second after you set off. A lit mine goes out.
- Third-person camera: it never goes inside a wall, floor or ceiling now. Squeezed right up to your head,
  it shows first person for that moment.
- Wall runs pull you onto the wall with a quick glide, instead of a jump of most of a metre in one frame.
- Indoor levels draw fast: walls, floors and ceilings are merged into a few big pieces with their lighting
  built in, all the spikes are drawn in one go, and enemy shots reuse their models. Each indoor level is
  only built the first time you play it.
- A death is dealt with at the end of the game's step, once everything has moved, and an error in one frame
  is logged instead of stopping the game.
- Just after you're put back, nothing can hurt you for a moment (falling off still counts).

### Fixed
- The third-person camera could go into walls, and up through a ceiling, showing the level from outside.
- Starting a wall run snapped you onto the wall (most of a metre in one frame), which looked like clipping.
- Siege (Easy): falling put you back past an unbroken wall.
- Moving Parts (Easy): the sideways platforms moved faster than in Hard.

## [1.0.1] - 2026-11-28

### Added
- **Phones and tablets (Android, iPhone, iPad):** on-screen touch controls.
  - A joystick appears wherever your left thumb lands; push it all the way to sprint.
  - Drag on the right half of the screen to look around.
  - Buttons for JUMP, FIRE, SLIDE, TURN, VIEW and pause. You can keep aiming while holding JUMP or FIRE.
  - The game goes fullscreen and asks you to turn the phone sideways.
  - Add `?touch` to the address to try the touch controls on any device.
- **Game controllers (Xbox, PlayStation and most others):**
  left stick moves, right stick looks, A jump, B slide, RT/RB fire, LB or L3 sprint,
  X turn around, Y first/third person, Start pause, Back restart.
  Explosions near you make the controller rumble.
- Signs, hints and level intros name the controls you're actually using
  (keys, controller buttons or touch buttons), and switch when you change.
- **Android app** (`.apk`): fullscreen and sideways, with the touch controls and the game's own icon.
- Mac, Linux and Android versions are now built automatically for every GitHub Release.
- Self-tests for device detection, controller play and touch play (518 tests in all).

### Changed
- Phones and tablets use lighter graphics (lower resolution, smaller shadows) so the game runs smoothly.
- GitHub Actions updated to their current versions (they had been running on the outdated Node 20).
- The desktop build workflow now runs when a release is published, instead of on every pushed tag.
  It only builds Mac and Linux, so the Windows `.exe` you upload stays as it is.

## [1.0.0] - 2026-11-28

First release.

### Added
- First-person parkour game in the browser: sprint, slide, wall-run, wall-jump and rocket-jump with a bazooka.
- 15 levels: one per mechanic (First Steps, Run & Jump, Slide, Wall Run, Wall Jumps, Parkour Flow,
  Wall Mix, Bazooka, Demolition, Rocket Ascent) and five longer challenges (Final Run,
  Skyline Sprint, Wall Gauntlet, Siege, Ultimate).
- Easy and Hard difficulty, a timer with best times, checkpoints, and tutorial signs beside each new obstacle.
- Physics furniture and cracked walls you can blast apart.
- Rebindable keys, first/third-person view, and a landing ring that shows where you'll land.
- Desktop app for Windows, macOS and Linux (Electron), with F11 fullscreen.
- Playable online at https://adamahmed2011.github.io/parkour-range/

### Fixed
- Explosions sometimes used the wrong position for wall damage and camera shake.

[Unreleased]: https://github.com/AdamAhmed2011/parkour-range/compare/v1.0.3...HEAD
[1.0.3]: https://github.com/AdamAhmed2011/parkour-range/compare/v1.0.1...v1.0.3
[1.0.1]: https://github.com/AdamAhmed2011/parkour-range/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/AdamAhmed2011/parkour-range/releases/tag/v1.0.0
