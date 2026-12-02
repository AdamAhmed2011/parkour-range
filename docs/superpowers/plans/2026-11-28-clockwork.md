# Clockwork Chapter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add four timer-driven mechanics (moving platforms/lifts, crumbling floors, blinking blocks, lasers) and eight new levels (16–23) that use them.

**Architecture:** A new `Clockwork` object per level owns every moving/changing thing. Each one's state is a pure function of the level clock `t` (plus "when was I first touched" for crumbles). Every fixed step it mutates its collision `Box` objects in place. Those same objects sit in `level.boxes`, so player collision needs no changes. It also carries a standing player along and reports laser hits. Gaps come from `makeGaps`. A level gets normal gaps `G` and expert gaps `E`, and `L.expert()` marks the following segments as expert.

**Tech Stack:** TypeScript 5.9 (strict), three 0.180, Vite 7. Tests are the in-game self-test (`src/selftest.ts`), run headless by `node scripts/selftest.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-28-clockwork-design.md`

## Global Constraints

- Fixed simulation step `SIM.fixedStep` (1/120 s). All clockwork state derives from the level clock, advanced only in `Game.step`, never from wall time.
- Easy: moving platforms and lasers run at 0.75× clock speed. Blinking blocks keep their period but stay on longer. Crumbles wait longer. A laser hit puts you back on the last solid platform. Hard: full speed, and a laser hit restarts the level.
- Restarting resets the clock and restores crumbled floors. An Easy respawn does not reset the clock.
- No single required wait may exceed about 2 s. Every cycle period is ≤ 4 s, so the worst wait is ≤ about 2 s at Easy speed.
- Everything that can hurt or vanish telegraphs it: blink flicker ≥ 0.4 s before turning off, crumble shake for its whole delay, lasers emissive and bright.
- Levels 16–22 use normal gaps first and an expert stretch last (`extra` 0.2). Level 23 is all expert.
- Beginner robot bar (Easy): 4 of 5 on normal segments, 3 of 5 on expert segments or expert levels.
- Existing 15 levels are unchanged. The suite must stay fully green (currently 518/518).
- No git commits: the user handles commits in this repo. Each task ends with a type-check and a self-test run instead.

## Review Focus

1. **Standing on a platform moving down or sideways at speed**: the player must stay glued to it and not be grounded-flickering or drop through. Test: "carried by moving platform" in Task 1.
2. **Being squashed or pushed by a lift rising into you from the side or above**: the player must be pushed out, never stuck inside. Test: "lift pushes, never traps" in Task 1.
3. **An Easy respawn while the last platform is crumbled, blinking off or moving**: you must land on something solid. Test: "Easy respawn skips crumbled/blink platforms" in Task 3.
4. **Pausing (menu open) mid-cycle**: the clock must not advance while paused. It lives in `Game.step`, which already doesn't run when paused. Test: "clock frozen while paused" in Task 3.
5. **Restart and level switching**: clocks reset, crumbles return, and no meshes or bodies are left behind. This is covered by the existing "switching levels leaves nothing behind" plus "restart resets clockwork" in Task 3.

---

## File Structure

- **Create `src/clockwork.ts`**: mover definitions, the `Clockwork` class (state, step, carry, laser hits, meshes, reset, dispose).
- **Modify `src/level.ts`**:
  - new segment types and Segment fields;
  - LevelBuilder methods `moving`, `crumble`, `blink`, `laser`, `expert`;
  - `Platform` gets `mover?`;
  - `buildLevel` creates the Clockwork and passes `E` to `build`;
  - `Level.clockwork`.
- **Modify `src/difficulty.ts`**: `clock` settings per mode.
- **Modify `src/game.ts`**: step clockwork, laser hit means a fall, restart and respawn rules.
- **Modify `src/race.ts`**: nothing structural; `standingOn` already reads live platform fields.
- **Modify `src/tutorial.ts`**: tips for the new segment types.
- **Modify `src/levels.ts`**: levels 16–23.
- **Modify `src/atmosphere.ts`**: 8 more themes.
- **Modify `src/audio.ts`**: `zap()` and `blinkTick()`.
- **Modify `src/selftest.ts`**:
  - unit checks for clockwork;
  - robot behaviour for the new segment types;
  - can't-skip rules;
  - expert per-segment bar.

