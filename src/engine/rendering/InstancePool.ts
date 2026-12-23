import * as THREE from "three";
import type { InstanceGroup } from "../ecosystem/DistributionManager";
import type { FadeUniform } from "../materials/VegetationMaterials";
import { ANYWHERE, type MeshBounds } from "./gpu";

export interface PoolPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

/** End of a detail level in metres, before the global detail and render multipliers. */
export interface Reach {
  far: number;
  /** Width of the dithered cross-fade that ends at `far`. */
  band: number;
  /** Which user multiplier stretches `far`. */
  scale: "lod" | "render";
}

export interface PoolLevel extends Reach {
  parts: PoolPart[];
  fade: FadeUniform;
  order: number;
}

export interface PoolShadow {
  parts: PoolPart[];
  range: number;
}

/** View state shared by every pool for one culling pass. */
export interface CullState {
  x: number;
  y: number;
  z: number;
  /** Six inward-facing view-frustum planes. */
  planes: Float32Array;
  culling: boolean;
  lod: number;
  render: number;
  /** Camera travel (metres) and turn (radians) tolerated before the next cull; widens every test. */
  slack: number;
  turn: number;
  shadowDistance: number;
  shadowNear: number;
  /** For each cascade, the part of the view frustum whose surfaces sample it. */
  receivers: Float32Array[];
  /** Unit vector towards the sun. */
  sunX: number;
  sunY: number;
  sunZ: number;
  /** Lowest ground anywhere. Shadows end there at the latest. */
  floor: number;
  /** Largest wind speed the field can reach, and the flexibility multipliers for trees and plants. */
  gale: number;
  treeFlex: number;
  plantFlex: number;
}

export const RECORD = 16;
/** Horizontal reach within which a cell's own lowest ground is a valid end for its shadows. */
export const FLOOR_REACH = 24;

/** Growable list of (start, count) instance runs. Adjacent runs merge, so copies stay long. */
export class Runs {
  data = new Uint32Array(512);
  length = 0;
  total = 0;
  reset() {
    this.length = 0;
    this.total = 0;
  }
  push(start: number, count: number) {
    const n = this.length;
    this.total += count;
    if (n && this.data[n - 2] + this.data[n - 1] === start) {
      this.data[n - 1] += count;
      return;
    }
    if (n === this.data.length) {
      const grown = new Uint32Array(n * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data[n] = start;
    this.data[n + 1] = count;
    this.length = n + 2;
  }
}

// Culling is synchronous, so every pool borrows the same scratch lists.
const levelRuns = [new Runs(), new Runs(), new Runs()];
const shadowRuns = [new Runs(), new Runs()];
let kept = { cell: new Int32Array(256), distance: new Float64Array(256), partial: new Uint8Array(256) };
const spanNear = new Float64Array(3);
const spanFar = new Float64Array(3);
const hit: number[] = [];
const whole: boolean[] = [];

/**
 * Cross-fade distances of consecutive levels: fade-in start and end, fade-out start and end.
 * The incoming level dithers in while the outgoing one is still solid, and only then does the outgoing
 * one dither out. Complementary dithering of two meshes whose leaf gaps differ let the sky through
 * both, which read as smeared, see-through trees.
 */
export function fadeSpans(levels: Reach[], state: CullState): { fade: [number, number, number, number] }[] {
  let previousFar = -10;
  let previousBand = 1;
  return levels.map((level) => {
    const far = Math.max(level.far * (level.scale === "lod" ? state.lod : state.render), previousFar);
    const band = Math.min(level.band, far * 0.4);
    const near = previousFar - previousBand;
    const fade: [number, number, number, number] = [near, near + previousBand * 0.5, far - band * 0.5, far];
    previousFar = far;
    previousBand = band;
    return { fade };
  });
}

/** Length of a shadow volume from height y to the lowest ground it can reach. */
function shadowLength(y: number, local: number, floor: number, sun: number, reach: number): number {
  const near = Math.max(0, y - local) / sun;
  return near < reach ? near : Math.max(0, y - floor) / sun;
}

/** One draw list: the visible records of a pool for a single detail level or shadow cascade. */
export class Layer {
  readonly meshes: THREE.InstancedMesh[];
  count = 0;
  private records: THREE.InstancedBufferAttribute;
  private shown = new Uint32Array(0);
  private shownLength = -1;

  constructor(
    parts: PoolPart[],
    parent: THREE.Object3D,
    order: number,
    private limit: number,
  ) {
    this.records = this.allocate(Math.min(limit, 8));
    this.meshes = parts.map((p) => {
      const m = new THREE.InstancedMesh(p.geometry, p.material, 0);
      m.instanceMatrix = this.records;
      m.boundingSphere = ANYWHERE;
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.visible = false;
      m.renderOrder = order;
      parent.add(m);
      return m;
    });
  }

  private allocate(capacity: number) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * RECORD), RECORD);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  }

  /** Publishes a run list. An unchanged list costs one comparison: no copy and no upload. */
  commit(runs: Runs, source: Float32Array) {
    const { data, length } = runs;
    if (length === this.shownLength) {
      let same = true;
      for (let i = 0; i < length && same; i++) same = this.shown[i] === data[i];
      if (same) return;
    }
    if (this.shown.length < length) this.shown = new Uint32Array(Math.ceil(length * 1.25));
    this.shown.set(length < data.length ? data.subarray(0, length) : data);
    this.shownLength = length;
    this.count = runs.total;

    if (runs.total > this.records.count) {
      // Buffers follow what is actually visible instead of reserving room for the whole forest.
      for (const m of this.meshes) m.dispose();
      this.records = this.allocate(Math.min(this.limit, Math.ceil(runs.total * 1.4)));
      for (const m of this.meshes) m.instanceMatrix = this.records;
    }
    const out = this.records.array as Float32Array;
    let d = 0;
    for (let i = 0; i < length; i += 2) {
      let s = data[i] * RECORD;
      for (const end = s + data[i + 1] * RECORD; s < end; ) out[d++] = source[s++];
    }
    if (d) {
      this.records.clearUpdateRanges();
      this.records.addUpdateRange(0, d);
      this.records.needsUpdate = true;
    }
    for (const m of this.meshes) {
      m.count = this.count;
      m.visible = this.count > 0;
    }
  }

  dispose() {
    for (const m of this.meshes) {
      m.removeFromParent();
      m.dispose();
    }
  }
}

