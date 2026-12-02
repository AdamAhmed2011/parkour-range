// ============================================================================
// levels.ts — the levels, in order. Early levels each teach ONE mechanic;
// later ones mix them, and the last puts everything together.
// The same levels are used for Easy and Hard mode — the difficulty changes the
// gap and platform sizes (see difficulty.ts and makeGaps in level.ts).
//
// How a level is written (see level.ts for all the tools):
//   L.start(x, top, z, width, depth)        the start pad
//   L.place(gap, rise, width, depth, {...})  next platform, `gap` m ahead, `rise` m higher
//        options: finish, rocket (orange edge), shift (sideways), type
//   L.turn(-1 | 1)                          turn left / right
//   L.slideBars([...]) / L.tunnel(a, b)     things to slide under on the current platform
//   L.wallRun(side, gap, rise, w, d)        a wall to run along over a gap
//   L.staggered(lenA, lenB, rise, w, d)     right wall, then a left wall further on
//   L.zigzag(gap, rise, w, d)               two walls to jump between
// Clockwork (things on a timer, see clockwork.ts):
//   L.moving(gap, rise, w, d, { axis, dist, period })  slides 'side' or 'along'
//   L.lift(gap, rise, w, d, { dist, period })          goes up and down
//   L.crumble(gap, rise, w, d)                         falls soon after you land
//   L.blink(gap, rise, w, d, { period, on })           solid for the first `on` part of each period
//   L.laser(at, { height: 'low' | 'high', sweep? })    a beam across the current platform
//   L.expert()                                         the rest of the level is the hard stretch
// Gadgets (gadgets.ts):
//   L.pad(gap, rise, w, d) / L.strip(gap, rise, w, d)  a jump pad / speed strip platform
//   L.rail(len, rise, exitGap, exitRise, w, d)         a grind rail over the gap, then the next platform
//   L.wind(gap, rise, w, d, { strength, side, gust? })  wind blowing across the gap
//   L.updraft(rise, w, d)                              a column of rising air up to a high platform
// Demolition Works (works.ts):
//   L.gate(at, spot)                                   a gate across the platform; shoot its target to open it
//   L.bridge(gap, rise, w, d, { target, hold? })       a bridge that rises when you shoot its target
//   L.crateClimb(gap, rise, w, d, { shift })           push the crate to the edge, climb up on it
//   L.crane(len, { slideBack? })                       a hanging crate: shoot it out over the gap
// G holds the gap sizes for the current difficulty, E the tighter expert gaps.
// intro(k, easy): the text on the level's first sign. k('jump') = the player's key.
// ============================================================================

import { LevelDef, SPRINT } from './level';
import { round1 } from './abilities';
import { MAPS } from './maps';
import type { MapDef } from './tilemap';

const sprintText = (k: (a: string) => string, easy: boolean): string =>
  easy ? 'You run automatically' : `Hold ${k('sprint')} to sprint`;

/** The levels come in worlds: World 1 teaches the moves, World 2 (Clockwork) adds things on a timer,
 *  World 3 (Gadgets) things that move you, World 4 (Demolition Works) things you shoot or push. */
export const WORLDS = [
  { name: 'World 1', first: 0 },
  { name: 'World 2: Clockwork', first: 15 },
  { name: 'World 3: Gadgets', first: 25 },
  { name: 'World 4: Demolition Works', first: 35 },
  { name: 'World 5: Indoors', first: 45 },
];
/** Which world a level (index) is in. */
export function worldOf(index: number): number {
  let w = 0;
  WORLDS.forEach((x, k) => { if (index >= x.first) w = k; });
  return w;
}
/** Its number inside its world (1 = first level of the world). */
export function numberInWorld(index: number): number { return index - WORLDS[worldOf(index)].first + 1; }
/** e.g. "2-1 Moving Parts" (world 2, level 1). */
export function levelLabel(index: number): string { return `${worldOf(index) + 1}-${numberInWorld(index)} ${LEVELS[index].name}`; }