---

### Task 1: Clockwork core (movers, carrying, lasers)

**Files:**
- Create: `src/clockwork.ts`
- Modify: `src/difficulty.ts` (add `clock`)
- Test: `src/selftest.ts` (new block "clockwork core", before `// landing ring predicts where a jump lands`)

**Interfaces:**
- Consumes: `Box`, `boxFromCentre` (collision.ts); `Player` (`pos`, `grounded`, `height`, `vel`); `Difficulty`.
- Produces:
  ```ts
  export type Axis = 'side' | 'along' | 'up';
  export interface MoveDef  { kind: 'move';    box: Box; size: [number, number, number]; centre: [number, number, number]; dir: [number, number, number]; dist: number; period: number; phase: number; platform?: Platform }
  export interface CrumbleDef { kind: 'crumble'; box: Box; size; centre; platform?: Platform }
  export interface BlinkDef { kind: 'blink';   box: Box; size; centre; period: number; on: number /* fraction 0..1 */; phase: number; platform?: Platform }
  export interface LaserDef { kind: 'laser';   size; centre; dir: [number, number, number]; dist: number; period: number; phase: number }
  export type MoverDef = MoveDef | CrumbleDef | BlinkDef | LaserDef;
  export class Clockwork {
    constructor(scene: THREE.Scene, defs: MoverDef[], clock: Difficulty['clock']);
    time: number;                                // level clock (s, already speed-scaled)
    reset(): void;                               // t = 0, crumbles back, boxes to t=0 state
    step(dt: number, player: Player): { laserHit: boolean };  // call BEFORE player.update
    offsetAt(def: MoveDef | LaserDef, t: number): number;     // signed offset (m) along dir at clock time t
    isOn(def: BlinkDef, t: number): boolean;
    solid(platform: Platform): boolean;          // false if crumbled or blinking off
    render(): void;                              // sync meshes (shake, flicker, positions)
    dispose(): void;
    readonly defs: MoverDef[];
  }
  ```
  `Difficulty.clock: { speed: number; crumbleDelay: number; blinkOnBonus: number }`. Easy: `{ speed: 0.75, crumbleDelay: 1.1, blinkOnBonus: 0.15 }`. Hard: `{ speed: 1, crumbleDelay: 0.6, blinkOnBonus: 0 }`.

Behaviour the code must have:
- **move**: `offset = dist/2 * sin(2π (t/period + phase))` (`t` is the speed-scaled clock). The box is recentred at `centre + dir*offset`. If `def.platform` is set, its `x, z, top, minX..maxZ` are updated the same way.
- **Carrying**: each step, before updating a move box, record whether the player is standing on it: `player.grounded`, `|player.pos.y - box.maxY| < 0.03`, and XZ overlap with `PLAYER.radius`. After the update, add the box's delta to `player.pos`.
- **Pushing**: if a box moved into the player's capsule (overlap after update), push the player out along the smallest-overlap axis.
- **crumble**: when first stood on, record `touched = time`. After `crumbleDelay` the box collapses to an empty box (`minX = maxX = minY = maxY = … = 1e6`), and `solid(platform)` becomes false. `reset()` restores it.
- **blink**: on when `frac(t/period + phase) < on + blinkOnBonus`. Blinking uses unscaled time (`rawTime`) so the period is the same in both modes. When off, the box is empty, as with a crumble.
- **laser**: never in `level.boxes`. A hit is when the player's AABB (`pos.x ± r`, `pos.y .. pos.y + player.height`, `pos.z ± r`) overlaps the laser's current box.

- [ ] **Step 1: Write the failing checks** in `selftest.ts` (a new block using a hand-built `Clockwork` with a test floor `Box` in `game.extraBoxes`):

