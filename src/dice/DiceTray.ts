import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { FACE_VALUES, nearestFlatQuaternion, topFace } from './faces';

export interface ThrowParams {
  /** Horizontal throw direction (normalized-ish); x is right, z is toward viewer. */
  dirX: number;
  dirZ: number;
  /** 0..1 throw strength. */
  strength: number;
}

const WALL_HEIGHT = 6;
const DIE_SIZE = 1.7;
/** Simulation time scale: >1 makes the dice tumble and settle faster. */
const SIM_SPEED = 1.45;
/** Keep the walls this far inside the visible edge so the die never clips. */
const TRAY_MARGIN = DIE_SIZE * 0.9;

const PIP_LAYOUTS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [-1, 1], [1, -1], [1, 1]],
  5: [[-1, -1], [-1, 1], [0, 0], [1, -1], [1, 1]],
  6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]],
};

function makeFaceTexture(value: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Ivory face with soft rounded-corner shading
  ctx.fillStyle = '#f7f3e9';
  ctx.fillRect(0, 0, size, size);
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.3, size / 2, size / 2, size * 0.75);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(1, 'rgba(120,110,90,0.35)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const pipR = size * 0.075;
  const spread = size * 0.24;
  ctx.fillStyle = '#2b2118';
  for (const [px, py] of PIP_LAYOUTS[value]) {
    const cx = size / 2 + px * spread;
    const cy = size / 2 + py * spread;
    ctx.beginPath();
    ctx.arc(cx, cy, pipR, 0, Math.PI * 2);
    ctx.fill();
    // pip highlight
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath();
    ctx.arc(cx - pipR * 0.3, cy - pipR * 0.3, pipR * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2b2118';
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function traceRoundedRect(path: THREE.Path, hw: number, hh: number, r: number): void {
  path.moveTo(-hw + r, -hh);
  path.lineTo(hw - r, -hh);
  path.quadraticCurveTo(hw, -hh, hw, -hh + r);
  path.lineTo(hw, hh - r);
  path.quadraticCurveTo(hw, hh, hw - r, hh);
  path.lineTo(-hw + r, hh);
  path.quadraticCurveTo(-hw, hh, -hw, hh - r);
  path.lineTo(-hw, -hh + r);
  path.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
}

/**
 * A physics dice tray: Three.js rendering + cannon-es simulation.
 * The die is thrown with an impulse, tumbles, bounces off invisible walls,
 * and the settled top face is read from the rigid body orientation.
 */
export class DiceTray {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private world: CANNON.World;
  private dieBody: CANNON.Body;
  private dieMesh: THREE.Mesh;
  private floorMesh: THREE.Mesh | null = null;
  private rimMesh: THREE.Mesh | null = null;
  private floorMat: THREE.MeshStandardMaterial;
  private rimMat: THREE.MeshStandardMaterial;
  private walls: CANNON.Body[] = [];
  private trayHx = 5;
  private trayHz = 5;
  /** Ground-level half-extents of the area visible through the camera. */
  private visHx = 6.5;
  private visHz = 6.5;
  private rolling = false;
  private settleFrames = 0;
  /** Frames the die has been nearly at rest but tilted (leaning on a wall). */
  private leanFrames = 0;
  private rollStartedAt = 0;
  /** How many times we tipped a leaning die back into play this roll. */
  private tiltFixes = 0;
  /** Final micro-animation easing a tilted die onto the nearest flat face. */
  private settleEase: {
    fromQ: THREE.Quaternion;
    toQ: THREE.Quaternion;
    fromP: THREE.Vector3;
    toP: THREE.Vector3;
    start: number;
    duration: number;
  } | null = null;
  private resolveRoll: ((value: number) => void) | null = null;
  private lastTime = 0;
  private disposed = false;

  onRollStart: (() => void) | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    this.camera.position.set(0, 15.5, 4.2);
    this.camera.lookAt(0, 0, 0);

    const ambient = new THREE.AmbientLight(0xffffff, 0.9);
    this.scene.add(ambient);
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(4, 12, 5);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    dir.shadow.camera.left = -8;
    dir.shadow.camera.right = 8;
    dir.shadow.camera.top = 8;
    dir.shadow.camera.bottom = -8;
    this.scene.add(dir);

    // Tray materials; floor/rim geometry is (re)built to fit the canvas in resize()
    this.floorMat = new THREE.MeshStandardMaterial({
      color: 0x14532d,
      roughness: 0.95,
      transparent: true,
      opacity: 0.92,
    });
    this.rimMat = new THREE.MeshStandardMaterial({ color: 0x7c4a21, roughness: 0.6 });

    // Physics world
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -34, 0) });
    this.world.allowSleep = false;
    (this.world.solver as CANNON.GSSolver).iterations = 12;

    const groundMat = new CANNON.Material('ground');
    const dieMat = new CANNON.Material('die');
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(groundMat, dieMat, { friction: 0.35, restitution: 0.42 }),
    );
    // Near-frictionless walls: the die can't get enough grip to rest leaning
    // against one, so it slides down and tips onto a flat face instead.
    const wallMat = new CANNON.Material('wall');
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(wallMat, dieMat, { friction: 0.01, restitution: 0.35 }),
    );

    const ground = new CANNON.Body({ type: CANNON.Body.STATIC, material: groundMat });
    ground.addShape(new CANNON.Plane());
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(ground);

    // Four invisible walls; aligned with the camera frustum in updateWalls()
    for (let i = 0; i < 4; i++) {
      const wall = new CANNON.Body({ type: CANNON.Body.STATIC, material: wallMat });
      wall.addShape(new CANNON.Plane());
      this.world.addBody(wall);
      this.walls.push(wall);
    }
    // Ceiling keeps wild throws inside
    const ceiling = new CANNON.Body({ type: CANNON.Body.STATIC, material: wallMat });
    ceiling.addShape(new CANNON.Plane());
    ceiling.position.set(0, WALL_HEIGHT + 2, 0);
    ceiling.quaternion.setFromEuler(Math.PI / 2, 0, 0);
    this.world.addBody(ceiling);

    // The die
    const half = DIE_SIZE / 2;
    this.dieBody = new CANNON.Body({
      mass: 1,
      material: dieMat,
      shape: new CANNON.Box(new CANNON.Vec3(half, half, half)),
      angularDamping: 0.12,
      linearDamping: 0.02,
    });
    this.dieBody.position.set(0, half, 0);
    this.world.addBody(this.dieBody);

    const materials = FACE_VALUES.map(
      (v) =>
        new THREE.MeshStandardMaterial({
          map: makeFaceTexture(v),
          roughness: 0.35,
          metalness: 0.05,
        }),
    );
    this.dieMesh = new THREE.Mesh(new THREE.BoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE), materials);
    this.dieMesh.castShadow = true;
    this.dieMesh.receiveShadow = true;
    this.scene.add(this.dieMesh);

    this.syncMesh();
    this.rebuildTray(this.trayHx, this.trayHz);
    this.updateWalls();
    this.resize();
    this.lastTime = performance.now();
    requestAnimationFrame(this.tick);
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    // Fit the tray to the patch of ground the camera can actually see,
    // so the whole throwing area is on screen (nothing cut off).
    const { hx, hz } = this.visibleGroundExtents();
    this.visHx = hx;
    this.visHz = hz;
    this.rebuildTray(Math.max(hx - TRAY_MARGIN, 3), Math.max(hz - TRAY_MARGIN, 3));
    this.updateWalls();
  }

  /** Half-extents of the ground plane (y=0) visible through the camera. */
  private visibleGroundExtents(): { hx: number; hz: number } {
    this.camera.updateMatrixWorld();
    let hx = Infinity;
    let hz = Infinity;
    const v = new THREE.Vector3();
    const cam = this.camera.position;
    for (const [nx, ny] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      v.set(nx, ny, 0.5).unproject(this.camera).sub(cam);
      const t = -cam.y / v.y;
      hx = Math.min(hx, Math.abs(cam.x + v.x * t));
      hz = Math.min(hz, Math.abs(cam.z + v.z * t));
    }
    return { hx, hz };
  }

  /**
   * Align the invisible walls with the camera's frustum side planes, pulled
   * inward by a margin. Unlike vertical walls at the visible floor edges,
   * these keep the die inside the view at any height: what's visible at
   * ground level is wider than what's visible mid-air, and a bouncing die
   * near a vertical wall could leave the screen.
   */
  private updateWalls(): void {
    this.camera.updateMatrixWorld();
    const cam = this.camera.position;
    const ray = (nx: number, ny: number) =>
      new THREE.Vector3(nx, ny, 0.5).unproject(this.camera).sub(cam).normalize();
    const sides: [THREE.Vector3, THREE.Vector3][] = [
      [ray(-1, -1), ray(-1, 1)], // left
      [ray(1, -1), ray(1, 1)], // right
      [ray(-1, 1), ray(1, 1)], // far (top of the canvas)
      [ray(-1, -1), ray(1, -1)], // near (bottom of the canvas)
    ];
    const toCenter = cam.clone().negate();
    const q = new THREE.Quaternion();
    const zAxis = new THREE.Vector3(0, 0, 1);
    sides.forEach(([a, b], i) => {
      const normal = new THREE.Vector3().crossVectors(a, b).normalize();
      if (normal.dot(toCenter) < 0) normal.negate();
      q.setFromUnitVectors(zAxis, normal);
      const wall = this.walls[i];
      wall.quaternion.set(q.x, q.y, q.z, q.w);
      // The plane passes through the camera; push it inward by the margin.
      wall.position.set(
        cam.x + normal.x * TRAY_MARGIN,
        cam.y + normal.y * TRAY_MARGIN,
        cam.z + normal.z * TRAY_MARGIN,
      );
    });
  }

  /** (Re)build the visible floor + rim to the given half-extents. */
  private rebuildTray(hx: number, hz: number): void {
    this.trayHx = hx;
    this.trayHz = hz;

    if (this.floorMesh) {
      this.floorMesh.geometry.dispose();
      this.scene.remove(this.floorMesh);
    }
    if (this.rimMesh) {
      this.rimMesh.geometry.dispose();
      this.scene.remove(this.rimMesh);
    }

    const corner = Math.min(1.6, hx, hz);
    const floorShape = new THREE.Shape();
    traceRoundedRect(floorShape, hx + 0.3, hz + 0.3, corner);
    this.floorMesh = new THREE.Mesh(new THREE.ShapeGeometry(floorShape, 16), this.floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.receiveShadow = true;
    this.scene.add(this.floorMesh);

    const frame = new THREE.Shape();
    traceRoundedRect(frame, hx + 0.8, hz + 0.8, corner + 0.4);
    const hole = new THREE.Path();
    traceRoundedRect(hole, hx + 0.3, hz + 0.3, corner);
    frame.holes.push(hole);
    this.rimMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(frame, { depth: 0.5, bevelEnabled: false, curveSegments: 16 }),
      this.rimMat,
    );
    this.rimMesh.rotation.x = -Math.PI / 2;
    this.rimMesh.position.y = 0.02;
    this.rimMesh.castShadow = true;
    this.scene.add(this.rimMesh);
  }

  get isRolling(): boolean {
    return this.rolling;
  }

  /**
   * Throw the die. Resolves with the settled face value (1-6).
   */
  throw(params: ThrowParams): Promise<number> {
    if (this.rolling) return Promise.reject(new Error('already rolling'));
    this.rolling = true;
    this.settleFrames = 0;
    this.leanFrames = 0;
    this.tiltFixes = 0;
    this.settleEase = null;
    this.rollStartedAt = performance.now();
    this.onRollStart?.();

    const len = Math.hypot(params.dirX, params.dirZ) || 1;
    const dx = params.dirX / len;
    const dz = params.dirZ / len;
    const strength = Math.min(Math.max(params.strength, 0.25), 1);

    // Start from the side opposite the throw direction, up in the air.
    // The visible area shrinks with height (perspective), so scale the
    // start offset down to stay on screen at the spawn height.
    const startY = 4.5 + Math.random() * 1.5;
    const shrink = (this.camera.position.y - startY) / this.camera.position.y;
    this.dieBody.position.set(
      -dx * Math.max(this.visHx * shrink - TRAY_MARGIN * 1.6, 1),
      startY,
      -dz * Math.max(this.visHz * shrink - TRAY_MARGIN * 1.6, 1),
    );
    this.dieBody.quaternion.setFromEuler(
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
    );

    const speed = 11 + strength * 17;
    this.dieBody.velocity.set(dx * speed, -3 - strength * 3, dz * speed);
    const spin = 14 + strength * 22;
    this.dieBody.angularVelocity.set(
      (Math.random() - 0.5) * spin,
      (Math.random() - 0.5) * spin * 0.5,
      (Math.random() - 0.5) * spin,
    );
    this.dieBody.wakeUp();

    return new Promise<number>((resolve) => {
      this.resolveRoll = resolve;
    });
  }

  private syncMesh(): void {
    this.dieMesh.position.copy(this.dieBody.position as unknown as THREE.Vector3);
    this.dieMesh.quaternion.copy(this.dieBody.quaternion as unknown as THREE.Quaternion);
  }

  private checkSettled(): void {
    if (!this.rolling || this.settleEase) return;
    const v = this.dieBody.velocity.length();
    const av = this.dieBody.angularVelocity.length();
    const elapsed = performance.now() - this.rollStartedAt;
    const timedOut = elapsed > 6000;

    const { value, alignment } = topFace(this.dieBody.quaternion);
    const tilted = alignment < 0.98;

    // Catch a die coming to rest tilted (leaning on a wall) while it still
    // has a little residual motion, so the tip-over blends into the roll
    // instead of firing after the die has visibly stopped.
    if (tilted && v < 0.6 && av < 0.6 && elapsed > 350) {
      this.leanFrames += 1;
    } else {
      this.leanFrames = 0;
    }

    if (v < 0.15 && av < 0.15 && elapsed > 350) {
      this.settleFrames += 1;
    } else {
      this.settleFrames = 0;
    }

    if (!timedOut && this.leanFrames > 4 && this.tiltFixes < 2) {
      // Gently roll the die off the wall, like it teetered and fell inward.
      this.tiltFixes += 1;
      this.leanFrames = 0;
      this.settleFrames = 0;
      this.tipOffWall();
      return;
    }

    const settled = this.settleFrames > 10;
    if (!settled && !timedOut) return;

    if (tilted) {
      // Still tilted after tip-overs (or out of time): guarantee a clean
      // result by easing the die onto its nearest flat face.
      this.beginSettleEase();
      return;
    }

    this.rolling = false;
    const resolve = this.resolveRoll;
    this.resolveRoll = null;
    resolve?.(value);
  }

  /**
   * Tip a leaning die away from the wall with a small hop and a tumbling
   * rotation toward the tray center — the way a die teetering on an edge
   * falls over, not a jump across the tray.
   */
  private tipOffWall(): void {
    const p = this.dieBody.position;
    const len = Math.hypot(p.x, p.z) || 1;
    const dx = -p.x / len;
    const dz = -p.z / len;
    const push = 1.4 + Math.random() * 0.5;
    this.dieBody.velocity.set(dx * push, 1.6 + Math.random() * 0.6, dz * push);
    // Angular velocity that rolls the die in the push direction (d cross up),
    // with a touch of randomness so repeated tips don't look identical.
    const roll = 3.2 + Math.random() * 1.2;
    this.dieBody.angularVelocity.set(
      -dz * roll + (Math.random() - 0.5),
      0,
      dx * roll + (Math.random() - 0.5),
    );
  }

  /** Start a short animation that rotates the die onto its nearest flat face. */
  private beginSettleEase(): void {
    const bq = this.dieBody.quaternion;
    const fromQ = new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w);
    const flat = nearestFlatQuaternion(bq);
    const toQ = new THREE.Quaternion(flat.x, flat.y, flat.z, flat.w);
    // Take the short way around.
    if (fromQ.dot(toQ) < 0) toQ.set(-toQ.x, -toQ.y, -toQ.z, -toQ.w);

    const half = DIE_SIZE / 2;
    const p = this.dieBody.position;
    const fromP = new THREE.Vector3(p.x, p.y, p.z);
    const toP = new THREE.Vector3(
      THREE.MathUtils.clamp(p.x, -(this.trayHx - half), this.trayHx - half),
      half,
      THREE.MathUtils.clamp(p.z, -(this.trayHz - half), this.trayHz - half),
    );

    // Small corrections finish quickly; a die on its edge takes a beat longer.
    const duration = 140 + (fromQ.angleTo(toQ) / (Math.PI / 4)) * 240;
    this.settleEase = { fromQ, toQ, fromP, toP, start: performance.now(), duration };
  }

  private stepSettleEase(time: number): void {
    const e = this.settleEase!;
    const t = Math.min((time - e.start) / e.duration, 1);
    const s = t * t * (3 - 2 * t); // smoothstep
    const q = new THREE.Quaternion().slerpQuaternions(e.fromQ, e.toQ, s);
    const p = new THREE.Vector3().lerpVectors(e.fromP, e.toP, s);
    this.dieBody.quaternion.set(q.x, q.y, q.z, q.w);
    this.dieBody.position.set(p.x, p.y, p.z);
    this.dieBody.velocity.setZero();
    this.dieBody.angularVelocity.setZero();
    if (t < 1) return;

    this.settleEase = null;
    this.rolling = false;
    const resolve = this.resolveRoll;
    this.resolveRoll = null;
    resolve?.(topFace(this.dieBody.quaternion).value);
  }

  private tick = (time: number): void => {
    if (this.disposed) return;
    const dt = Math.min((time - this.lastTime) / 1000, 1 / 20);
    this.lastTime = time;
    this.world.step(1 / 120, dt * SIM_SPEED, 8);
    if (this.settleEase) this.stepSettleEase(time);
    this.syncMesh();
    this.checkSettled();
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.tick);
  };

  dispose(): void {
    this.disposed = true;
    this.renderer.dispose();
  }
}
