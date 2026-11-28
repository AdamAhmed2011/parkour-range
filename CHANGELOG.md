# Changelog

All notable changes to Parkour Range are listed here, newest first.
Version numbers follow `major.minor.patch` (see the README).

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

[1.0.1]: https://github.com/AdamAhmed2011/parkour-range/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/AdamAhmed2011/parkour-range/releases/tag/v1.0.0