```ts
// carried by moving platform: platform moves 4 m sideways over 2 s, player standing on it ends within 0.1 m of the same spot on it
check('carried by moving platform', Math.abs((player.pos.x - mv.box.minX) - offsetOnStart) < 0.1 && player.grounded, `drift ${drift.toFixed(3)} m`);
// lift up and down: rides a 3 m lift for a full period, never ungrounded for more than 2 steps
check('rides a lift up and down', ungroundedMax <= 2, `max ungrounded steps ${ungroundedMax}`);
// lift pushes, never traps: player standing beside a box that moves into them ends up outside it
check('lift pushes, never traps', !insideBox(player, mv.box), `inside after push: ${insideBox(player, mv.box)}`);
// crumble: stand on it -> gone after crumbleDelay (±1 step), reset() brings it back
check('crumbling floor falls then resets', goneAt >= delay - DT && goneAt <= delay + 2 * DT && backAfterReset, `gone after ${goneAt.toFixed(3)} s`);
// blink: on-fraction over 10 periods matches on+bonus within 2%
check('blinking block rhythm', Math.abs(onShare - (on + bonus)) < 0.02, `on ${(onShare * 100).toFixed(1)}%`);
// laser: standing in a fixed laser at knee height = hit; crouched-sliding under a laser at 1.2 m = no hit
check('laser hits standing, not sliding under', hitStanding && !hitSliding, `standing ${hitStanding}, sliding ${hitSliding}`);
// deterministic: two runs of 600 steps give identical box positions
check('clockwork is deterministic', sameBoxes, '600 steps twice');
// easy runs moving things at 0.75x
check('easy clock 0.75x', Math.abs(easyOffset - hardOffsetAt075) < 1e-9, '');
```

- [ ] **Step 2: Run** `npx tsc -p .` and expect errors (`Clockwork` is not defined).
- [ ] **Step 3: Implement** `src/clockwork.ts` and `Difficulty.clock` as specified. Each mover gets its own `THREE.Mesh`:
  - moving: violet trim;
  - crumble: cracked tan, shaking ±3 cm while timing out;
  - blink: cyan, opacity flicker in the last 0.4 s before off;
  - laser: thin red emissive box (0.08 m) with additive glow.
- [ ] **Step 4: Run** `npx tsc -p .` (clean), then `timeout 300 node scripts/selftest.mjs | grep -E "SELFTEST|^FAIL"`. Expect all pass (518 + 8).

---

### Task 2: Level builder parts + per-section expert gaps

**Files:**
- Modify: `src/level.ts`, `src/tutorial.ts`
- Test: `src/selftest.ts`

**Interfaces:**
- Consumes: Task 1 `MoverDef`, `Clockwork`.
- Produces:
  - `SegmentType` adds `'moving' | 'lift' | 'crumble' | 'blink' | 'laser'`.
  - `Segment` adds `expert?: boolean; mover?: MoverDef; lasers?: LaserDef[]`.
  - `Platform` adds `mover?: MoverDef`.
  - `LevelDef.build: (L: LevelBuilder, G: Gaps, E: Gaps) => void`. `E = makeGaps(diff, Math.max(def.extra ?? 0, 0.2))`.
  - `Level` adds `clockwork: Clockwork`.
  - LevelBuilder methods:
    ```ts
    expert(): void;   // all later segments get expert: true
    moving(gap: number, rise: number, w: number, d: number, m: { axis: 'side' | 'along'; dist: number; period: number; phase?: number }, o?: PlaceOptions): Platform;  // type 'moving'
    lift(gap: number, rise: number, w: number, d: number, m: { dist: number; period: number; phase?: number }, o?: PlaceOptions): Platform;  // type 'lift', moves 'up'; rise measured at its LOWEST point
    crumble(gap: number, rise: number, w: number, d: number, o?: PlaceOptions): Platform;   // type 'crumble'
    blink(gap: number, rise: number, w: number, d: number, b: { period: number; on: number; phase?: number }, o?: PlaceOptions): Platform;  // type 'blink'
    laser(at: number, l: { height: 'low' | 'high'; sweep?: { axis: 'up' | 'side'; dist: number; period: number; phase?: number } }): void;  // across the CURRENT platform, like slideBars; next place() gets type 'laser' and lasers[]
    ```
  - Low laser: centre 0.45 m above the top, so you jump it. High laser: centre 1.25 m, so you slide under it.

Rules:
- The mover platforms' slab and outline are not merged into the static geometry. They are added as a `MoverDef` with `platform` set. Its `box` object is pushed into `L.boxes`.
- Moving platform gaps are measured to the platform's centre position (offset 0).
- `dispose` also calls `clockwork.dispose()`.

