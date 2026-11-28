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
// G holds the gap sizes for the current difficulty.
// intro(k, easy): the text on the level's first sign. k('jump') = the player's key.
// ============================================================================

import { LevelDef, SPRINT } from './level';
import { round1 } from './abilities';

const sprintText = (k: (a: string) => string, easy: boolean): string =>
  easy ? 'You run automatically' : `Hold ${k('sprint')} to sprint`;

export const LEVELS: LevelDef[] = [
  {
    id: 'steps',
    name: 'First Steps',
    signs: false,
    intro: (k) => [
      `Move with ${k('forward')}${k('left')}${k('back')}${k('right')} and look around with the mouse.`,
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
      L.place(G.run, 0.5, 7, 7, { finish: true, type: 'slide' });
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
      L.place(G.run, 0.5, 7, 7, { finish: true });
    },
  },
  {
    id: 'walljump',
    name: 'Wall Jumps',
    signs: true,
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
      L.wallRun(-1, G.wallRun, -0.8, 4, 4, { shift: -1 });
      L.place(G.run, 0.5, 4, 4);
      L.place(G.climbGap, G.climbRise, 4, 4, { type: 'climb' });
      L.staggered(round1(SPRINT * 1.0), round1(SPRINT * 1.25), -2.2, 4, 4);
      L.place(G.run, 0.5, 4, 4);
      L.wallRun(+1, G.wallRun, -0.8, 7, 7, { shift: 1, finish: true });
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
      L.place(G.run, 0.5, 4, 4);
      L.place(G.rocketClimbGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketClimb' });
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
      L.place(G.run, 0.5, 5, 5, { type: 'breakWall' });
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
      L.place(G.rocketClimbGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketClimb' });
      L.place(G.rocketClimbGap, G.rocketClimbRise, 5, 5, { rocket: true, type: 'rocketClimb' });
      L.place(G.run, 0.3, 5, 5, { rocket: true });
      L.place(G.rocketDoubleGap, G.rocketClimbRise, 6, 6, { rocket: true, type: 'rocketDouble' });
      L.place(G.rocketClimbGap, G.rocketClimbRise, 7, 7, { rocket: true, finish: true, type: 'rocketClimb' });
    },
  },
  {
    id: 'final',
    name: 'Final Run',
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
      L.place(G.run, 0.4, 4, 4);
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
      L.place(G.run, 0.4, 4, 16);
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
      L.place(G.run, 0.3, 2.2, 2.2);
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
];