/**
 * Renders every instance of one mesh variant. Instances live in spatial cells. Cells wholly inside
 * the view and one detail level are taken as blocks; only cells that straddle a boundary are resolved
 * plant by plant. Everything skipped is something the shader would have discarded or the rasteriser
 * clipped, so the image does not depend on the culling.
 */
export class InstancePool {
  readonly object = new THREE.Group();
  /** Shadow casters for the near and the far cascade; parented outside the visible scene. */
  readonly casters = [new THREE.Group(), new THREE.Group()];
  private layers: Layer[] = [];
  private shadows: Layer[] = [];
  private records: Float32Array;
  /** Lowest ground near each cell. */
  private floors: Float32Array;
  private reach: number;
  private middle: number;
  private top: number;
  private flex = 0;
  private mid: number;
  private half: number;
  private radius: number;
  visible = 0;

  constructor(
    readonly group: InstanceGroup,
    private levels: PoolLevel[],
    private shadowSpec: PoolShadow | null,
    /** Exact extent of the mesh at unit scale. */
    bounds: MeshBounds,
    lowestGround: (x: number, z: number) => number,
  ) {
    this.object.name = group.key;
    this.mid = (bounds.low + bounds.high) / 2;
    this.half = (bounds.high - bounds.low) / 2;
    this.radius = bounds.radius;
    const n = group.count;
    const m = (this.records = group.matrices);
    let stretch = 0;
    let girth = 0;
    for (let i = 0; i < n; i++) {
      const k = i * RECORD;
      girth = Math.max(girth, Math.hypot(m[k], m[k + 1], m[k + 2]));
      stretch = Math.max(stretch, Math.hypot(m[k + 4], m[k + 5], m[k + 6]));
      this.flex = Math.max(this.flex, group.inst[i * 4 + 2]);
      for (let c = 0; c < 4; c++) m[k + c * 4 + 3] = group.inst[i * 4 + c];
    }
    // The traits now live in the records.
    group.inst = new Float32Array(0);
    this.top = bounds.high * stretch;
    const low = Math.min(0, bounds.low * stretch);
    this.middle = (this.top + low) / 2;
    // Leaning individuals swing their crown sideways, which the bounding sphere already covers.
    this.reach = Math.hypot(bounds.radius * girth, (this.top - low) / 2);

    const cells = group.cells;
    this.floors = new Float32Array(cells.length / 4);
    if (shadowSpec) for (let i = 0; i < this.floors.length; i++) this.floors[i] = lowestGround(cells[i * 4], cells[i * 4 + 2]);

    for (const level of levels) {
      const layer = new Layer(level.parts, this.object, level.order, n);
      for (const mesh of layer.meshes) mesh.receiveShadow = true;
      this.layers.push(layer);
    }
    if (shadowSpec) {
      for (const parent of this.casters) {
        const layer = new Layer(shadowSpec.parts, parent, 0, n);
        for (const mesh of layer.meshes) {
          mesh.castShadow = true;
          mesh.customDepthMaterial = mesh.material as THREE.Material;
        }
        this.shadows.push(layer);
      }
    }
  }

