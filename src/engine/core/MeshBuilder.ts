/** Renderer-agnostic geometry construction. Runs in workers, so it has no Three.js dependency. */

export type V3 = [number, number, number];

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const mad = (a: V3, b: V3, s: number): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.sqrt(dot(a, a));
export const norm = (a: V3): V3 => {
  const l = len(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
};
export const mix3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Rodrigues rotation of v around unit axis k. */
export const rotate = (v: V3, k: V3, angle: number): V3 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kv = cross(k, v);
  const d = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * d, v[1] * c + kv[1] * s + k[1] * d, v[2] * c + kv[2] * s + k[2] * d];
};
/** Any unit vector perpendicular to a unit vector. */
export const perp = (a: V3): V3 => norm(Math.abs(a[1]) < 0.9 ? cross(a, [0, 1, 0]) : cross(a, [1, 0, 0]));

export interface GeometryData {
  position: Float32Array;
  normal: Int8Array;
  uv: Float32Array;
  /** trunk weight, branch weight, phase, flutter weight. */
  wind: Uint8Array;
  /** ambient occlusion, then per-material channels. */
  data: Uint8Array;
  color?: Uint8Array;
  index: Uint32Array;
}

export type Wind = [number, number, number, number];
export type Data = [number, number, number, number];

export class MeshBuilder {
  position: number[] = [];
  normal: number[] = [];
  uv: number[] = [];
  wind: number[] = [];
  data: number[] = [];
  color: number[] = [];
  index: number[] = [];

  constructor(private colored = false) {}

  get count(): number {
    return this.position.length / 3;
  }

  vertex(p: V3, n: V3, u: number, v: number, wind: Wind, data: Data, color?: V3): number {
    const id = this.position.length / 3;
    this.position.push(p[0], p[1], p[2]);
    this.normal.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.wind.push(wind[0], wind[1], wind[2], wind[3]);
    this.data.push(data[0], data[1], data[2], data[3]);
    if (this.colored) {
      const c = color ?? [1, 1, 1];
      this.color.push(c[0], c[1], c[2]);
    }
    return id;
  }

  tri(a: number, b: number, c: number) {
    this.index.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number) {
    this.index.push(a, b, c, a, c, d);
  }

  finish(): GeometryData {
    const n = this.count;
    const normal = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) normal[i * 4 + c] = Math.max(-127, Math.min(127, Math.round(this.normal[i * 3 + c] * 127)));
    }
    const pack = (src: number[]) => {
      const out = new Uint8Array(src.length);
      for (let i = 0; i < src.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(src[i] * 255)));
      return out;
    };
    let color: Uint8Array | undefined;
    if (this.colored) {
      color = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) {
        // Square-root encoding keeps dark botanical colours free of banding.
        for (let c = 0; c < 3; c++) color[i * 4 + c] = Math.max(0, Math.min(255, Math.round(Math.sqrt(Math.max(0, this.color[i * 3 + c])) * 255)));
        color[i * 4 + 3] = 255;
      }
    }
    return {
      position: new Float32Array(this.position),
      normal,
      uv: new Float32Array(this.uv),
      wind: pack(this.wind),
      data: pack(this.data),
      color,
      index: new Uint32Array(this.index),
    };
  }
}

export interface TubePoint {
  p: V3;
  r: number;
  wind: Wind;
  ao: number;
}

export interface TubeOptions {
  sides: number;
  /** World length of one texture repeat. */
  texture?: number;
  /** Radius multiplier as a function of ring angle and point index. */
  shape?: (angle: number, point: number) => number;
  color?: V3;
  rand?: number;
  kind?: number;
  cap?: boolean;
}

/** Sweeps an irregular tapered tube along a path using parallel-transported frames. */
export function addTube(b: MeshBuilder, path: TubePoint[], o: TubeOptions) {
  if (path.length < 2) return;
  const sides = o.sides;
  const tex = o.texture ?? 1;
  const repeats = Math.max(1, Math.round((2 * Math.PI * path[0].r) / tex));
  let dir = norm(sub(path[1].p, path[0].p));
  let side = perp(dir);
  let along = 0;
  let previous = -1;
  for (let i = 0; i < path.length; i++) {
    const next = i < path.length - 1 ? norm(sub(path[i + 1].p, path[i].p)) : dir;
    const tangent = i === 0 ? next : norm(add(dir, next));
    side = norm(sub(side, mul(tangent, dot(side, tangent))));
    const other = cross(tangent, side);
    if (i > 0) along += len(sub(path[i].p, path[i - 1].p));
    const first = b.count;
    const slope = i < path.length - 1 ? (path[i].r - path[i + 1].r) / Math.max(1e-4, len(sub(path[i + 1].p, path[i].p))) : 0;
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const k = o.shape ? o.shape(s === sides ? 0 : a, i) : 1;
      const radial: V3 = add(mul(side, Math.cos(a)), mul(other, Math.sin(a)));
      const n = norm(mad(radial, tangent, Math.max(-0.6, Math.min(0.6, slope))));
      const height = Math.min(1, Math.max(0, path[i].p[1] / 4));
      b.vertex(
        mad(path[i].p, radial, path[i].r * k),
        n,
        (s / sides) * repeats,
        along / tex,
        path[i].wind,
        [path[i].ao, o.kind ?? height, Math.min(1, path[i].r * 2), o.rand ?? 0],
        o.color,
      );
    }
    if (previous >= 0) {
      for (let s = 0; s < sides; s++) b.quad(previous + s, previous + s + 1, first + s + 1, first + s);
    }
    previous = first;
    dir = next;
  }
  if (o.cap) {
    const last = path[path.length - 1];
    const c = b.vertex(mad(last.p, dir, last.r * 0.35), dir, 0.5, along / tex, last.wind, [last.ao, o.kind ?? 0.5, 0, o.rand ?? 0], o.color);
    for (let s = 0; s < sides; s++) b.tri(previous + s, previous + s + 1, c);
  }
}

