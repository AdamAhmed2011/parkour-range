// ============================================================================
// compliments.ts — a (punny) pat on the back when you skip a platform.
// Race.ts notices the skip; the game shows one of these.
// ============================================================================

/** Skipped one platform. */
const ONE = [
  'Hop-tastic!', 'Leap-tacular!', 'Jump-ressive!', 'Un-be-leap-able!', 'Skip-tacular!',
  'Platform-tastic!', 'Gap-tastic!', 'Leaps and bounds!', 'Spring-credible!', 'Bound to impress!',
  'Hop-portunist!', 'Sky-high five!', 'Fan-hop-stic!', 'Jump-ing for joy!', 'Hop on top of it!',
  'Leap of fame!', 'Speedy Gon-zoom!', 'Hop-timistic!', 'Air-mazing!', 'Step? Skipped it!',
];
/** Skipped two or more. */
const MANY = [
  'Hop, skip AND jump!', 'Plat-FORGET-about-it!', 'Leap year!', 'Two-step? No-step!',
  'Skip-per of the year!', 'Shortcut-ie pie!', 'Gap-ocalypse!', 'Super-sonic-hop!',
  'Skip-tionally good!', 'Over-ach-leaper!', 'Floor? What floor?', 'Fast and the Furi-hop!',
];

let last = '';

/** A compliment for skipping `n` platforms (never the same one twice in a row). */
export function compliment(n: number): { title: string; sub: string } {
  const list = n >= 2 ? MANY : ONE;
  let pick = last;
  while (pick === last) pick = list[Math.floor(Math.random() * list.length)];
  last = pick;
  return { title: pick, sub: n >= 2 ? `skipped ${n} platforms!` : 'skipped a platform' };
}
