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
  /** 16-bit whenever the vertex count allows, which covers every species. */
  index: Uint16Array | Uint32Array;
}

export type Wind = [number, number, number, number];
export type Data = [number, number, number, number];

/** Vertex storage that outlives one mesh; a worker recycles it for the next. */
class Store {
  position = new Float32Array(3 * 4096);
  normal = new Int8Array(4 * 4096);
  uv = new Float32Array(2 * 4096);
  wind = new Uint8Array(4 * 4096);
  data = new Uint8Array(4 * 4096);
  color = new Uint8Array(0);
  index = new Uint32Array(3 * 4096);

  growVertices() {
    this.position = enlarge(this.position);
    this.normal = enlarge(this.normal);
    this.uv = enlarge(this.uv);
    this.wind = enlarge(this.wind);
    this.data = enlarge(this.data);
    if (this.color.length) this.color = enlarge(this.color);
  }
}

function enlarge<T extends Float32Array | Int8Array | Uint8Array | Uint32Array>(a: T): T {
  const out = new (a.constructor as new (n: number) => T)(a.length * 2);
  out.set(a);
  return out;
}

/** Idle stores. A tree fills four builders at once, so that many are worth keeping. */
const spare: Store[] = [];

const snorm = (v: number) => Math.max(-127, Math.min(127, Math.round(v * 127)));
const unorm = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
/** Square-root encoding keeps dark botanical colours free of banding. */
const pigment = (v: number) => unorm(Math.sqrt(Math.max(0, v)));

/** Writes vertices straight into their packed GPU layout; nothing is boxed or converted afterwards. */
export class MeshBuilder {
  private store: Store;
  private vertices = 0;
  private corners = 0;

  constructor(private colored = false) {
    this.store = spare.pop() ?? new Store();
    if (colored && this.store.color.length < this.store.wind.length) this.store.color = new Uint8Array(this.store.wind.length);
  }

  get count(): number {
    return this.vertices;
  }

  vertex(p: V3, n: V3, u: number, v: number, wind: Wind, data: Data, color?: V3): number {
    const id = this.vertices++;
    const s = this.store;
    if (id * 4 === s.wind.length) s.growVertices();
    const three = id * 3;
    const four = id * 4;
    s.position[three] = p[0];
    s.position[three + 1] = p[1];
    s.position[three + 2] = p[2];
    s.normal[four] = snorm(n[0]);
    s.normal[four + 1] = snorm(n[1]);
    s.normal[four + 2] = snorm(n[2]);
    s.uv[id * 2] = u;
    s.uv[id * 2 + 1] = v;
    for (let c = 0; c < 4; c++) {
      s.wind[four + c] = unorm(wind[c]);
      s.data[four + c] = unorm(data[c]);
    }
    if (this.colored) {
      s.color[four] = color ? pigment(color[0]) : 255;
      s.color[four + 1] = color ? pigment(color[1]) : 255;
      s.color[four + 2] = color ? pigment(color[2]) : 255;
      s.color[four + 3] = 255;
    }
    return id;
  }

  tri(a: number, b: number, c: number) {
    const s = this.store;
    if (this.corners + 3 > s.index.length) s.index = enlarge(s.index);
    s.index[this.corners++] = a;
    s.index[this.corners++] = b;
    s.index[this.corners++] = c;
  }

  quad(a: number, b: number, c: number, d: number) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** Exact-size copies for the result; the builder hands its storage on and must not be used again. */
  finish(): GeometryData {
    const n = this.vertices;
    const s = this.store;
    const index = s.index.subarray(0, this.corners);
    const out: GeometryData = {
      position: s.position.slice(0, n * 3),
      normal: s.normal.slice(0, n * 4),
      uv: s.uv.slice(0, n * 2),
      wind: s.wind.slice(0, n * 4),
      data: s.data.slice(0, n * 4),
      color: this.colored ? s.color.slice(0, n * 4) : undefined,
      index: n > 65535 ? new Uint32Array(index) : new Uint16Array(index),
    };
    if (spare.length < 4) spare.push(s);
    return out;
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