  /** Farthest the wind can carry any part of the largest individual. */
  private sway(state: CullState) {
    const h = this.top;
    const s = state.gale;
    if (this.group.kind === "plant") return Math.min(h * 0.8, h * s * state.plantFlex * 0.65 * this.flex) + h * s * 0.25 + s * 0.05;
    return s * state.treeFlex * this.flex * (h * h * 0.0026 + h * 0.0135 + 1.1) + s * 0.3 + 0.05;
  }

  update(state: CullState) {
    const { cells, ranges } = this.group;
    const levels = this.levels;
    const depth = levels.length;
    let last = 0;
    fadeSpans(levels, state).forEach(({ fade }, l) => {
      levels[l].fade.value.set(...fade);
      spanNear[l] = fade[0];
      spanFar[l] = last = fade[3];
      levelRuns[l].reset();
    });
    const casting = this.shadowSpec ? Math.min(this.shadowSpec.range, state.shadowDistance) : 0;
    shadowRuns[0].reset();
    shadowRuns[1].reset();

    const total = ranges.length / 2;
    if (kept.cell.length < total) kept = { cell: new Int32Array(total * 2), distance: new Float64Array(total * 2), partial: new Uint8Array(total * 2) };
    const { cell: list, distance, partial } = kept;
    const sway = this.sway(state);
    const { planes: p, culling, slack, turn } = state;
    const base = this.reach + sway + slack;
    let n = 0;
    for (let i = 0; i < total; i++) {
      const k = i * 4;
      const spread = cells[k + 3];
      const x = cells[k];
      const z = cells[k + 2];
      const dx = x - state.x;
      const dy = cells[k + 1] - state.y;
      const dz = z - state.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const drawn = d - spread - slack <= last;
      const casts = d - spread < casting;
      if (!drawn && !casts) continue;
      const bound = spread + base + turn * (d + spread);
      // 0: outside the view, 1: wholly inside, 2: straddles its border.
      let view = drawn ? 1 : 0;
      if (view && culling) {
        const y = cells[k + 1] + this.middle;
        for (let q = 0; q < 24; q += 4) {
          const side = p[q] * x + p[q + 1] * y + p[q + 2] * z + p[q + 3];
          if (side < -bound) {
            view = 0;
            break;
          }
          if (side < bound) view = 2;
        }
      }
      if (casts) this.cast(state, i, ranges[i * 2], ranges[i * 2 + 1], d, spread, bound, sway);
      if (!view) continue;
      // Kept nearest first, so early depth rejection spares hidden fragments. Lists are short.
      let at = n++;
      while (at > 0 && distance[at - 1] > d) {
        distance[at] = distance[at - 1];
        list[at] = list[at - 1];
        partial[at] = partial[at - 1];
        at--;
      }
      distance[at] = d;
      list[at] = i;
      partial[at] = view - 1;
    }
    for (let o = 0; o < n; o++) {
      const i = list[o];
      this.select(state, ranges[i * 2], ranges[i * 2 + 1], distance[o], cells[i * 4 + 3], depth, partial[o] === 1, sway);
    }

    this.visible = 0;
    for (let l = 0; l < depth; l++) {
      this.layers[l].commit(levelRuns[l], this.records);
      this.visible += levelRuns[l].total;
    }
    for (let c = 0; c < this.shadows.length; c++) this.shadows[c].commit(shadowRuns[c], this.records);
  }