- [ ] **Step 1: Write failing checks:**
```ts
// a scratch level with one of each part builds, its segments carry the right types and the expert flag
check('clockwork parts build', types.join() === 'moving,lift,crumble,blink,laser' && segs.at(-1)!.expert === true, types.join());
// mover boxes are the same objects as in level.boxes (collision sees them move)
check('mover boxes are live in level.boxes', game.level.clockwork.defs.filter(d => d.kind !== 'laser').every(d => game.level.boxes.includes((d as MoveDef).box)), '');
```
- [ ] **Step 2: Run** `npx tsc -p .` and expect FAIL.
- [ ] **Step 3: Implement** the methods above. Update every existing level's `build` signature in `levels.ts` to accept `(L, G)` (unused `E` is fine). Add `TIPS` for the five new types in `tutorial.ts`. Each tip uses `k(...)` for keys:
  - moving: "Moving platforms: wait for it to come close, then jump. You ride along when you stand on it."
  - lift: "Lifts go up and down. Jump on at the bottom, jump off at the top."
  - crumble: "Cracked floors fall soon after you land. Keep moving!"
  - blink: "Blue blocks blink on and off. When one flickers it is about to vanish: jump when it is solid."
  - laser: "Red lasers knock you off. Low ones: `${k('jump')}` over them. High ones: `${k('slide')}` under them."
- [ ] **Step 4: Run** tsc and the self-test. Expect all pass.

---

### Task 3: Game integration (step, hits, restart, respawn, pause)

**Files:**
- Modify: `src/game.ts`, `src/audio.ts`
- Test: `src/selftest.ts`

**Interfaces:**
- Consumes: `Level.clockwork`, `Clockwork.step/reset/solid/render`.
- Produces: `Game.respawnOnPlatform(index)` now walks back from `index` to the nearest platform `p` where `!p.mover || p.mover.kind === 'move'`, and puts the player on `p`'s current position. `Sound.zap()`, `Sound.blinkTick()`.

Wiring:
- In `Game.step` (play mode), call `const cw = this.level.clockwork.step(dt, this.player)` before `player.update`.
- If `cw.laserHit`, play `sound.zap()`, add camera shake 0.15, and call `this.race.onFall()`.
- `restartRun()` calls `clockwork.reset()`.
- `render()` calls `clockwork.render()`.

- [ ] **Step 1: Write failing checks:**
```ts
check('laser hit = fall (Hard restarts)', player.pos.distanceTo(game.spawn) < 0.05, '');
check('laser hit = back to last platform (Easy)', game.race.standingOn(player) === lastSafeIdx, '');
check('Easy respawn skips crumbled/blink platforms', respawnPlatform.mover?.kind !== 'crumble' && respawnPlatform.mover?.kind !== 'blink', `respawned on ${respawnPlatform.index}`);
check('restart resets clockwork', game.level.clockwork.time === 0 && allCrumblesBack, '');
check('clock frozen while paused', tBefore === game.level.clockwork.time, '');   // testMode=false, virtualPlaying=false, advance(0.5)
```
- [ ] **Step 2: Run** tsc and expect FAIL.
- [ ] **Step 3: Implement** the wiring above.
- [ ] **Step 4: Run** tsc and the self-test. Expect all pass.

---

### Task 4: Robot plays the new sections

