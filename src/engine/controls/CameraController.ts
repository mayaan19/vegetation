import * as THREE from "three";
import type { TerrainSampler } from "../terrain/TerrainSampler";

export interface Viewpoint {
  id: string;
  name: string;
  /** x, z, eye height above ground */
  eye: [number, number, number];
  /** x, z, target height above ground at the target */
  look: [number, number, number];
  fov?: number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Free-look camera with terrain collision, smoothed keyboard travel and optional cinematic drift. */
export class CameraController {
  private yaw = 0;
  private pitch = 0;
  private targetYaw = 0;
  private targetPitch = 0;
  private velocity = new THREE.Vector3();
  private dolly = 0;
  private keys = new Set<string>();
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private flight: { t: number; from: THREE.Vector3; to: THREE.Vector3; yaw0: number; yaw1: number; pitch0: number; pitch1: number; fov0: number; fov1: number } | null = null;
  walk = false;
  drift = false;
  private driftTime = 0;
  private cleanup: (() => void)[] = [];
  onInteract: (() => void) | null = null;

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    element: HTMLElement,
  ) {
    camera.rotation.order = "YXZ";
    const on = <K extends keyof HTMLElementEventMap>(target: HTMLElement | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => {
      target.addEventListener(type, fn as EventListener, options);
      this.cleanup.push(() => target.removeEventListener(type, fn as EventListener, options));
    };
    on(element, "pointerdown", (e) => {
      element.setPointerCapture(e.pointerId);
      element.focus({ preventScroll: true });
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.flight = null;
      this.pinch = 0;
      this.onInteract?.();
    });
    on(element, "pointermove", (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pointers.size === 1) {
        const k = (this.camera.fov / 45) * 0.0032;
        this.targetYaw += dx * k;
        this.targetPitch = clamp(this.targetPitch + dy * k, -1.45, 1.45);
      } else {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinch) this.dolly += (d - this.pinch) * 0.05;
        this.pinch = d;
      }
    });
    const release = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      this.pinch = 0;
    };
    on(element, "pointerup", release);
    on(element, "pointercancel", release);
    on(
      element,
      "wheel",
      (e) => {
        e.preventDefault();
        this.flight = null;
        this.dolly -= clamp(e.deltaY, -120, 120) * 0.018;
        this.onInteract?.();
      },
      { passive: false },
    );
    on(window, "keydown", (e) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const moving = /^(Key[WASDQE]|Arrow(Up|Down|Left|Right))$/.test(e.code);
      // Arrow keys keep their normal behaviour while a panel control has focus.
      if (e.code.startsWith("Arrow") && target && target !== document.body && target !== element) return;
      if (moving || e.code.startsWith("Shift")) this.keys.add(e.code);
      if (moving) {
        this.flight = null;
        this.onInteract?.();
        if (e.code.startsWith("Arrow")) e.preventDefault();
      }
    });
    on(window, "keyup", (e) => this.keys.delete(e.code));
    const blur = () => this.keys.clear();
    window.addEventListener("blur", blur);
    this.cleanup.push(() => window.removeEventListener("blur", blur));
  }

  setView(view: Viewpoint, sampler: TerrainSampler, animate: boolean) {
    const [ex, ez, eh] = view.eye;
    const [lx, lz, lh] = view.look;
    const from = new THREE.Vector3(ex, sampler.height(ex, ez) + eh, ez);
    const to = new THREE.Vector3(lx, sampler.height(lx, lz) + lh, lz).sub(from);
    const yaw = Math.atan2(-to.x, -to.z);
    const pitch = Math.atan2(to.y, Math.hypot(to.x, to.z));
    this.velocity.set(0, 0, 0);
    this.dolly = 0;
    this.driftTime = 0;
    if (animate) {
      let delta = (yaw - this.yaw) % (Math.PI * 2);
      if (delta > Math.PI) delta -= Math.PI * 2;
      if (delta < -Math.PI) delta += Math.PI * 2;
      this.flight = { t: 0, from: this.camera.position.clone(), to: from, yaw0: this.yaw, yaw1: this.yaw + delta, pitch0: this.pitch, pitch1: pitch, fov0: this.camera.fov, fov1: view.fov ?? 42 };
    } else {
      this.flight = null;
      this.camera.position.copy(from);
      this.yaw = this.targetYaw = yaw;
      this.pitch = this.targetPitch = pitch;
      this.camera.fov = view.fov ?? 42;
      this.camera.updateProjectionMatrix();
      this.camera.rotation.set(pitch, yaw, 0);
    }
  }

  update(dt: number, sampler: TerrainSampler | null, seconds: number) {
    const cam = this.camera;
    if (this.flight) {
      const f = this.flight;
      f.t = Math.min(1, f.t + dt / 2.4);
      const e = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
      cam.position.lerpVectors(f.from, f.to, e);
      cam.position.y += Math.sin(e * Math.PI) * Math.min(9, f.from.distanceTo(f.to) * 0.1);
      this.yaw = this.targetYaw = f.yaw0 + (f.yaw1 - f.yaw0) * e;
      this.pitch = this.targetPitch = f.pitch0 + (f.pitch1 - f.pitch0) * e;
      cam.fov = f.fov0 + (f.fov1 - f.fov0) * e;
      cam.updateProjectionMatrix();
      if (f.t >= 1) this.flight = null;
    } else {
      const k = 1 - Math.exp(-dt * 14);
      this.yaw += (this.targetYaw - this.yaw) * k;
      this.pitch += (this.targetPitch - this.pitch) * k;
      const has = (...codes: string[]) => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
      const speed = (this.walk ? 2.2 : 7) * (has("ShiftLeft", "ShiftRight") ? 3.2 : 1);
      const ahead = has("KeyW", "ArrowUp") - has("KeyS", "ArrowDown");
      const side = has("KeyD", "ArrowRight") - has("KeyA", "ArrowLeft");
      const rise = this.walk ? 0 : has("KeyE") - has("KeyQ");
      const pitch = this.walk ? 0 : this.pitch;
      const forward = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(this.yaw) * Math.cos(pitch));
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const want = forward.clone().multiplyScalar(ahead).addScaledVector(right, side);
      want.y += rise;
      if (want.lengthSq() > 1) want.normalize();
      this.velocity.lerp(want.multiplyScalar(speed), 1 - Math.exp(-dt * 7));
      cam.position.addScaledVector(this.velocity, dt);
      const roll = this.dolly * (1 - Math.exp(-dt * 7));
      this.dolly -= roll;
      cam.position.addScaledVector(forward, roll);
      if (this.drift && !this.pointers.size && this.velocity.lengthSq() < 0.01) {
        // Slow lateral glide with a counter-rotation holds the subject in frame.
        this.driftTime += dt;
        const a = Math.cos(this.driftTime * 0.11) * 0.17 * dt;
        cam.position.addScaledVector(right, a * 2.4);
        this.targetYaw += a * 0.085;
      }
    }
    if (sampler) {
      cam.position.x = clamp(cam.position.x, -sampler.halfW + 4, sampler.halfW - 4);
      cam.position.z = clamp(cam.position.z, -sampler.halfD + 4, sampler.halfD - 4);
      const ground = Math.max(sampler.height(cam.position.x, cam.position.z), sampler.data.waterLevel);
      if (this.walk && !this.flight) cam.position.y += (ground + 1.68 - cam.position.y) * (1 - Math.exp(-dt * 9));
      else cam.position.y = clamp(cam.position.y, ground + 0.32, ground + 160);
    }
    const breathe = this.drift ? Math.sin(seconds * 0.5) * 0.0011 : 0;
    cam.rotation.set(this.pitch + breathe, this.yaw, 0);
    cam.updateMatrixWorld();
  }

  /** Terrain point under the centre of the view, used to place zones. */
  aim(sampler: TerrainSampler): { x: number; z: number } {
    const d = this.camera.getWorldDirection(new THREE.Vector3());
    const p = this.camera.position.clone();
    for (let i = 0; i < 400; i++) {
      p.addScaledVector(d, 0.4);
      if (p.y < sampler.height(p.x, p.z)) break;
    }
    return { x: clamp(p.x, -sampler.halfW, sampler.halfW), z: clamp(p.z, -sampler.halfD, sampler.halfD) };
  }

  dispose() {
    for (const f of this.cleanup) f();
  }
}
