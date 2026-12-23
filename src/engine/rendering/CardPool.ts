import * as THREE from "three";
import type { InstanceGroup } from "../ecosystem/DistributionManager";
import type { Uniforms } from "../materials/MaterialFactory";
import { type CullState, Layer, RECORD, type Reach, Runs, fadeSpans } from "./InstancePool";

/** One tree variant as the card shader sees it. */
export interface CardKind {
  group: InstanceGroup;
  slot: number;
  halfWidth: number;
  halfHeight: number;
  center: number;
  /** Leaf pigments; the trait vector may change live. */
  leaf: Uniforms;
  /** Distances of every detail level of the tree; the card is the last. */
  levels: Reach[];
}

const CELL = 16;
/** Texels per variant in the trait texture: size, fade, spring, summer, autumn, leaf traits. */
export const CARD_TEXELS = 6;

/**
 * Every distant tree of the forest in one instanced draw, whatever its species. Beyond the last mesh
 * level hundreds of cards overlap in a thin band below the horizon; drawn front to back, the depth test
 * rejects the hidden ones. Drawn species by species, as before, nearly all of them were shaded.
 */
export class CardPool {
  readonly object = new THREE.Group();
  readonly traits: THREE.DataTexture;
  visible = 0;
  private layer: Layer;
  private runs = new Runs();
  private records: Float32Array;
  private kindOf: Uint16Array;
  private radius: Float32Array;
  private cells: Float32Array;
  private ranges: Uint32Array;
  private order: Float64Array;
  private near: Float64Array;
  private far: Float64Array;
  private flex = 0;

  constructor(
    private kinds: CardKind[],
    slots: number,
    geometry: THREE.BufferGeometry,
    material: (traits: THREE.DataTexture) => THREE.Material,
    order: number,
  ) {
    const total = kinds.reduce((a, k) => a + k.group.count, 0);
    this.near = new Float64Array(kinds.length);
    this.far = new Float64Array(kinds.length);
    this.traits = new THREE.DataTexture(new Float32Array(slots * CARD_TEXELS * 4), CARD_TEXELS, slots, THREE.RGBAFormat, THREE.FloatType);
    this.records = new Float32Array(total * RECORD);
    this.kindOf = new Uint16Array(total);
    this.radius = new Float32Array(total);

    // Merge all variants, then sort them into shared cells.
    const code = new Float64Array(total);
    let n = 0;
    kinds.forEach(({ group }) => {
      for (let i = 0; i < group.count; i++, n++) {
        const x = Math.floor(group.matrices[i * RECORD + 12] / CELL) + 2048;
        const z = Math.floor(group.matrices[i * RECORD + 14] / CELL) + 2048;
        code[n] = (x * 4096 + z) * 2 ** 24 + n;
      }
    });
    code.sort();
    const starts = new Uint32Array(kinds.length + 1);
    kinds.forEach((k, i) => (starts[i + 1] = starts[i] + k.group.count));
    const cells: number[] = [];
    const ranges: number[] = [];
    let start = 0;
    for (let i = 0; i < total; i++) {
      const flat = code[i] % 2 ** 24;
      let kind = 0;
      while (starts[kind + 1] <= flat) kind++;
      const { group, slot, halfWidth, halfHeight } = kinds[kind];
      const s = (flat - starts[kind]) * RECORD;
      const d = i * RECORD;
      for (let k = 0; k < RECORD; k++) this.records[d + k] = group.matrices[s + k];
      this.records[d + 15] = slot;
      this.kindOf[i] = kind;
      this.flex = Math.max(this.flex, group.matrices[s + 11]);
      const m = this.records;
      this.radius[i] = Math.hypot(halfWidth * Math.hypot(m[d], m[d + 1], m[d + 2]), halfHeight * Math.hypot(m[d + 4], m[d + 5], m[d + 6]));
      if (i === total - 1 || Math.floor(code[i + 1] / 2 ** 24) !== Math.floor(code[i] / 2 ** 24)) {
        const box = new THREE.Box3();
        const v = new THREE.Vector3();
        let reach = 0;
        for (let k = start; k <= i; k++) {
          const o = k * RECORD;
          const c = kinds[this.kindOf[k]].center;
          box.expandByPoint(v.set(m[o + 12] + m[o + 4] * c, m[o + 13] + m[o + 5] * c, m[o + 14] + m[o + 6] * c));
          reach = Math.max(reach, this.radius[k]);
        }
        const middle = box.getCenter(v);
        cells.push(middle.x, middle.y, middle.z, box.min.distanceTo(box.max) / 2 + reach);
        ranges.push(start, i - start + 1);
        start = i + 1;
      }
    }
    this.cells = new Float32Array(cells);
    this.ranges = new Uint32Array(ranges);
    this.order = new Float64Array(ranges.length / 2);
    this.layer = new Layer([{ geometry, material: material(this.traits) }], this.object, order, total);
    for (const mesh of this.layer.meshes) mesh.receiveShadow = true;
    this.refresh();
  }

