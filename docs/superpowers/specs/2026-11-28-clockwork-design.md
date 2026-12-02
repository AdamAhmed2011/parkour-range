# Clockwork chapter — design

## Intent and why

Parkour Range has 15 levels, and they all ask the same question: can you do
the seven moves (run-jump, double-jump climb, slide, wall run, wall jump,
bazooka rocket jump, breakable walls) across tighter gaps? The player finds it
repetitive: the mechanics are all the same and difficulty only means "smaller
gaps". The fix is new *kinds* of challenge, split across three directions
(timing, new moves, thinking), each in its own levels. This document covers
the first of those: **Clockwork — the timing chapter**, added as new levels
after the current 15. The world starts to move: you have to go at the right
moment, not just far enough.

Later, separate rounds (not this one): Gadgets (jump pads, speed strips, grind
rails, wind), Demolition Works (targets/gates, crates, cracked floors), a mixed
finale, and the grappling hook (explicitly postponed by the player).

## Goals

- Four new timing mechanics:
  1. **Moving platforms** — slide back and forth (along the route, sideways)
     or ride up and down (lifts). Standing on one carries you with it.
  2. **Crumbling floors** — start shaking when you first touch them, then
     fall away a moment later. Keep moving.
  3. **Blinking blocks** — appear and disappear in a steady rhythm, with a
     visible warning flicker before they vanish.
  4. **Lasers** — glowing beams across the path: fixed ones you jump over or
     slide under, and sweeping ones (moving up/down or side to side) you time.
     Touching a laser counts as falling off.
- **Eight new levels, 16–23** (player asked for more than the first five),
  appended after "Ultimate":
  - 16 *Moving Parts* — moving platforms (sideways and along the route)
  - 17 *Lift Off* — lifts (up/down platforms) and climbing with them
  - 18 *Crumble* — runs of crumbling floors, including a wall run off one
  - 19 *Blink* — blinking-block rhythm sections
  - 20 *Laser Grid* — fixed lasers: jump over / slide under
  - 21 *Sweepers* — sweeping lasers together with moving platforms
  - 22 *Rush Hour* — crumbling floors, blinking blocks and moving platforms
    mixed with wall runs and the bazooka
  - 23 *Clockwork Tower* — all four timing mechanics and the earlier moves
  The first time a mechanic appears it gets a how-to sign (like the existing
  tutorial signs) and an easy first example.
- Works in **Easy and Hard**, with Easy slower and more forgiving (below).
- Works with keyboard, controller and touch (no new controls needed).
- **Robot-tested** like the existing levels: a careful robot clears every
  section in both modes, a clumsy-beginner robot gets through Easy sections
  most of the time, and every timing section is shown not to be skippable by
  ignoring the timing.

## Non-goals (this round)

- Gadgets, puzzle mechanics, the mixed finale, the grappling hook.
- Changing the existing 15 levels.
- Physics-engine-driven moving objects (see Approaches).

## Anti-goals (failure even if it "works")

- **Waiting rooms**: levels where you mostly stand still waiting for the
  right moment. No single wait should need to be longer than about 2 s;
  cycles are short enough that keeping moving is usually right.
- **Unfair hits**: a laser or vanishing block that catches you without
  warning. Everything that can hurt or disappear is clearly visible and
  telegraphs what it's about to do (blink warning, crumble shake, lasers
  glow bright).
- **Different on different computers**: timing must be identical at any
  frame rate and on every run, so it can be learned and tested.

## Constraints

- Movement runs on a fixed 120-steps-per-second simulation with the player
  colliding against axis-aligned boxes (`collision.ts`, `player.ts`). Moving
  things must work through that box list.
- Levels are built from parts by `LevelBuilder` (`level.ts`) and listed in
  `levels.ts`; gap sizes come from the player's abilities and the difficulty
  (`abilities.ts`, `difficulty.ts`, `makeGaps`).
- Draw calls are low today (~17); a few dozen extra moving meshes is fine.
  Must stay smooth on phones (`PLATFORM.mobile` lowers quality).
- The self-test (`selftest.ts`, `npm run selftest`) drives the real game
  with scripted input and must keep passing.
- Falling off: Easy puts you back on the last platform you stood on, Hard
  restarts the level. Lasers follow the same rule.

## Approaches considered

1. **Clockwork objects on a timer (chosen).** Every moving / changing thing
   is a pure function of a level clock: where a platform is at time *t*,
   whether a block is on, the laser's position. Each simulation step updates
   their collision boxes in place. A platform you stand on carries you by its
   movement that step. Predictable, learnable, deterministic for tests,
   resets cleanly on restart. Fits the existing collision code.
2. **Physics engine moves things.** Real physics objects that bounce and
   tumble. Rejected: platforms would wobble and differ run to run — bad for a
   timing challenge and makes tests flaky.
3. **Rebuild the player on the physics engine.** Rejected: throws away all
   the tuned movement.

## Decided

- Approach 1, timer-driven clockwork objects.
- Clockwork is its own chapter of levels after the current 15.
- Easy vs Hard: in Easy the level clock runs slower (my proposal: 0.75×),
  crumbling floors wait longer before falling, blinking blocks stay on
  longer, lasers are slower; laser hits put you back on the last solid
  platform. Hard uses full speed and restarts the level.
- *My call:* clocks restart when the level restarts (and on an Easy respawn
  the objects keep running, so you rejoin the rhythm).
- **Difficulty — a combo (player's choice):** each of levels 16–22 starts
  with normal gaps for the mode while it teaches its mechanic, then ends
  with an expert stretch whose gaps are tightened like levels 12–15
  (`extra` ≈ 0.2). Level 23, Clockwork Tower, uses expert gaps throughout.
  So gaps can differ section by section inside one level.
- Beginner robot bar in Easy: 4 of 5 clumsy attempts on normal-gap
  sections, 3 of 5 on expert-gap sections (same rule as the existing expert
  levels, applied per section).
- *My call:* blinking blocks are NOT locked to the music. They keep a steady
  rhythm on the level clock. In Easy they blink at the same speed but stay
  on longer; the Easy slowdown applies to moving platforms and lasers only.
  (Locking to the audio would tie the music to the level clock and break
  run-to-run determinism; not worth it.)
- *My call:* a crumbled floor stays gone until the level restarts; in Easy,
  if the last platform you stood on has crumbled, you go back to the last
  one still standing.

## Left to the builder

- Exact speeds, distances, cycle times and warning lengths (tune with the
  robot tests and the anti-goals).
- How the robot plays timing sections (wait-and-go logic per mechanic).
- Visuals and sounds for each mechanic (moving-platform trim colour, crumble
  shake and falling chunks, blink flicker, laser glow and hum).
- Exact layouts of levels 16–23, and each level's time of day.