export type LeafProfile = (t: number) => number;

export const PROFILE: Record<string, LeafProfile> = {
  oval: (t) => Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.97 + 0.02)), 0.75),
  lance: (t) => Math.pow(t, 0.55) * Math.pow(1 - t, 0.85) * 1.95,
  strap: (t) => Math.min(1, 0.55 + t * 2) * Math.pow(1 - t, 0.45),
  round: (t) => Math.sqrt(Math.max(0, 1 - Math.pow(t * 2 - 1, 2))),
  petal: (t) => Math.pow(t, 0.6) * Math.sqrt(Math.max(0, 1 - Math.pow(t, 5))) * 1.05,
  broad: (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.62),
};

export interface LeafOptions {
  base: V3;
  dir: V3;
  normal: V3;
  length: number;
  width: number;
  profile: LeafProfile;
  segments: number;
  /** Total bend along the blade in radians; positive droops away from the normal. */
  curl: number;
  /** V-shaped cupping across the midrib. */
  cup?: number;
  color: V3;
  tip?: V3;
  /** Material channel: 0 stem, 0.25 leaf, 0.5 petal, 0.75 pinna, 1 centre. */
  kind: number;
  wind: Wind;
  flutter?: number;
  /** Additional trunk-weight gained toward the tip. */
  sway?: number;
  ao?: number;
  aoTip?: number;
  rand?: number;
  /** 0 keeps geometric normals, 1 uses the supplied shading normal. */
  shade?: number;
  shadeNormal?: V3;
}

/** Curved, cupped leaf blade with a true botanical silhouette. */
export function addLeaf(b: MeshBuilder, o: LeafOptions) {
  let dir = norm(o.dir);
  let n = norm(sub(o.normal, mul(dir, dot(o.normal, dir))));
  const side = cross(dir, n);
  let p: V3 = o.base;
  const cup = o.cup ?? 0.15;
  const step = o.length / o.segments;
  let previous = -1;
  for (let i = 0; i <= o.segments; i++) {
    const t = i / o.segments;
    const w = o.profile(t) * o.width * 0.5;
    const wind: Wind = [o.wind[0] + (o.sway ?? 0) * t, o.wind[1], o.wind[2], Math.min(1, o.wind[3] + (o.flutter ?? 1) * t)];
    const color = o.tip ? mix3(o.color, o.tip, t) : o.color;
    const ao = (o.ao ?? 1) + ((o.aoTip ?? o.ao ?? 1) - (o.ao ?? 1)) * t;
    const data: Data = [ao, o.kind, t, o.rand ?? 0];
    const lift = mul(n, w * cup);
    const soft = (tilt: number): V3 => {
      const g = norm(mad(n, side, tilt));
      return o.shade && o.shadeNormal ? norm(mix3(g, o.shadeNormal, o.shade)) : g;
    };
    const id = b.count;
    if (i === o.segments && w < o.width * 0.02) {
      b.vertex(p, soft(0), 0.5, 1, wind, data, color);
      if (previous >= 0) {
        b.tri(previous, previous + 1, id);
        b.tri(previous + 1, previous + 2, id);
      }
      break;
    }
    b.vertex(add(mad(p, side, -w), lift), soft(cup * 1.4), 0, t, wind, data, color);
    b.vertex(p, soft(0), 0.5, t, wind, data, color);
    b.vertex(add(mad(p, side, w), lift), soft(-cup * 1.4), 1, t, wind, data, color);
    if (previous >= 0) {
      b.quad(previous, previous + 1, id + 1, id);
      b.quad(previous + 1, previous + 2, id + 2, id + 1);
    }
    previous = id;
    dir = rotate(dir, side, -o.curl / o.segments);
    n = rotate(n, side, -o.curl / o.segments);
    p = mad(p, dir, step);
  }
}