  /** Sorts one visible cell into the detail levels it touches. */
  private select(state: CullState, start: number, count: number, d: number, spread: number, depth: number, partial: boolean, sway: number) {
    const slack = state.slack;
    let single = !partial;
    let touched = 0;
    for (let l = 0; l < depth; l++) {
      hit[l] = d + spread + slack >= spanNear[l] && d - spread - slack <= spanFar[l] ? 1 : 0;
      whole[l] = d - spread - slack > spanNear[l] && d + spread + slack < spanFar[l];
      if (hit[l]) {
        touched++;
        if (!whole[l]) single = false;
      }
    }
    if (!touched) return;
    if (single) {
      for (let l = 0; l < depth; l++) if (hit[l]) levelRuns[l].push(start, count);
      return;
    }
    const m = this.records;
    for (let i = start; i < start + count; i++) {
      const k = i * RECORD;
      const dx = m[k + 12] - state.x;
      const dy = m[k + 13] - state.y;
      const dz = m[k + 14] - state.z;
      const e = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (partial && !this.overlaps(state.planes, k, 0, 0, 0, sway + slack + state.turn * e)) continue;
      for (let l = 0; l < depth; l++) if (hit[l] && (whole[l] || (e + slack > spanNear[l] && e - slack < spanFar[l]))) levelRuns[l].push(i, 1);
    }
  }

  /** Keeps casters whose shadow volume reaches a visible surface that samples the given cascade. */
  private cast(state: CullState, cell: number, start: number, count: number, d: number, spread: number, bound: number, sway: number) {
    const cells = this.group.cells;
    const near = d - spread < state.shadowNear;
    if (!state.culling) {
      if (near) shadowRuns[0].push(start, count);
      shadowRuns[1].push(start, count);
      return;
    }
    const level = Math.sqrt(Math.max(0, 1 - state.sunY * state.sunY));
    const sun = Math.max(0.02, state.sunY);
    const local = this.floors[cell];
    const reach = (FLOOR_REACH - spread) / Math.max(1e-6, level);
    const x = cells[cell * 4];
    const y = cells[cell * 4 + 1] + this.middle;
    const z = cells[cell * 4 + 2];
    const length = shadowLength(cells[cell * 4 + 1] + this.top + spread, local, state.floor, sun, reach);
    const wide = bound + 0.5 + state.turn * length;
    for (let c = near ? 0 : 1; c < 2; c++) {
      const p = state.receivers[c];
      let inside = true;
      let partial = false;
      for (let k = 0; k < 24; k += 4) {
        const a = p[k] * x + p[k + 1] * y + p[k + 2] * z + p[k + 3];
        const b = a - (p[k] * state.sunX + p[k + 1] * state.sunY + p[k + 2] * state.sunZ) * length;
        if (Math.max(a, b) < -wide) {
          inside = false;
          break;
        }
        if (Math.min(a, b) < wide) partial = true;
      }
      if (!inside) continue;
      if (!partial) {
        shadowRuns[c].push(start, count);
        continue;
      }
      const m = this.records;
      for (let i = start; i < start + count; i++) {
        const k = i * RECORD;
        const run = shadowLength(m[k + 13] + this.top, local, state.floor, sun, reach);
        const margin = sway + state.slack + 0.5 + state.turn * (d + spread + run);
        if (this.overlaps(p, k, -state.sunX * run, -state.sunY * run, -state.sunZ * run, margin)) shadowRuns[c].push(i, 1);
      }
    }
  }

  /** Bounding cylinder of one instance, swept along (sx, sy, sz), against six planes. */
  private overlaps(p: Float32Array, k: number, sx: number, sy: number, sz: number, margin: number): boolean {
    const m = this.records;
    const { mid, half, radius } = this;
    const ax = m[k + 4];
    const ay = m[k + 5];
    const az = m[k + 6];
    const cx = m[k + 12] + ax * mid;
    const cy = m[k + 13] + ay * mid;
    const cz = m[k + 14] + az * mid;
    const r = radius * Math.sqrt(m[k] * m[k] + m[k + 1] * m[k + 1] + m[k + 2] * m[k + 2]);
    const along = ax * ax + ay * ay + az * az;
    for (let q = 0; q < 24; q += 4) {
      const nx = p[q];
      const ny = p[q + 1];
      const nz = p[q + 2];
      const na = nx * ax + ny * ay + nz * az;
      const sweep = nx * sx + ny * sy + nz * sz;
      const side = nx * cx + ny * cy + nz * cz + p[q + 3] + (sweep > 0 ? sweep : 0);
      // Most instances clear a plane by more than their full size; only close calls need the exact extent.
      if (side >= 0) continue;
      if (side + Math.abs(na) * half + r * Math.sqrt(Math.max(0, 1 - (na * na) / along)) < -margin) return false;
    }
    return true;
  }

  dispose() {
    for (const l of [...this.layers, ...this.shadows]) l.dispose();
    this.object.removeFromParent();
    for (const g of this.casters) g.removeFromParent();
  }
}
