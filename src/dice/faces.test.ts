import { describe, expect, it } from 'vitest';
import { FACE_VALUES, nearestFlatQuaternion, topFace } from './faces';

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

function quatFromAxisAngle(axis: [number, number, number], angle: number) {
  const half = angle / 2;
  const s = Math.sin(half);
  return { x: axis[0] * s, y: axis[1] * s, z: axis[2] * s, w: Math.cos(half) };
}

describe('die face readout', () => {
  it('opposite faces sum to 7', () => {
    expect(FACE_VALUES[0] + FACE_VALUES[1]).toBe(7);
    expect(FACE_VALUES[2] + FACE_VALUES[3]).toBe(7);
    expect(FACE_VALUES[4] + FACE_VALUES[5]).toBe(7);
  });

  it('identity orientation shows +Y face (2)', () => {
    const { value, alignment } = topFace(IDENTITY);
    expect(value).toBe(2);
    expect(alignment).toBeCloseTo(1);
  });

  it('rolling 90deg about Z brings +X or -X up', () => {
    // Rotating +90deg about Z maps +X to +Y, so face 1... let's verify:
    // Rz(90): x-axis -> y-axis, so local +X points up -> value 1
    const q = quatFromAxisAngle([0, 0, 1], Math.PI / 2);
    expect(topFace(q).value).toBe(1);
    const qNeg = quatFromAxisAngle([0, 0, 1], -Math.PI / 2);
    expect(topFace(qNeg).value).toBe(6);
  });

  it('rolling 90deg about X brings a Z face up', () => {
    // Rx(90): +Z -> +Y? Rx(90) maps z-axis to... (0,0,1) -> (0,-1,0). So -Z is up -> 4
    const q = quatFromAxisAngle([1, 0, 0], Math.PI / 2);
    expect(topFace(q).value).toBe(4);
    const qNeg = quatFromAxisAngle([1, 0, 0], -Math.PI / 2);
    expect(topFace(qNeg).value).toBe(3);
  });

  it('180deg about X brings -Y up (5)', () => {
    const q = quatFromAxisAngle([1, 0, 0], Math.PI);
    expect(topFace(q).value).toBe(5);
  });

  it('reports poor alignment for a tilted die', () => {
    const q = quatFromAxisAngle([0, 0, 1], Math.PI / 4);
    expect(topFace(q).alignment).toBeLessThan(0.9);
  });
});

function mulQuat(a: ReturnType<typeof quatFromAxisAngle>, b: ReturnType<typeof quatFromAxisAngle>) {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

describe('nearestFlatQuaternion', () => {
  it('leaves an already-flat orientation unchanged', () => {
    const q = quatFromAxisAngle([0, 0, 1], Math.PI / 2);
    const flat = nearestFlatQuaternion(q);
    expect(topFace(flat).alignment).toBeCloseTo(1);
    expect(topFace(flat).value).toBe(topFace(q).value);
  });

  it('snaps a slightly tilted die to a fully flat pose with the same top face', () => {
    for (const axis of [[1, 0, 0], [0, 0, 1]] as [number, number, number][]) {
      const base = quatFromAxisAngle([0, 1, 0], 0.7);
      const tilt = quatFromAxisAngle(axis, 0.25); // ~14deg lean, like resting on a wall
      const q = mulQuat(tilt, base);
      const flat = nearestFlatQuaternion(q);
      expect(topFace(flat).alignment).toBeCloseTo(1);
      expect(topFace(flat).value).toBe(topFace(q).value);
    }
  });

  it('returns a unit quaternion for arbitrary orientations', () => {
    for (let i = 0; i < 50; i++) {
      const q = mulQuat(
        quatFromAxisAngle([1, 0, 0], Math.random() * Math.PI * 2),
        mulQuat(
          quatFromAxisAngle([0, 1, 0], Math.random() * Math.PI * 2),
          quatFromAxisAngle([0, 0, 1], Math.random() * Math.PI * 2),
        ),
      );
      const flat = nearestFlatQuaternion(q);
      const len = Math.hypot(flat.x, flat.y, flat.z, flat.w);
      expect(len).toBeCloseTo(1);
      expect(topFace(flat).alignment).toBeCloseTo(1);
    }
  });
});
