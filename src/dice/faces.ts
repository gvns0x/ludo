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

/** Rotate a local vector by a quaternion. */
function rotateVec(q: QuatLike, v: [number, number, number]): [number, number, number] {
  const { x, y, z, w } = q;
  const [vx, vy, vz] = v;
  // t = 2 * cross(q.xyz, v); world v = v + w*t + cross(q.xyz, t)
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [
    vx + w * tx + (y * tz - z * ty),
    vy + w * ty + (z * tx - x * tz),
    vz + w * tz + (x * ty - y * tx),
  ];
}

/** Rotate a local vector by a quaternion, returning the world-space Y component. */
function worldUpComponent(q: QuatLike, v: [number, number, number]): number {
  return rotateVec(q, v)[1];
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

/** Snap a world-space direction to the dominant axis, skipping `exclude` (-1 for none). */
function dominantAxis(v: [number, number, number], exclude: number): { axis: number; sign: number } {
  let axis = -1;
  let mag = -Infinity;
  for (let i = 0; i < 3; i++) {
    if (i === exclude) continue;
    if (Math.abs(v[i]) > mag) {
      mag = Math.abs(v[i]);
      axis = i;
    }
  }
  return { axis, sign: v[axis] >= 0 ? 1 : -1 };
}

function axisVec({ axis, sign }: { axis: number; sign: number }): [number, number, number] {
  const v: [number, number, number] = [0, 0, 0];
  v[axis] = sign;
  return v;
}

/**
 * The nearest "flat" orientation for a die: the closest rotation whose local
 * axes are aligned with the world axes (i.e. resting squarely on a face).
 */
export function nearestFlatQuaternion(q: QuatLike): QuatLike {
  const dx = dominantAxis(rotateVec(q, [1, 0, 0]), -1);
  const dy = dominantAxis(rotateVec(q, [0, 1, 0]), dx.axis);
  const x = axisVec(dx);
  const y = axisVec(dy);
  // Right-handed: z = x cross y (exact, entries are 0/±1)
  const z: [number, number, number] = [
    x[1] * y[2] - x[2] * y[1],
    x[2] * y[0] - x[0] * y[2],
    x[0] * y[1] - x[1] * y[0],
  ];

  // Rotation matrix with columns [x y z] -> quaternion (Shepperd's method).
  const m00 = x[0], m01 = y[0], m02 = z[0];
  const m10 = x[1], m11 = y[1], m12 = z[1];
  const m20 = x[2], m21 = y[2], m22 = z[2];
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return { w: 0.25 / s, x: (m21 - m12) * s, y: (m02 - m20) * s, z: (m10 - m01) * s };
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    return { w: (m21 - m12) / s, x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s };
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    return { w: (m02 - m20) / s, x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s };
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
  return { w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s };
}
