import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { FACE_VALUES, topFace } from './faces';

export interface ThrowParams {
  /** Horizontal throw direction (normalized-ish); x is right, z is toward viewer. */
  dirX: number;
  dirZ: number;
  /** 0..1 throw strength. */
  strength: number;
}

const TRAY_SIZE = 10;
const WALL_HEIGHT = 6;
const DIE_SIZE = 1.7;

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
  private rolling = false;
  private settleFrames = 0;
  private rollStartedAt = 0;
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

    // Visible tray floor (subtle felt look), walls stay invisible
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x14532d,
      roughness: 0.95,
      transparent: true,
      opacity: 0.92,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(TRAY_SIZE * 0.71, 48), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(TRAY_SIZE * 0.71, 0.28, 12, 64),
      new THREE.MeshStandardMaterial({ color: 0x7c4a21, roughness: 0.6 }),
    );
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = 0.12;
    this.scene.add(rim);

    // Physics world
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -34, 0) });
    this.world.allowSleep = false;
    (this.world.solver as CANNON.GSSolver).iterations = 12;

    const groundMat = new CANNON.Material('ground');
    const dieMat = new CANNON.Material('die');
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(groundMat, dieMat, { friction: 0.35, restitution: 0.42 }),
    );

    const ground = new CANNON.Body({ type: CANNON.Body.STATIC, material: groundMat });
    ground.addShape(new CANNON.Plane());
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(ground);

    // Four invisible walls slightly inside the visible rim
    const wallDist = TRAY_SIZE * 0.62;
    const wallDefs: [CANNON.Vec3, number][] = [
      [new CANNON.Vec3(wallDist, WALL_HEIGHT / 2, 0), -Math.PI / 2],
      [new CANNON.Vec3(-wallDist, WALL_HEIGHT / 2, 0), Math.PI / 2],
      [new CANNON.Vec3(0, WALL_HEIGHT / 2, wallDist), Math.PI],
      [new CANNON.Vec3(0, WALL_HEIGHT / 2, -wallDist), 0],
    ];
    for (const [pos, yRot] of wallDefs) {
      const wall = new CANNON.Body({ type: CANNON.Body.STATIC, material: groundMat });
      wall.addShape(new CANNON.Plane());
      wall.position.copy(pos);
      wall.quaternion.setFromEuler(0, yRot, 0);
      this.world.addBody(wall);
    }
    // Ceiling keeps wild throws inside
    const ceiling = new CANNON.Body({ type: CANNON.Body.STATIC, material: groundMat });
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
    this.resize();
    this.lastTime = performance.now();
    requestAnimationFrame(this.tick);
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const size = Math.min(parent.clientWidth, parent.clientHeight);
    if (size > 0) {
      this.renderer.setSize(size, size, false);
      this.camera.aspect = 1;
      this.camera.updateProjectionMatrix();
    }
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
    this.rollStartedAt = performance.now();
    this.onRollStart?.();

    const len = Math.hypot(params.dirX, params.dirZ) || 1;
    const dx = params.dirX / len;
    const dz = params.dirZ / len;
    const strength = Math.min(Math.max(params.strength, 0.25), 1);

    // Start from the side opposite the throw direction, up in the air
    const startDist = TRAY_SIZE * 0.45;
    this.dieBody.position.set(-dx * startDist, 4.5 + Math.random() * 1.5, -dz * startDist);
    this.dieBody.quaternion.setFromEuler(
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
    );

    const speed = 9 + strength * 15;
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
    if (!this.rolling) return;
    const v = this.dieBody.velocity.length();
    const av = this.dieBody.angularVelocity.length();
    const elapsed = performance.now() - this.rollStartedAt;

    if (v < 0.12 && av < 0.12 && elapsed > 500) {
      this.settleFrames += 1;
    } else {
      this.settleFrames = 0;
    }

    const settled = this.settleFrames > 18;
    const timedOut = elapsed > 8000;
    if (!settled && !timedOut) return;

    const { value, alignment } = topFace(this.dieBody.quaternion);
    if (alignment < 0.98 && !timedOut) {
      // Leaning against a wall or another edge case: nudge it back into play.
      this.settleFrames = 0;
      const p = this.dieBody.position;
      this.dieBody.velocity.set(-p.x * 0.6, 5, -p.z * 0.6);
      this.dieBody.angularVelocity.set(Math.random() * 8 - 4, 0, Math.random() * 8 - 4);
      return;
    }

    this.rolling = false;
    const resolve = this.resolveRoll;
    this.resolveRoll = null;
    resolve?.(value);
  }

  private tick = (time: number): void => {
    if (this.disposed) return;
    const dt = Math.min((time - this.lastTime) / 1000, 1 / 20);
    this.lastTime = time;
    this.world.step(1 / 120, dt, 6);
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
