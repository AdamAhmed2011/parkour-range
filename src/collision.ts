// ============================================================================
// collision.ts — the boxes the player can stand on / bump into.
//
// The player doesn't use the physics engine (cannon) for movement; instead it
// is a capsule that is pushed out of axis-aligned boxes ("AABBs"). That gives
// tight, predictable controls, which matter more than realism for parkour.
// ============================================================================

/** An axis-aligned box: everything between min and max on each axis. */
export interface Box {
  minX: number; maxX: number;
  minY: number; maxY: number;
  minZ: number; maxZ: number;
  /** a wall you can't wall-run on (indoor room walls: only the marked wall-run walls are runnable) */
  noRun?: boolean;
}

/** Box from a centre point and full sizes. */
export function boxFromCentre(x: number, y: number, z: number, sx: number, sy: number, sz: number): Box {
  return {
    minX: x - sx / 2, maxX: x + sx / 2,
    minY: y - sy / 2, maxY: y + sy / 2,
    minZ: z - sz / 2, maxZ: z + sz / 2,
  };
}

/** Does a circle of radius r at (x, z) overlap the box when seen from above? */
export function overlapsXZ(b: Box, x: number, z: number, r: number): boolean {
  return x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r;
}

/** Is the point inside the box (grown by `pad` on every side)? */
export function containsPoint(b: Box, x: number, y: number, z: number, pad = 0): boolean {
  return x > b.minX - pad && x < b.maxX + pad &&
         y > b.minY - pad && y < b.maxY + pad &&
         z > b.minZ - pad && z < b.maxZ + pad;
}
