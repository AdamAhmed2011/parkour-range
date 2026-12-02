// ============================================================================
// config.ts — every number that controls how the game feels, in one place.
//
// Units: metres (m), seconds (s), metres per second (m/s), radians (rad).
// Change a value, save, and the browser reloads with the new feel.
// (The level's gap sizes are calculated from these numbers, so the course
//  adapts when you change jump height, speed, gravity, etc.)
// ============================================================================

export const PLAYER = {
  radius: 0.3,              // collision radius (body width / 2)
  height: 1.78,             // standing height
  crouchHeight: 1.0,        // height while crouching / sliding
  eyeStand: 1.62,           // camera height when standing
  eyeCrouch: 0.88,          // camera height when crouching
  eyeSlide: 0.76,           // camera height when sliding

  walkSpeed: 6.0,
  sprintSpeed: 9.5,         // hold Shift
  crouchSpeed: 3.2,

  groundAccel: 75,          // how fast you reach your running speed (m/s²)
  groundDecel: 65,          // how fast you stop when you let go of the keys
  overspeedFriction: 7,     // when faster than sprint (slide, rocket...), speed bleeds off this slowly
  turnRate: 16,             // how quickly fast momentum turns toward your input on the ground
  airAccel: 30,             // air steering strength (can't add speed, only turn / brake)
  maxHorizontal: 24,        // hard horizontal speed limit

  gravityUp: 22,            // gravity while rising (a bit floaty)
  gravityDown: 34,          // gravity while falling (heavier = snappy landings)
  maxFallSpeed: 40,

  jumpSpeed: 8.2,           // ~1.5 m jump
  airJumpSpeed: 7.0,        // double jump (also redirects you toward your input)
  coyoteTime: 0.12,         // you can still jump this long after running off a ledge
  jumpBufferTime: 0.15,     // a jump pressed this early before landing still happens
  stepUp: 0.4,              // you walk up ledges this high without jumping

  slideMinSpeed: 5.5,       // need at least this speed to start a slide (else you just crouch)
  slideBoost: 2.5,          // speed added when a slide starts
  slideMinBoostedSpeed: 11, // a slide always starts at least this fast
  slideFriction: 3,         // speed lost per second while sliding
  slideMaxTime: 1.6,        // the longest slide, if you keep holding slide
  slideMinTime: 0.3,        // let go of slide after this and you stand up again
  slideCooldown: 0.4,       // stops slide-spamming for free speed
};

export const WALL = {
  attachMinSpeed: 4,        // need this much horizontal speed to catch a wall
  attachMaxUpSpeed: 5,      // can catch the wall while rising slower than this
  attachLift: 1.5,          // small upward pop when you catch a wall
  attachMaxPop: 4,          // upper limit of that pop
  maxTime: 2.0,             // longest possible wall run
  gravityScale: 0.3,        // you feel 30% of gravity while on the wall
  maxSlideDown: 4.5,        // fastest you slide down a wall
  jumpUp: 5.5,              // wall jump: upward speed
  jumpOut: 5.5,             // wall jump: push away from the wall
  airLockTime: 0.3,         // after a wall jump, air steering is off this long (so you reach the other wall)
  cooldown: 0.22,           // can't re-catch a wall for this long after leaving one
  reach: 0.8,               // how far beyond your body a wall is caught
  hugSpeed: 7,              // how fast a wall run pulls you in against the wall (m/s): a quick glide, not a jump
  magnetReach: 1.8,         // sprinting in the air this close to a wall pulls you onto it
  magnetSpeed: 4,           // ...at this speed (so first person doesn't need perfect distance)
  minWallHeight: 1.2,       // shorter things aren't wall-runnable
  maxRoll: 0.17,            // camera lean while wall running
  // wall-run speed = PLAYER.sprintSpeed (and you must hold sprint)
};

export const BAZOOKA = {
  cooldown: 0.35,           // seconds between shots
  rocketSpeed: 70,          // how fast a rocket leaves the tube (the rocket-jump distances depend on it)
  rocketGravity: 16,        // rockets fall in an arc (m/s²): aim a little high for far targets
  rocketRadius: 0.16,       // the rocket is much bigger than the old bullet
  rocketLife: 4,
  explosionRadius: 5.0,
  fullStrengthRadius: 1.2,  // blasts this close push at full strength
  assistWindow: 0,          // Easy: a downward shot this soon after jumping explodes on the ground you left (0 = off)
  blastSideways: 1.0,       // how much of a blast's push is sideways (Easy lowers it so you keep your speed)
  upBias: 0.5,              // blasts lean upward, so a shot near you lifts you
  playerKnockback: 6.5,     // speed added to you by a point-blank explosion
  fireKick: 2.5,            // firing on the ground pushes you backward this much
  airKick: 3.0,                          // firing in the AIR pushes you harder (aim down = extra jump height)
  airBoosts: 2,             // strong air kicks per jump (refill on landing / catching a wall)
  furnitureImpulse: 45,
  maxUpSpeed: 12.5,         // limit on upward launch speed (a rocket jump peaks ~3.5 m)
  airBlastScale: 0.6,       // explosions push you only 60% as hard while you're in the air
  // Rocket jumps are AIMED: jump, look down at your feet and fire.
};

export const CAMERA = {
  fov: 90,
  sensitivity: 0.0022,      // mouse look speed
  pitchLimit: Math.PI / 2 - 0.05,
  quickTurnTime: 0.1,       // X: turn 180° in this many seconds
  thirdPersonDistance: 3.4,
  thirdPersonHeight: 0.7,
};

export const SIM = {
  fixedStep: 1 / 120,       // physics runs at a steady 120 steps per second
  maxFrameTime: 0.1,        // after a long hitch, don't try to catch up more than this
};