**Files:**
- Modify: `src/selftest.ts` (`attemptSegment`, the segment loop, the can't-skip list)

**Interfaces:**
- Consumes: `Segment.mover/lasers/expert`, `Clockwork.offsetAt/isOn/time`, `jumpArc(...).time`.

Robot rules (precise robot; the beginner adds its usual jitter `r(...)` to every timing decision):
- **moving/lift**: walk to `edge 0.6`, then each step predict the landing time `tl = time + jumpArc(speed, rise).time × clock.speed`. Jump when the target's offset at `tl` puts its near edge within reach (side mover: `|lateral miss| < w/2 − 0.4`; along mover: gap at `tl` ≤ reach − 0.6; lift: top at `tl` ≤ jump peak − 0.3). Give up after `period + 0.5` s of waiting.
- **crumble**: normal run; it keeps going.
- **blink**: jump when the block is predicted `isOn` for the whole window `[tl − 0.1, tl + 0.5]`.
- **laser**: low laser means jump 1.2 m before it; high laser means slide (`crouch`) from 2.5 m before. For a sweeping laser, wait until its predicted offset at the arrival time is clear.
- **Waiting rule (anti-goal)**: record the longest single wait. Add `check('no wait over 2 s …', maxWait <= 2.0)` per segment in both modes.

Can't-skip rules (`plain` mode), each must fail:
- **moving/lift**: jump at the worst phase (when the predicted miss is largest).
- **blink**: arrive when it is off.
- **laser**: run straight through without jumping or sliding.
- **crumble**: after landing, stand still for `crumbleDelay + 1` s.

Add `'moving','lift','crumble','blink','laser'` to the can't-skip type list. In the segment loop, set `needed = (def.extra || seg.expert) ? 3 : 4`.

- [ ] **Step 1:** Add a temporary scratch level (in selftest only, not in `LEVELS`) with one segment of each new type. Expect the robot checks to FAIL before implementing.
- [ ] **Step 2:** Implement the robot rules above.
- [ ] **Step 3:** Run the self-test and expect the scratch-level checks and all existing checks to pass. Then remove the scratch level once Task 5's levels exist (they cover the same segments).

---

### Task 5: Levels 16–23 + themes

**Files:**
- Modify: `src/levels.ts`, `src/atmosphere.ts`

**Interfaces:**
- Consumes: Task 2 builder methods, `G`/`E` gaps.

Levels, appended after `ultimate`, with ids and names fixed:

| # | id | name | Content (normal part, then `L.expert()` part) |
|---|---|---|---|
| 16 | `moving` | Moving Parts | side movers (dist 3, period 3), along movers (dist 2.5, period 3.5), then expert movers with shorter periods |
| 17 | `lifts` | Lift Off | lifts (dist 3–4, period 3.5) used as climbs, lift then wall run, then expert lifts |
| 18 | `crumble` | Crumble | 3-crumble runs, a crumble before a wall run, then an expert crumble chain |
| 19 | `blink` | Blink | blinks (period 2.4, on 0.6), alternating-phase pairs, then expert (on 0.5) |
| 20 | `lasers` | Laser Grid | low/high fixed lasers mixed with slide bars, then expert laser pairs |
| 21 | `sweepers` | Sweepers | up-sweeping and side-sweeping lasers, a sweeper on a mover, then expert |
| 22 | `rushhour` | Rush Hour | crumble → wall run → blink → rocket climb → mover, then expert |
| 23 | `tower` | Clockwork Tower | `extra: 0.2`, all four mechanics + double jump, wall runs and a rocket double; `signs: false` |

- Each level's `intro(k, easy)` names its mechanic in one sentence using `k(...)`.
- Every cycle period ≤ 4 s, and blink `on` ≥ 0.5.
- Add 8 `THEMES` entries (16–23); vary time of day.

- [ ] **Step 1:** Run the self-test with the new levels. The existing generic checks automatically cover them:
  - "every level builds";
  - "a sign for each obstacle type";
  - precise and beginner robots per segment;
  - can't-skip;
  - no leftovers.

  Expect FAILs while tuning.
- [ ] **Step 2:** Tune layouts and numbers until the run is fully green. Tuning only touches `levels.ts` numbers, not the robot.
- [ ] **Step 3:** Final verification: `npx tsc -p .`, the full self-test is all green, and `npm run build` reports "built in". Take an emulated screenshot of level 16 and level 20 to eyeball the visuals.

---

## Self-review notes

- **Spec coverage:**
  - mechanics: Tasks 1–2;
  - eight levels: Task 5;
  - Easy/Hard: Task 1 `clock` and Task 3 respawn;
  - signs: Task 2 TIPS;
  - controls unchanged;
  - robot tests and can't-skip: Task 4;
  - anti-goals: wait ≤ 2 s check (Task 4), telegraphs (Task 1 visuals, Global Constraints), determinism check (Task 1);
  - combo gaps: Task 2 `expert()`/`E`, Task 4 bar.
- **Respawn rule** (spec: "last one still standing") is implemented as "nearest earlier non-crumble, non-blink platform". That is always standing, and it avoids respawning onto a blink that is off.