  /** Rewrites the pigments after a live change of season or hue. */
  refresh() {
    const out = this.traits.image.data as Float32Array;
    for (const k of this.kinds) {
      const o = k.slot * CARD_TEXELS * 4;
      out[o] = k.halfWidth;
      out[o + 1] = k.halfHeight;
      out[o + 2] = k.center;
      (["uSpring", "uSummer", "uAutumn"] as const).forEach((name, i) => (k.leaf[name].value as THREE.Vector3).toArray(out, o + 8 + i * 4));
      (k.leaf.uLeafTraits.value as THREE.Vector4).toArray(out, o + 20);
    }
    this.traits.needsUpdate = true;
  }

  private fades(state: CullState) {
    const out = this.traits.image.data as Float32Array;
    let changed = false;
    this.kinds.forEach((k, i) => {
      const span = fadeSpans(k.levels, state).pop()!;
      this.near[i] = span.fade[0];
      this.far[i] = span.fade[3];
      for (let c = 0; c < 4; c++) {
        const o = k.slot * CARD_TEXELS * 4 + 4 + c;
        const v = Math.fround(span.fade[c]);
        if (out[o] !== v) {
          out[o] = v;
          changed = true;
        }
      }
    });
    if (changed) this.traits.needsUpdate = true;
  }

  update(state: CullState) {
    this.fades(state);
    const { cells, ranges, records: m, order } = this;
    const p = state.planes;
    const sway = state.gale * state.treeFlex * this.flex * 0.5;
    let nearest = Infinity;
    let farthest = 0;
    for (let i = 0; i < this.near.length; i++) {
      nearest = Math.min(nearest, this.near[i]);
      farthest = Math.max(farthest, this.far[i]);
    }
    let n = 0;
    for (let i = 0; i < ranges.length / 2; i++) {
      const x = cells[i * 4];
      const y = cells[i * 4 + 1];
      const z = cells[i * 4 + 2];
      const r = cells[i * 4 + 3];
      const d = Math.hypot(x - state.x, y - state.y, z - state.z);
      if (d + r + state.slack < nearest || d - r - state.slack > farthest) continue;
      const bound = r + sway + state.slack + state.turn * (d + r);
      let inside = true;
      for (let k = 0; k < 24 && inside && state.culling; k += 4) inside = p[k] * x + p[k + 1] * y + p[k + 2] * z + p[k + 3] >= -bound;
      if (inside) order[n++] = Math.floor(d * 8) * 65536 + i;
    }
    order.subarray(0, n).sort();
    this.runs.reset();
    for (let o = 0; o < n; o++) {
      const cell = order[o] % 65536;
      const start = ranges[cell * 2];
      const end = start + ranges[cell * 2 + 1];
      for (let i = start; i < end; i++) {
        const k = i * RECORD;
        const kind = this.kindOf[i];
        const d = Math.hypot(m[k + 12] - state.x, m[k + 13] - state.y, m[k + 14] - state.z);
        if (d + state.slack <= this.near[kind] || d - state.slack >= this.far[kind]) continue;
        const c = this.kinds[kind].center;
        const x = m[k + 12] + m[k + 4] * c;
        const y = m[k + 13] + m[k + 5] * c;
        const z = m[k + 14] + m[k + 6] * c;
        const bound = this.radius[i] + sway + state.slack + state.turn * d;
        let inside = true;
        for (let q = 0; q < 24 && inside && state.culling; q += 4) inside = p[q] * x + p[q + 1] * y + p[q + 2] * z + p[q + 3] >= -bound;
        if (inside) this.runs.push(i, 1);
      }
    }
    this.layer.commit(this.runs, m);
    this.visible = this.runs.total;
  }

  dispose() {
    for (const mesh of this.layer.meshes) (mesh.material as THREE.Material).dispose();
    this.layer.dispose();
    this.traits.dispose();
    this.object.removeFromParent();
  }
}
