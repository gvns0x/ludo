/**
 * Die face mapping for BoxGeometry material order [+X, -X, +Y, -Y, +Z, -Z].
 * Chosen so opposite faces sum to 7 like a real die.
 */
export const FACE_VALUES = [1, 6, 2, 5, 3, 4] as const;

export const FACE_NORMALS: [number, number, number][] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** Rotate a local vector by a quaternion, returning the world-space Y component. */
function worldUpComponent(q: QuatLike, v: [number, number, number]): number {
  const { x, y, z, w } = q;
  const [vx, vy, vz] = v;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  // world v = v + w*t + cross(q.xyz, t); only Y is needed
  return vy + w * ty + (z * tx - x * tz);
}

/**
 * Which face value points up for a die with the given orientation.
 * Returns the value plus how aligned that face is with straight-up (0..1);
 * alignment below ~0.99 means the die is resting tilted.
 */
export function topFace(q: QuatLike): { value: number; alignment: number } {
  let best = 0;
  let bestUp = -Infinity;
  for (let i = 0; i < 6; i++) {
    const up = worldUpComponent(q, FACE_NORMALS[i]);
    if (up > bestUp) {
      bestUp = up;
      best = i;
    }
  }
  return { value: FACE_VALUES[best], alignment: bestUp };
}