export const LEVELS: LevelDef[] = [
  {
    id: 'steps',
    name: 'First Steps',
    signs: false,
    intro: (k) => [
      `Move with ${k('move')} and look around with ${k('look')}.`,
      `Press ${k('jump')} to jump across to the next platform.`,
    ],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(1.0, 0, 5, 5);                                  // tiny hops
      L.place(1.4, 0.3, 5, 5);
      L.place(round1(G.run * 0.7), 0.3, 5, 5);
      L.place(round1(G.run * 0.85), 0.5, 5, 5);
      L.place(G.run, 0.5, 7, 7, { finish: true });
    },
  },
  {
    id: 'jump',
    name: 'Run & Jump',
    signs: true,
    intro: (k, easy) => [`${sprintText(k, easy)} and press ${k('jump')} at the edge.`, `Press ${k('jump')} again in the air to double jump.`],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.run, 0.5, 4, 4);
      L.place(G.run, 0.3, 2.6, 2.6);                          // stepping stones
      L.place(G.run, 0.3, 2.6, 2.6, { shift: 0.8 });
      L.place(G.run, 0.3, 2.6, 2.6, { shift: -0.8 });
      L.place(G.run, 0.4, 4, 4);
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });     // double-jump climbs
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.place(G.run, 0, 0.6, 7, { type: 'beam' });            // balance beam
      L.place(G.run, 0.5, 7, 7, { finish: true });
    },
  },
  {
    id: 'slide',
    name: 'Slide',
    signs: true,
    intro: (k) => [`Run, then press ${k('slide')} to slide under low obstacles.`, 'Sliding is faster than running!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.run, 0.5, 4, 22);
      L.slideBars([11, 14.5, 18]);                            // three bars
      L.place(G.run, 0.5, 4, 4, { type: 'slide' });
      L.place(G.run, 0.3, 4, 20);
      L.tunnel(8, 15);                                        // a long low tunnel
      L.place(G.run, 0.5, 4, 10, { type: 'slide' });
      L.place(G.slideJump, 0, 7, 7, { finish: true, type: 'slideJump' });   // slide, jump out of it, double jump
    },
  },
  {
    id: 'wallrun',
    name: 'Wall Run',
    signs: true,
    intro: (k, easy) => [easy ? 'Jump alongside a wall to run on it.' : `Hold ${k('sprint')} and jump alongside a wall to run on it.`, 'The gaps here are too long to jump.'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.run, 0.5, 4, 4);
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1 });     // wall on the right
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.wallRun(-1, G.wallRun, -0.8, 4, 4, { shift: -1 });    // wall on the left
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.wallRun(+1, G.wallRunUp, 0, 7, 7, { shift: 1, finish: true });   // no drop this time: run the whole wall
    },
  },
  {
    id: 'walljump',
    name: 'Wall Jumps',
    signs: true,
    skipSigns: ['zigzag'],                                    // the 'Wall to wall' sign covers both
    intro: (k) => [`While wall-running, press ${k('jump')} to leap to the opposite wall.`, `${k('quickTurn')} turns you 180°.`],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.staggered(round1(SPRINT * 1.0), round1(SPRINT * 1.25), -2.2, 4, 4); // right wall, then left
      L.place(G.run, 0.5, 4, 4);
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.zigzag(round1(SPRINT * 2.3), -0.5, 7, 7, { finish: true }); // bounce between two walls
    },
  },
  {
    id: 'flow',
    name: 'Parkour Flow',
    signs: false,
    intro: () => ['Slide, wall run, climb and hop — keep your speed up!', 'Everything you have learned so far, mixed together.'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.run, 0.5, 4, 16);
      L.slideBars([8, 11]);
      L.place(G.run, 0.5, 4, 4, { type: 'slide' });
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1 });
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.place(G.run, 0.3, 2.6, 2.6);
      L.place(G.run, 0.3, 2.6, 2.6, { shift: 0.8 });
      L.place(G.run, 0.5, 7, 7, { finish: true });
    },
  },
  {
    id: 'wallmix',
    name: 'Wall Mix',
    signs: false,
    intro: () => ['Walls on the left, walls on the right, walls one after another.', 'Look for the WALL arrow!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.wallRun(-1, G.wallRunUp, 0, 4, 4, { shift: -1 });
      L.place(G.run, 0.5, 4, 4);
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.staggered(round1(SPRINT * 1.0), round1(SPRINT * 1.25), -2.2, 4, 4);
      L.place(G.run, 0.5, 4, 4);
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.wallRun(+1, G.wallRunUp, 0, 7, 7, { shift: 1, finish: true });
    },
  },
  {
    id: 'bazooka',
    name: 'Bazooka',
    signs: true,
    intro: (k) => [`Jump, look straight down at your feet and fire (${k('fire')}) to rocket jump.`, 'Orange edges mean: use the bazooka here.'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.run, 0.5, 4, 4, { cp: true });
      L.place(G.rocketClimbGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketClimb', cp: true });
      // double bazooka jump: rocket jump, then fire down again at the top to make it across
      L.place(G.rocketDoubleGap, G.rocketClimbRise, 6, 6, { rocket: true, type: 'rocketDouble' });
      L.place(G.run, 0.3, 6, 6, { rocket: true });
      L.place(G.finalGap, G.finalRise, 7, 7, { finish: true, type: 'rocketGap' });
    },
  },
  {
    id: 'demolition',
    name: 'Demolition',
    signs: true,
    intro: (k) => ['Cracked brick walls block the path.', `Blast them with the bazooka (${k('fire')}) and run through!`],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.run, 0.5, 5, 16);
      L.breakWall(9);                                         // one wall
      L.place(G.run, 0.5, 5, 5, { type: 'breakWall' });
      L.place(G.run, 0.3, 5, 18);
      L.breakWall(6); L.breakWall(12);                        // two in a row
      L.place(G.run, 0.5, 5, 5, { type: 'breakWall', cp: true });
      L.place(G.rocketClimbGap, G.rocketClimbRise, 5, 14, { rocket: true, type: 'rocketClimb' });
      L.breakWall(8);                                         // land, then blast through
      L.place(G.run, 0.5, 7, 7, { finish: true, type: 'breakWall' });
    },
  },
  {
    id: 'ascent',
    name: 'Rocket Ascent',
    signs: false,
    intro: () => ['Rocket jump your way up the tower.', 'Two shots in the air: one to launch, one to go further.'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketClimb', cp: true });
      L.place(G.rocketClimbGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketClimb', cp: true });
      L.place(G.run, 0.3, 5, 5, { rocket: true });
      L.place(G.rocketDoubleGap, G.rocketClimbRise, 6, 6, { rocket: true, type: 'rocketDouble' });
      L.place(G.rocketClimbGap, G.rocketClimbRise, 7, 7, { rocket: true, finish: true, type: 'rocketClimb' });
    },
  },
  {
    id: 'final',
    name: 'Grand Tour',
    signs: false,
    intro: () => ['Everything you have learned, in one long course.', 'Go for your best time!'],
    build: (L, G) => {
      const lenA = round1(SPRINT * 1.0), lenB = round1(SPRINT * 1.25);
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 5, 5);
      L.place(G.run, 0.5, 4, 22);
      L.slideBars([11, 14.5, 18]);
      L.place(G.run, 0.5, 4, 4, { type: 'slide' });
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1.0 });
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.staggered(lenA, lenB, -2.2, 4, 4);
      L.turn(-1);
      L.place(G.run, 0.5, 3, 3);
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.place(G.run, 0.3, 2.6, 2.6);
      L.place(G.run, 0.3, 2.6, 2.6, { shift: 0.8 });
      L.place(G.run, 0.3, 2.6, 2.6, { shift: -0.8 });
      L.place(G.run, 0.4, 4, 4, { cp: true });
      L.zigzag(round1(SPRINT * 2.3), -0.5, 5, 6);
      L.turn(-1);
      L.place(G.run, 0.0, 0.6, 7, { type: 'beam' });
      L.place(G.run, 0.5, 4, 4);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketClimb' });
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1.0 });
      L.place(G.climbGap, G.climbRise, 6, 6, { rocket: true, type: 'climb' });
      L.place(G.finalDoubleGap, G.finalRise, 7, 7, { finish: true, type: 'rocketDouble' }); // long last gap: two shots
    },
  },
  // ------------------------------------------------ expert levels (after the Final Run) ---
  {
    id: 'skyline',
    name: 'Skyline Sprint',
    signs: false,
    extra: 0.25,
    intro: () => ['Expert: tiny platforms, long gaps, no room for mistakes.', 'Keep moving!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 3, 3);
      L.place(G.run, 0.3, 2.2, 2.2, { shift: 0.9 });
      L.place(G.run, 0.3, 2.2, 2.2, { shift: -0.9 });
      L.place(G.climbGap, G.climbRise, 2.6, 2.6, { type: 'climb' });
      L.place(G.run, 0, 0.5, 6, { type: 'beam' });
      L.place(G.run, 0.3, 2.2, 2.2);
      L.turn(1);
      L.place(G.run, 0.3, 2.2, 2.2, { shift: 0.9 });
      L.place(G.climbGap, G.climbRise, 2.6, 2.6, { type: 'climb' });
      L.place(G.climbGap, G.climbRise, 2.6, 2.6, { type: 'climb' });
      L.place(G.run, 0, 0.5, 6, { type: 'beam' });
      L.place(G.run, 0.5, 5, 5, { finish: true });
    },
  },
  {
    id: 'gauntlet',
    name: 'Wall Gauntlet',
    signs: false,
    extra: 0.2,
    intro: () => ['Expert: wall after wall after wall.', 'Wall runs, wall jumps and turns, back to back.'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 4, 4);
      L.wallRun(+1, G.wallRun, -0.8, 3.5, 3.5, { shift: 1 });
      L.place(G.climbGap, G.climbRise, 3.5, 3.5, { type: 'climb' });
      L.zigzag(round1(SPRINT * 2.6), -0.5, 4, 6);
      L.turn(-1);
      L.place(G.climbGap, G.climbRise, 3.5, 3.5, { type: 'climb' });
      L.staggered(round1(SPRINT * 1.0), round1(SPRINT * 1.25), -2.2, 3.5, 3.5);
      L.place(G.run, 0.5, 3.5, 3.5);
      L.wallRun(-1, G.wallRun, -0.8, 3.5, 3.5, { shift: -1 });
      L.place(G.climbGap, G.climbRise, 3.5, 3.5, { type: 'climb' });
      L.wallRun(+1, G.wallRun, -0.8, 6, 6, { shift: 1, finish: true });
    },
  },
  {
    id: 'siege',
    name: 'Siege',
    signs: false,
    extra: 0.2,
    intro: () => ['Expert: blast through the walls while climbing with rockets.', 'Save a shot for the walls!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 4, 14);
      L.breakWall(7);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 4, 14, { rocket: true, type: 'rocketClimb' }); // blast the wall, then rocket up
      L.breakWall(8);
      L.place(G.rocketDoubleGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketDouble' });
      L.place(G.run, 0.4, 4, 16, { cp: true });
      L.breakWall(5); L.breakWall(11);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketClimb' });
      L.wallRun(+1, G.wallRun, -0.8, 6, 6, { shift: 1, finish: true });
    },
  },
  {
    id: 'ultimate',
    name: 'Ultimate',
    signs: false,
    extra: 0.25,
    intro: () => ['The ultimate test: every move, the hardest gaps.', 'Good luck!'],
    build: (L, G) => {
      const lenA = round1(SPRINT * 1.0), lenB = round1(SPRINT * 1.25);
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 3.5, 18);
      L.slideBars([8, 11.5]);
      L.breakWall(15);
      L.place(G.run, 0.5, 3.5, 3.5, { type: 'breakWall' });
      L.wallRun(+1, G.wallRun, -0.8, 3.5, 3.5, { shift: 1 });
      L.place(G.climbGap, G.climbRise, 3.5, 3.5, { type: 'climb' });
      L.staggered(lenA, lenB, -2.2, 3.5, 3.5);
      L.turn(-1);
      L.place(G.run, 0.3, 2.2, 2.2, { cp: true });
      L.place(G.run, 0.3, 2.2, 2.2, { shift: 0.8 });
      L.place(G.climbGap, G.climbRise, 3.5, 3.5, { type: 'climb' });
      L.zigzag(round1(SPRINT * 2.6), -0.5, 4, 6);
      L.turn(-1);
      L.place(G.run, 0, 0.5, 6, { type: 'beam' });
      L.place(G.rocketClimbGap, G.rocketClimbRise, 4, 4, { rocket: true, type: 'rocketClimb' });
      L.place(G.rocketDoubleGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketDouble' });
      L.place(G.finalDoubleGap, G.finalRise, 6, 6, { finish: true, type: 'rocketDouble' });
    },
  },

  // ------------------------------------------------ Clockwork: things that move on a timer ---
  // Each level teaches one timing mechanic with normal gaps, then ends with an
  // expert stretch (L.expert() + the tighter E gaps). The last one mixes everything.
  {
    id: 'moving',
    name: 'Moving Parts',
    signs: true,
    intro: () => ['Platforms that slide back and forth.', 'Wait for one to come close, then jump on and ride it.'],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.moving(G.run, 0, 4, 4, { axis: 'side', dist: 6, period: 2.6 });
      L.place(G.run, 0, 5, 5);
      L.moving(G.run, 0, 4, 4, { axis: 'along', dist: 4.5, period: 2.8 });
      L.place(G.run, 0.3, 5, 5);
      L.turn(1);
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb' });
      L.moving(G.run, 0, 4, 4, { axis: 'side', dist: 6, period: 2.6, phase: 0.25 });
      L.place(G.run, 0.3, 5, 5);
      L.expert();
      L.moving(E.run, 0.3, 3, 3, { axis: 'side', dist: 5, period: 2.4 });
      L.place(E.run, 0, 4, 4);
      L.moving(E.run, 0, 3, 3, { axis: 'along', dist: 4.5, period: 2.4, phase: 0.5 });
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'lifts',
    name: 'Lift Off',
    signs: true,
    intro: () => ['Lifts go up and down.', 'Hop on at the bottom, ride it up, and jump off at the top.'],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.lift(G.run, 0, 4, 4, { dist: 3, period: 2.6 });
      L.place(G.run, -0.6, 5, 5);                              // a little below the lift's top: easy to jump onto
      L.lift(G.run, -0.5, 4, 4, { dist: 3.2, period: 2.6, phase: 0.3 });
      L.place(G.run, -0.6, 4, 4);
      L.turn(-1);
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1 });
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.expert();
      L.lift(E.run, 0, 3, 3, { dist: 3, period: 2.0 });
      L.place(E.run, 0.3, 3.5, 3.5);
      L.lift(E.run, 0, 3, 3, { dist: 3.4, period: 2.0, phase: 0.5 });
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'crumble',
    name: 'Crumble',
    signs: true,
    intro: () => ['Cracked floors fall soon after you land on them.', "You can't wait on one: time your run BEFORE you step on."],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.crumble(G.run, 0, 4, 3.5);                             // first: just keep moving
      L.place(G.run, 0, 5, 5);
      L.crumble(G.run, 0, 4, 3.5);                             // then: a moving platform right after it
      L.moving(G.run, 0, 4, 4, { axis: 'side', dist: 6, period: 2.6 });
      L.place(G.run, 0.3, 5, 5);
      L.turn(1);
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb' });
      L.crumble(G.run, 0, 4, 3.5);                             // a blinking block right after it
      L.blink(G.run, 0, 4, 4, { period: 2.4, on: 0.6 });
      L.place(G.run, 0.3, 5, 5);
      L.crumble(G.run, 0, 4, 3.5);
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1 });     // a wall run straight off a cracked floor
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.expert();
      L.crumble(E.run, 0, 3, 3);                               // then a lift
      L.lift(E.run, 0, 3, 3, { dist: 3, period: 2.0 });
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'blink',
    name: 'Blink',
    signs: true,
    intro: () => ['Blue blocks blink on and off.', 'When one flickers it is about to vanish: jump while it is solid.'],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.blink(G.run, 0, 4, 4, { period: 2.4, on: 0.6 });
      L.place(G.run, 0, 5, 5);
      L.turn(-1);
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb' });
      L.blink(G.run, 0, 4, 4, { period: 2.4, on: 0.6 });
      L.blink(G.run, 0, 4, 4, { period: 2.4, on: 0.6, phase: 0.5 });   // takes turns with the one before
      L.place(G.run, 0.3, 5, 5);
      L.expert();
      L.blink(E.run, 0, 3, 3, { period: 2.2, on: 0.55 });
      L.blink(E.run, 0, 3, 3, { period: 2.2, on: 0.55, phase: 0.5 });
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'lasers',
    name: 'Laser Grid',
    signs: true,
    intro: (k) => ['Red lasers knock you off.', `Jump (${k('jump')}) over the low ones, slide (${k('slide')}) under the high ones.`],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.place(G.run, 0, 5, 14);
      L.laser(5, { height: 'low' });
      L.place(G.run, 0, 5, 14);
      L.laser(5, { height: 'high' });
      L.place(G.run, 0, 5, 20);
      L.laser(5, { height: 'high' }); L.laser(12, { height: 'low' });
      L.place(G.run, 0, 5, 5);
      L.turn(1);
      L.place(G.climbGap, G.climbRise, 5, 22, { type: 'climb' });
      L.laser(5, { height: 'low' }); L.laser(13, { height: 'high' });   // jump, then slide the moment you land
      L.place(G.run, 0, 5, 14);
      L.laser(6, { height: 'high', sweep: { axis: 'up', dist: 1.8, period: 2.6 } });   // a slow sweeper (more next level)
      L.place(G.run, 0, 5, 14);
      L.slideBars([3]); L.laser(8, { height: 'high' });                 // bars and lasers together
      L.expert();
      L.place(E.run, 0, 4, 16);
      L.laser(5, { height: 'high' }); L.laser(9, { height: 'low' });
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'sweepers',
    name: 'Sweepers',
    signs: true,
    intro: () => ['These lasers move!', 'Watch the beam, then go when it is out of your way.'],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 14);
      L.laser(6, { height: 'high', sweep: { axis: 'up', dist: 2.2, period: 2.4 } });
      L.place(G.run, 0, 5, 14);
      L.laser(6, { height: 'high', sweep: { axis: 'side', dist: 6, period: 2.4 } });
      L.place(G.run, 0, 5, 5);
      L.turn(-1);
      L.moving(G.run, 0, 4, 4, { axis: 'side', dist: 6, period: 2.6 });
      L.place(G.run, 0, 5, 20);
      L.laser(4, { height: 'high', sweep: { axis: 'up', dist: 2.2, period: 2.2 } }); L.laser(12, { height: 'low' });
      L.place(G.run, 0, 5, 18);
      L.laser(5, { height: 'high', sweep: { axis: 'side', dist: 6, period: 2.2 } });          // two crossing beams
      L.laser(11, { height: 'high', sweep: { axis: 'side', dist: 6, period: 2.2, phase: 0.5 } });
      L.expert();
      L.place(E.run, 0, 4, 16);
      L.laser(4, { height: 'high', sweep: { axis: 'side', dist: 4, period: 2.2 } });
      L.laser(10, { height: 'high', sweep: { axis: 'up', dist: 2.2, period: 2.2, phase: 0.5 } });
      L.place(E.run, 0, 4, 4);
      L.moving(E.run, 0, 3, 3, { axis: 'side', dist: 5, period: 2.4 });
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'rushhour',
    name: 'Rush Hour',
    signs: false,
    intro: () => ['Everything at once: cracked floors, blinking blocks, moving platforms...', '...and your bazooka. Keep moving!'],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.crumble(G.run, 0, 4, 3.5);
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1 });
      L.blink(G.run, 0.3, 4, 4, { period: 2.4, on: 0.6 });
      L.place(G.run, 0, 5, 5, { cp: true });
      L.turn(1);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 4, 4, { rocket: true, type: 'rocketClimb' });
      L.moving(G.run, 0, 4, 4, { axis: 'side', dist: 6, period: 2.6 });
      L.place(G.run, 0.3, 5, 18);
      L.laser(4, { height: 'high' });                           // (room to stop after the slide: a lift comes next)
      L.expert();
      L.lift(E.run, 0, 3, 3, { dist: 3, period: 2.0 });
      L.place(E.run, 0.3, 4, 4);
      L.crumble(E.run, 0, 3, 3);
      L.crumble(E.run, 0.3, 3, 3);
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'tower',
    name: 'Clockwork Tower',
    signs: false,
    extra: 0.2,
    intro: () => ['The Clockwork Tower: every timing trick, every move, tight gaps.', 'Good luck!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 4, 4);
      L.moving(G.run, 0, 3.5, 3.5, { axis: 'side', dist: 6, period: 2.4 });
      L.place(G.run, 0.3, 4, 4);
      L.lift(G.run, 0, 3.5, 3.5, { dist: 3, period: 2.0 });
      L.place(G.run, 0, 4, 22);
      L.laser(8, { height: 'high', sweep: { axis: 'up', dist: 1.8, period: 2.2 } }); L.laser(14, { height: 'low' });
      L.place(G.run, 0, 4, 4, { cp: true });
      L.turn(-1);
      L.crumble(G.run, 0, 3.5, 3.5);
      L.crumble(G.run, 0.3, 3.5, 3.5);
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1 });
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.blink(G.run, 0, 3.5, 3.5, { period: 2.2, on: 0.55 });
      L.place(G.run, 0.3, 5, 5);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 4, 4, { rocket: true, type: 'rocketClimb' });
      L.place(G.rocketDoubleGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketDouble' });
      L.moving(G.run, 0, 3.5, 3.5, { axis: 'along', dist: 4.5, period: 2.4 });
      L.place(G.run, 0.3, 6, 6, { finish: true });
    },
  },
  {
    id: 'noreturn',
    name: 'Point of No Return',
    signs: false,
    intro: () => ['Every timed jump starts from a cracked floor.', 'Watch from the solid platform, then commit: once you step on, there is no waiting.'],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.crumble(G.run, 0, 4, 3.5);
      L.moving(G.run, 0, 4, 4, { axis: 'side', dist: 6, period: 2.6 });
      L.place(G.run, 0.3, 5, 5);
      L.turn(1);
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb' });
      L.crumble(G.run, 0, 4, 3.5);
      L.lift(G.run, 0, 4, 4, { dist: 3, period: 2.6 });
      L.place(G.run, -0.6, 5, 5);
      L.crumble(G.run, 0, 4, 3.5);
      L.blink(G.run, 0, 4, 4, { period: 2.4, on: 0.65 });
      L.place(G.run, 0.3, 5, 5, { cp: true });
      L.crumble(G.run, 0, 4, 4);                                // rocket jump before it falls
      L.place(G.rocketClimbGap, G.rocketClimbRise, 4, 6, { rocket: true, type: 'rocketClimb' });
      L.expert();
      L.crumble(E.run, 0, 3, 3);
      L.moving(E.run, 0, 3, 3, { axis: 'along', dist: 4.5, period: 2.4 });
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'collapse',
    name: 'Collapse',
    signs: false,
    extra: 0.2,
    intro: () => ['Expert: almost every floor is cracked.', 'Plan ahead, never stop, and trust your timing.'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 4, 4);
      L.crumble(G.run, 0, 3.5, 3.5);
      L.crumble(G.run, 0, 3.5, 3.5);
      L.moving(G.run, 0, 3.5, 3.5, { axis: 'side', dist: 6, period: 2.4 });
      L.place(G.run, 0.3, 4, 4);
      L.turn(-1);
      L.crumble(G.run, 0, 3.5, 3.5);
      L.crumble(G.run, 0.3, 3.5, 3.5);
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1 });
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb', cp: true });
      L.crumble(G.run, 0, 3.5, 3.5);
      L.blink(G.run, 0, 3.5, 3.5, { period: 2.2, on: 0.55 });
      L.crumble(round1(G.run * 0.85), 0, 3.5, 3.5);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 4, 4, { rocket: true, type: 'rocketClimb' });
      L.crumble(G.run, 0, 3.5, 3.5);
      L.lift(G.run, 0, 3.5, 3.5, { dist: 3, period: 2.0 });
      L.place(G.run, -0.3, 6, 6, { finish: true });
    },
  },
  // ------------------------------------------------ World 3: Gadgets (things that move YOU) ---
  // Jump pads, speed strips, grind rails, wind and updrafts (see gadgets.ts).
  {
    id: 'pads',
    name: 'Launch Pad',
    signs: true,
    intro: () => ['Green pads launch you high into the air.', 'Land on one, then steer onto the high platform.'],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.pad(G.run, 0, 3, 3);
      L.place(G.padGap, G.padRise, 5, 5);
      L.place(G.run, 0, 5, 5);
      L.pad(G.run, 0, 3, 3);
      L.place(G.padGap, G.padRise, 5, 5);
      L.turn(1);
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb' });
      L.expert();
      L.pad(E.run, 0, 2.5, 2.5);
      L.place(E.padGap, E.padRise, 4, 4);
      L.pad(G.run, -0.5, 3, 3);
      L.place(E.padGap, E.padRise, 5, 5, { finish: true });
    },
  },
  {
    id: 'strips',
    name: 'Speed Strip',
    signs: true,
    intro: () => ['Yellow arrows fire you forward at top speed.', 'Jump off the end and fly over the long gaps.'],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.strip(G.run, 0, 4, 10);
      L.place(G.boostGap, 0, 5, 5);
      L.place(G.run, 0.3, 5, 5);
      L.turn(-1);
      L.strip(G.run, 0, 4, 10);
      L.place(G.boostGap, -0.5, 5, 5);
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb' });
      L.expert();
      L.strip(E.run, 0, 3.5, 9);
      L.place(E.boostGap, 0, 4, 4);
      L.strip(E.run, 0, 3.5, 9);
      L.place(E.boostGap, 0, 5, 5, { finish: true });
    },
  },
  {
    id: 'rails',
    name: 'Grind',
    signs: true,
    intro: (k) => ['Jump onto the rails and slide along them.', `Press ${k('jump')} near the end to jump off.`],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.rail(G.railLen, 0, G.railExit, -0.5, 5, 5);
      L.place(G.run, 0.3, 5, 5);
      L.turn(1);
      L.rail(G.railLen, 1.5, G.railExit, -0.5, 5, 5);           // uphill
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb' });
      L.expert();
      L.rail(E.railLen, -1.5, E.railExit, -0.5, 4, 4);          // downhill
      L.rail(E.railLen, 0, E.railExit, -0.5, 5, 5, { finish: true });
    },
  },
  {
    id: 'crosswind',
    name: 'Crosswind',
    signs: true,
    intro: () => ['The wind blows you sideways while you are in the air.', 'Watch the streaks and steer against it.'],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.wind(G.run + 1, 0, 4, 4, { strength: G.wind, side: 1 });
      L.wind(G.run + 1, 0.3, 4, 4, { strength: G.wind, side: -1 });
      L.place(G.run, 0.3, 5, 5);
      L.turn(-1);
      L.wind(G.run + 1.5, 0, 4, 4, { strength: G.wind, side: 1, gust: { period: 2.6, on: 0.5 } });   // gusts
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb' });
      L.expert();
      L.wind(E.run + 1, 0, 3, 3, { strength: E.wind, side: -1 });
      L.wind(E.run + 1, 0, 3, 3, { strength: E.wind, side: 1, gust: { period: 2.2, on: 0.5, phase: 0.3 } });
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'updrafts',
    name: 'Updraft',
    signs: true,
    intro: (k) => ['Columns of rising air carry you up.', `Jump in, let go of ${k('forward')}, and move out at the top.`],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.updraft(G.updraftRise, 5, 5);
      L.place(G.run, 0.3, 5, 5);
      L.turn(1);
      L.updraft(G.updraftRise, 5, 5);
      L.place(G.run, 0, 5, 5);
      L.expert();
      L.updraft(E.updraftRise, 4, 4);
      L.place(E.run, 0.3, 4, 4);
      L.updraft(E.updraftRise, 5, 5, { finish: true });
    },
  },
  {
    id: 'padchain',
    name: 'Pad Chain',
    signs: false,
    intro: () => ['Pads, strips and walls, one after another.', 'Keep your speed up!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.pad(G.run, 0, 3, 3);
      L.place(G.padGap, G.padRise, 3.5, 3.5);
      L.pad(G.run, 0, 3, 3);
      L.place(G.padGap, G.padRise, 4, 4, { cp: true });
      L.turn(-1);
      L.strip(G.run, 0, 4, 10);
      L.place(G.boostGap, 0, 4, 4);
      L.wallRun(+1, G.wallRun, -0.8, 4, 4, { shift: 1 });
      L.pad(G.run, 0, 3, 3);
      L.place(G.padGap, G.padRise, 5, 5, { finish: true });
    },
  },
  {
    id: 'railnet',
    name: 'Rail Network',
    signs: false,
    intro: () => ['Rail after rail, up and down and round the corners.', 'Jump at the end of each one!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.rail(G.railLen, 0, G.railExit, -0.5, 4, 4);
      L.rail(G.railLen, 1.5, G.railExit, -0.5, 4, 4);
      L.turn(1);
      L.rail(G.railLen, -1.5, G.railExit, -0.5, 4, 4, { cp: true });
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.strip(G.run, 0, 4, 10);
      L.place(G.boostGap, 0, 4, 4);
      L.turn(-1);
      L.rail(G.railLen, 0, G.railExit, -0.5, 6, 6, { finish: true });
    },
  },
  {
    id: 'storm',
    name: 'Storm',
    signs: false,
    intro: () => ['Gusts, updrafts and rails in a storm.', 'Wait for the gust to pass, or steer through it.'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.wind(G.run + 1, 0, 4, 4, { strength: G.wind, side: 1, gust: { period: 2.4, on: 0.5 } });
      L.wind(G.run + 1, 0.3, 4, 4, { strength: G.wind, side: -1, gust: { period: 2.4, on: 0.5, phase: 0.5 } });
      L.updraft(G.updraftRise, 4, 4, { cp: true });
      L.turn(1);
      L.rail(G.railLen, 0, G.railExit, -0.5, 4, 4);
      L.wind(G.run + 1, 0, 4, 4, { strength: G.wind, side: -1 });
      L.updraft(G.updraftRise, 5, 5, { finish: true });
    },
  },
  {
    id: 'gadgetrush',
    name: 'Gadget Rush',
    signs: false,
    intro: () => ['Gadgets AND clockwork: pads, strips and rails', 'mixed with moving and vanishing platforms.'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.pad(G.run, 0, 3, 3);
      L.place(G.padGap, G.padRise, 4, 4);
      L.moving(G.run, 0, 4, 4, { axis: 'side', dist: 6, period: 2.6 });
      L.place(G.run, 0.3, 4, 4);
      L.strip(G.run, 0, 4, 10);
      L.place(G.boostGap, 0, 4, 4, { cp: true });
      L.turn(1);
      L.blink(G.run, 0, 4, 4, { period: 2.4, on: 0.6 });
      L.place(G.run, 0, 5, 5);
      L.rail(G.railLen, 0, G.railExit, -0.5, 4, 4);
      L.lift(G.run, 0, 3.5, 3.5, { dist: 3, period: 2.4 });
      L.place(G.run, 0, 5, 5);
      L.updraft(G.updraftRise, 5, 5, { finish: true });
    },
  },
  {
    id: 'gadgetgauntlet',
    name: 'Gadget Gauntlet',
    signs: false,
    extra: 0.2,
    intro: () => ['Expert: every gadget, small platforms, tight gaps.', 'Good luck!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 4, 4);
      L.pad(G.run, 0, 2.5, 2.5);
      L.place(G.padGap, G.padRise, 3.5, 3.5);
      L.strip(G.run, 0, 3.5, 9);
      L.place(G.boostGap, 0, 3.5, 3.5);
      L.rail(G.railLen, 1.5, G.railExit, -0.5, 3.5, 3.5, { cp: true });
      L.turn(-1);
      L.wind(G.run + 1, 0, 3, 3, { strength: G.wind, side: 1, gust: { period: 2.2, on: 0.5 } });
      L.updraft(G.updraftRise, 4, 4);
      L.wallRun(-1, G.wallRun, -0.8, 4, 4, { shift: -1 });
      L.pad(G.run, 0, 2.5, 2.5);
      L.place(G.padGap, G.padRise, 5, 5, { finish: true });
    },
  },

  // ------------------------------------------------ World 4: Demolition Works (shoot things to change the level) ---
  // Targets open gates and raise bridges; crates get pushed or blasted into place (see works.ts).
  {
    id: 'targets',
    name: 'Bullseye',
    signs: true,
    intro: (k) => ['Metal gates block the way.', `Shoot their red and white targets (${k('fire')}) to open them.`],
    build: (L, G, E) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 4, 14);
      L.gate(10, { at: 7.5, side: 1, out: 1.5, up: 2.5 });
      L.place(G.run, 0.3, 4, 14);
      L.gate(10, { at: 7.5, side: -1, out: 2, up: 4 });
      L.place(G.run, 0, 5, 5);
      L.turn(1);
      L.place(G.run, 0.3, 4, 16);
      L.gate(12, { at: 8, side: 1, out: 3, up: 6 });            // a high one
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb' });
      L.expert();
      L.place(E.run, 0, 4, 14);
      L.gate(10, { at: 2.5, side: -1, out: 6, up: 1 });          // off to the side
      L.place(E.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'bridges',
    name: 'Drawbridge',
    signs: true,
    intro: (k) => ['No way across... until you shoot the target.', `Hit it (${k('fire')}) and a bridge rises into place.`],
    build: (L, G, E) => {
      const bg = round1(G.run + 1.2);
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.bridge(bg, 0, 4, 4, { target: { ahead: bg + 7, side: 1, out: 1, up: 2 } });
      L.place(bg, 0.3, 5, 5);
      L.bridge(bg, 0, 4, 4, { target: { ahead: bg + 2, side: -1, out: 0.5, up: 3.5 } });
      L.place(bg, 0, 5, 5);
      L.turn(-1);
      const two = L.bridge(bg, 0, 4, 4, { target: { ahead: 2 * bg + 10, side: 1, out: 1, up: 2.5 } });   // one target, two bridges
      L.bridge(bg, 0.3, 4, 4, { target: two.target });
      L.place(bg, 0.3, 5, 5);
      // two switches that contradict each other: red raises the red bridge but lowers the blue one...
      const red = L.bridge(bg, 0, 4, 4, { target: { ahead: bg + 7, side: 1, out: 1, up: 2.5 } });
      L.place(bg, 0.3, 5, 5);
      const blue = L.bridge(bg, 0, 4, 4, { target: { ahead: bg + 7, side: -1, out: 1, up: 2.5 } });
      L.contradict(red.target, blue.target);                    // ...so cross the red one BEFORE you shoot blue
      L.place(bg, 0.3, 5, 5);
      L.expert();
      const eg = round1(E.run + 1.2);
      L.bridge(eg, 0, 3, 3, { target: { ahead: eg + 6, side: -1, out: 2, up: 5 } });
      L.place(eg, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'crates',
    name: 'Crate Stack',
    signs: true,
    intro: () => ['Some ledges are too high to reach.', 'Push the crate to the edge and climb up on it.'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.place(G.run, 0, 5, 9);
      L.crateClimb(0.8, G.crateRise, 4, 5, { shift: 1.2 });
      L.place(G.run, 0, 5, 9);
      L.crateClimb(0.8, G.crateRise, 4, 5, { shift: -1.2 });
      L.turn(1);
      L.place(G.run, 0.3, 5, 9);
      L.crateClimb(0.8, G.crateRise, 4, 5, { shift: 1.2 });
      L.place(G.climbGap, G.climbRise, 5, 5, { type: 'climb', finish: true });
    },
  },
  {
    id: 'blastpush',
    name: 'Blast Push',
    signs: true,
    intro: (k) => ['Crates hang from cranes over the gaps.', `Shoot one (${k('fire')}) to send it out, then jump on it.`],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.place(G.run, 0, 4, 8);
      L.crane(G.craneLen);
      L.place(G.craneGap, 0, 4, 8);
      L.crane(G.craneLen);
      L.place(G.craneGap, 0, 5, 5);
      L.turn(1);
      L.place(G.run, 0.3, 4, 8);
      L.crane(G.craneLen, { slideBack: 0.8 });                  // this one slides back: be quick
      L.place(G.craneGap, 0, 5, 5, { finish: true });
    },
  },
  {
    id: 'clock',
    name: 'Against the Clock',
    signs: false,
    intro: () => ['These bridges only stay up for a few seconds.', 'Shoot, then GO!'],
    build: (L, G) => {
      const bg = round1(G.run + 1.2);
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.bridge(bg, 0, 4, 4, { target: { ahead: bg + 6, side: 1, out: 1, up: 2 }, hold: 4 });
      L.place(bg, 0.3, 5, 5);
      const pair = L.bridge(bg, 0, 4, 4, { target: { ahead: 2 * bg + 9, side: -1, out: 1, up: 2.5 }, hold: 6 });
      L.bridge(bg, 0, 4, 4, { target: pair.target, hold: 6 });
      L.place(bg, 0.3, 5, 5, { cp: true });
      L.turn(1);
      L.place(G.run, 0, 4, 14);
      L.gate(10, { at: 7.5, side: -1, out: 1.5, up: 3 });
      L.place(G.run, 0, 5, 5);
      L.bridge(bg, 0, 4, 4, { target: { ahead: bg + 5, side: 1, out: 2, up: 3 }, hold: 3.5 });
      L.place(bg, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'trickshot',
    name: 'Trick Shot',
    signs: false,
    intro: () => ['The targets are hidden in odd places: high up,', 'behind you, far away. Look around!'],
    build: (L, G) => {
      const bg = round1(G.run + 1.2);
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.place(G.run, 0, 4, 14);
      L.gate(10, { at: 2, side: 1, out: 5, up: 8 });            // way up high
      L.place(G.run, 0.3, 5, 5);
      L.bridge(bg, 0, 4, 4, { target: { ahead: -12, side: -1, out: 3, up: 2 } });   // behind you
      L.place(bg, 0.3, 5, 5);
      L.turn(-1);
      L.bridge(bg, 0, 4, 4, { target: { ahead: 30, side: 1, out: 4, up: 6 } });     // far away
      L.place(bg, 0, 5, 5, { cp: true });
      // contradicting gates: red opens the first gate but shuts the second, blue the other way round
      L.place(G.run, 0, 4, 14);
      const g1 = L.gate(10, { at: 7.5, side: 1, out: 2.5, up: 3 });
      L.place(G.run, 0, 4, 14);
      const g2 = L.gate(10, { at: 7.5, side: -1, out: 2.5, up: 3 });
      L.contradict(g1, g2);
      L.place(G.run, 0, 4, 14);
      L.gate(11, { at: 4, side: -1, out: 9, up: -3 });          // down below
      L.place(G.run, 0.3, 5, 5, { finish: true });
    },
  },
  {
    id: 'cratebridge',
    name: 'Crate Bridge',
    signs: false,
    intro: () => ['Crane crates and floor crates.', 'Some cranes slide back home: shoot, then jump fast!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.5, 5, 5);
      L.place(G.run, 0, 4, 8);
      L.crane(G.craneLen);
      L.place(G.craneGap, 0, 4, 8);
      L.crane(G.craneLen, { slideBack: 1.0 });
      L.place(G.craneGap, 0, 5, 9, { cp: true });
      L.crateClimb(0.8, G.crateRise, 4, 5, { shift: 1.2 });
      L.turn(1);
      L.place(G.run, 0, 4, 8);
      L.crane(G.craneLen, { slideBack: 1.2 });
      L.place(G.craneGap, 0, 5, 5, { finish: true });
    },
  },
  {
    id: 'derby',
    name: 'Demolition Derby',
    signs: false,
    intro: () => ['Walls to smash, gates to open, crates to push...', '...and rockets to ride. Demolish everything!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 4, 14);
      L.breakWall(8);
      L.place(G.run, 0.3, 4, 14, { type: 'breakWall' });
      L.gate(10, { at: 7.5, side: -1, out: 2, up: 3 });
      L.place(G.run, 0, 4, 8);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 4, 8, { rocket: true, type: 'rocketClimb', cp: true });
      L.crane(G.craneLen);
      L.place(G.craneGap, 0, 5, 9);
      L.crateClimb(0.8, G.crateRise, 4, 5, { shift: 1.2 });
      L.turn(-1);
      L.place(G.run, 0, 5, 5);
      L.bridge(round1(G.run + 1.2), 0, 4, 4, { target: { ahead: G.run + 7, side: 1, out: 1, up: 2 } });
      L.place(G.rocketDoubleGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketDouble', finish: true });
    },
  },
  {
    id: 'workstower',
    name: 'Works Tower',
    signs: false,
    extra: 0.2,
    intro: () => ['Expert: every target, crate and crane, tight gaps.', 'Aim true!'],
    build: (L, G) => {
      const bg = round1(G.run + 1.2);
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 4, 14);
      L.gate(10, { at: 7.5, side: 1, out: 3, up: 5 });
      L.place(G.run, 0.3, 4, 9);
      L.crateClimb(0.8, G.crateRise, 4, 8, { shift: -1.2 });
      L.crane(G.craneLen, { slideBack: 1.0 });
      L.place(G.craneGap, 0, 4, 4, { cp: true });
      L.turn(1);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 4, 4, { rocket: true, type: 'rocketClimb' });
      L.bridge(bg, 0, 3, 3, { target: { ahead: bg + 5, side: -1, out: 2, up: 4 }, hold: 4 });
      L.place(bg, 0.3, 4, 4);
      const tr = L.bridge(bg, 0, 3, 3, { target: { ahead: bg + 6, side: 1, out: 1.5, up: 3 } });   // contradicting switches
      L.place(bg, 0.3, 4, 4);
      const tb = L.bridge(bg, 0, 3, 3, { target: { ahead: bg + 6, side: -1, out: 1.5, up: 3 } });
      L.contradict(tr.target, tb.target);
      L.place(bg, 0.3, 4, 14);
      L.breakWall(5);
      L.gate(11, { at: 8, side: 1, out: 2, up: 2.5 });
      L.place(G.run, 0.3, 6, 6, { finish: true });
    },
  },
  {
    id: 'bigfinish',
    name: 'Big Finish',
    signs: false,
    extra: 0.25,
    intro: () => ['The last level: gadgets, targets and crates together.', 'Show what you have learned!'],
    build: (L, G) => {
      L.start(4, 0.35, -3, 6, 5);
      L.place(G.run, 0.6, 4, 4);
      L.pad(G.run, 0, 2.5, 2.5);
      L.place(G.padGap, G.padRise, 4, 14);
      L.gate(10, { at: 7.5, side: -1, out: 2, up: 3 });
      L.strip(G.run, 0, 3.5, 9);
      L.place(G.boostGap, 0, 4, 8, { cp: true });
      L.crane(G.craneLen);
      L.place(G.craneGap, 0, 4, 4);
      L.turn(-1);
      L.rail(G.railLen, 1.5, G.railExit, -0.5, 5, 9);
      L.crateClimb(0.8, G.crateRise, 4, 5, { shift: 1.2, cp: true });
      L.wind(G.run + 1, 0, 3, 3, { strength: G.wind, side: 1, gust: { period: 2.2, on: 0.5 } });
      L.updraft(G.updraftRise, 4, 4);
      L.bridge(round1(G.run + 1.2), 0, 3, 3, { target: { ahead: G.run + 6, side: 1, out: 2, up: 3 }, hold: 4 });
      L.place(G.rocketDoubleGap, G.rocketClimbRise, 6, 6, { rocket: true, type: 'rocketDouble', finish: true });
    },
  },
  // ------------------------------------------------ World 5: Indoors (tile maps, see maps.ts) ---
  // (each map is drawn the first time it's needed, not when the game starts)
  ...MAPS.map((m): LevelDef => {
    let built: MapDef | undefined;
    return { id: `in-${m.id}`, name: m.name, signs: false, indoor: true, intro: () => m.intro, get map() { return (built ??= m.map()); } };
  }),
];
