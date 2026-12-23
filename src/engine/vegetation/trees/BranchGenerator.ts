import type { TreeParams } from "../../core/Config";
import { type V3, add, cross, dot, len, mad, mul, norm, perp, rotate, sub } from "../../core/MeshBuilder";
import { Noise, clamp, lerp, smoothstep } from "../../core/Noise";
import type { Random } from "../../core/Random";
import type { CrownShape, TreeSpec } from "./TreeSpecies";

/** Growth skeleton. Children always have a larger index than their parent. */
export interface Skeleton {
  p: V3[];
  parent: number[];
  children: number[][];
  radius: number[];
  /** Distance travelled since leaving the trunk. */
  branch: number[];
  phase: number[];
  trunk: boolean[];
  crownCenter: V3;
  crownHeight: number;
  crownRadius: number;
  height: number;
}

export interface Dimensions {
  height: number;
  radius: number;
  crownBase: number;
  trunkRadius: number;
}

/** Relative crown radius from crown base (0) to apex (1). */
export function crownProfile(shape: CrownShape, t: number): number {
  switch (shape) {
    case "dome":
      return t < 0.34 ? lerp(0.62, 1, smoothstep(0, 0.34, t)) : Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.34) / 0.66, 2)));
    case "ovoid":
      return Math.pow(Math.sin(Math.PI * Math.pow(0.05 + t * 0.95, 0.72)), 0.72);
    case "cone":
      return Math.pow(1 - t, 0.88) * smoothstep(-0.03, 0.05, t) + 0.015;
    case "umbrella":
      return Math.pow(Math.sin(Math.PI * Math.pow(0.12 + t * 0.88, 1.12)), 0.5) * lerp(0.72, 1, t);
    case "column":
      return Math.pow(Math.sin(Math.PI * Math.pow(0.1 + t * 0.9, 0.8)), 0.55);
    case "weeping":
      return Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.22) / 0.8, 2)));
    case "mound":
      return Math.sqrt(Math.max(0, 1 - Math.pow(t * 0.98, 2.4)));
    default:
      return Math.pow(Math.sin(Math.PI * Math.pow(0.08 + t * 0.92, 0.86)), 0.6);
  }
}

function emptySkeleton(d: Dimensions): Skeleton {
  const crownHeight = d.height * (1 - d.crownBase);
  return {
    p: [],
    parent: [],
    children: [],
    radius: [],
    branch: [],
    phase: [],
    trunk: [],
    crownCenter: [0, d.height * d.crownBase + crownHeight * 0.42, 0],
    crownHeight,
    crownRadius: d.radius,
    height: d.height,
  };
}

function push(s: Skeleton, p: V3, parent: number, trunk: boolean, phase: number): number {
  const id = s.p.length;
  s.p.push(p);
  s.parent.push(parent);
  s.children.push([]);
  s.radius.push(0);
  s.trunk.push(trunk);
  s.phase.push(phase);
  s.branch.push(trunk || parent < 0 ? 0 : s.branch[parent] + len(sub(p, s.p[parent])));
  if (parent >= 0) s.children[parent].push(id);
  return id;
}

/**
 * Broadleaf growth: a wandering leader followed by space colonisation. Attraction points fill an
 * irregular crown envelope and compete for the nearest growing tip, which yields the asymmetric
 * forks and light-seeking twigs of a real crown.
 */
export function growBroadleaf(spec: TreeSpec, params: TreeParams, d: Dimensions, random: Random): Skeleton {
  const s = emptySkeleton(d);
  const noise = new Noise(Math.floor(random.next() * 1e9));
  const step = spec.step * Math.max(0.55, Math.pow(d.height / spec.height, 0.7));
  const wander = spec.gnarl * params.branchCurvature * params.randomness;

  for (let stem = 0; stem < spec.stems; stem++) {
    const a = (stem / spec.stems) * Math.PI * 2 + random.spread(0.6);
    const lean = spec.stems > 1 ? random.range(0.25, 0.75) : random.range(0, 0.1) * (0.5 + spec.gnarl);
    let dir = norm([Math.cos(a) * lean, 1, Math.sin(a) * lean]);
    const offset = spec.stems > 1 ? spec.trunkRadius * random.range(0.8, 2.4) : 0;
    let p: V3 = [Math.cos(a) * offset, 0, Math.sin(a) * offset];
    let id = push(s, p, -1, true, 0);
    const reach = d.height * spec.leader * random.range(0.9, 1.06);
    const steps = Math.max(3, Math.round(reach / step));
    for (let i = 1; i <= steps; i++) {
      const f = i * 0.21;
      const swirl: V3 = [noise.noise3(f, stem * 7.1, 1.7), 0, noise.noise3(f, 5.3, stem * 3.1 + 8.2)];
      dir = norm(add(add(dir, mul(swirl, 0.42 * wander)), [0, 0.09 + (spec.stems > 1 ? 0 : 0.05), 0]));
      p = mad(p, dir, step);
      id = push(s, p, id, true, 0);
    }
  }

  // Attraction points inside the crown envelope, biased toward the lit outer shell.
  const base = d.height * d.crownBase;
  const crown = d.height - base;
  const count = Math.round(spec.attractors * params.branchCount * lerp(0.75, 1.1, params.age));
  const gaps: [V3, number][] = [];
  for (let i = 0; i < 5; i++) {
    const a = random.range(0, Math.PI * 2);
    gaps.push([
      [Math.cos(a) * d.radius * random.range(0.5, 1), base + crown * random.range(0.05, 0.85), Math.sin(a) * d.radius * random.range(0.5, 1)],
      d.radius * random.range(0.16, 0.34) * params.randomness,
    ]);
  }
  const ax: number[] = [];
  const ay: number[] = [];
  const az: number[] = [];
  let guard = 0;
  while (ax.length < count && guard++ < count * 12) {
    const t = random.next();
    const profile = crownProfile(spec.crown, t);
    if (random.next() > profile * profile + 0.04) continue;
    const a = random.range(0, Math.PI * 2);
    const lobe = 1 + (noise.noise3(Math.cos(a) * 1.7 + 4, t * 2.6, Math.sin(a) * 1.7) * 0.3 + noise.noise3(Math.cos(a) * 4, t * 5, Math.sin(a) * 4 + 7) * 0.13) * params.randomness;
    const rr = d.radius * profile * lobe * Math.pow(random.next(), 0.36);
    const q: V3 = [Math.cos(a) * rr, base + t * crown * lerp(1, lobe, 0.3), Math.sin(a) * rr];
    if (gaps.some(([c, r]) => len(sub(q, c)) < r)) continue;
    ax.push(q[0]);
    ay.push(q[1]);
    az.push(q[2]);
  }

  const n = ax.length;
  const nearest = new Int32Array(n).fill(-1);
  const distance = new Float32Array(n).fill(Infinity);
  const alive = new Uint8Array(n).fill(1);
  const kill = step * 1.45;
  const limit = Math.round(count * 2.1) + s.p.length;
  let scanned = 0;
  const minStart = base * 0.62;
  const lift = spec.tropism + params.branchAngle * 0.008;

  for (let iteration = 0; iteration < 170 && s.p.length < limit; iteration++) {
    // Only new nodes need testing: each attractor remembers its nearest node.
    const end = s.p.length;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      for (let k = scanned; k < end; k++) {
        const q = s.p[k];
        if (s.trunk[k] && q[1] < minStart) continue;
        const dx = q[0] - ax[i];
        const dy = q[1] - ay[i];
        const dz = q[2] - az[i];
        const dd = dx * dx + dy * dy + dz * dz;
        if (dd < distance[i]) {
          distance[i] = dd;
          nearest[i] = k;
        }
      }
      if (distance[i] < kill * kill) alive[i] = 0;
    }
    scanned = end;
    const pull = new Map<number, V3>();
    for (let i = 0; i < n; i++) {
      const k = nearest[i];
      if (!alive[i] || k < 0) continue;
      const q = s.p[k];
      const inv = 1 / Math.sqrt(distance[i]);
      const v = pull.get(k) ?? [0, 0, 0];
      v[0] += (ax[i] - q[0]) * inv;
      v[1] += (ay[i] - q[1]) * inv;
      v[2] += (az[i] - q[2]) * inv;
      pull.set(k, v);
    }
    if (pull.size === 0) break;
    let grown = 0;
    for (const [k, v] of pull) {
      if (s.children[k].length > (s.trunk[k] ? 2 : 3)) continue;
      const parent = s.parent[k];
      const inertia: V3 = parent >= 0 ? norm(sub(s.p[k], s.p[parent])) : [0, 1, 0];
      let dir = norm(add(norm(v), mul(inertia, s.trunk[k] ? 0.1 : 0.42)));
      const j = 0.24 + wander * 0.36;
      dir = norm([dir[0] + random.spread(j), dir[1] + random.spread(j) + lift, dir[2] + random.spread(j)]);
      const q = mad(s.p[k], dir, step * random.range(0.8, 1.15));
      if (s.children[k].some((c) => len(sub(s.p[c], q)) < step * 0.45)) continue;
      const phase = s.trunk[k] ? random.next() : s.phase[k];
      push(s, q, k, false, phase);
      grown++;
    }
    if (!grown) break;
  }

  // Smooth the lattice artefacts of discrete growth without moving forks.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < s.p.length; i++) {
      const parent = s.parent[i];
      if (parent < 0 || s.children[i].length !== 1 || s.trunk[i]) continue;
      const c = s.p[s.children[i][0]];
      const q = s.p[parent];
      const o = s.p[i];
      s.p[i] = [o[0] * 0.5 + (c[0] + q[0]) * 0.25, o[1] * 0.5 + (c[1] + q[1]) * 0.25, o[2] * 0.5 + (c[2] + q[2]) * 0.25];
    }
  }
  assignRadii(s, d.trunkRadius, 2.25 / params.branchTaper, spec.shrub ? 0.0035 : 0.007);
  return s;
}

/** Pipe model: a parent's cross-section carries the combined sap flow of its children. */
function assignRadii(s: Skeleton, trunkRadius: number, exponent: number, tip: number) {
  const n = s.p.length;
  const sum = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const own = Math.pow(sum[i] + Math.pow(tip, exponent), 1 / exponent);
    s.radius[i] = own;
    if (s.parent[i] >= 0) sum[s.parent[i]] += Math.pow(own, exponent);
  }
  let root = 0;
  for (let i = 0; i < n; i++) if (s.parent[i] < 0) root = Math.max(root, s.radius[i]);
  const k = (trunkRadius - tip) / Math.max(1e-5, root - tip);
  for (let i = 0; i < n; i++) {
    const raw = Math.max(0, s.radius[i] - tip);
    s.radius[i] = tip + raw * k * (s.trunk[i] ? 1 : lerp(0.82, 1, clamp(raw / root)));
    if (s.trunk[i] && s.parent[i] >= 0) s.radius[i] = Math.min(s.radius[i], s.radius[s.parent[i]] * 0.985);
  }
}

export interface ConiferBranch {
  points: V3[];
  phase: number;
  length: number;
  t: number;
  radius: number;
}

export interface ConiferSkeleton {
  trunk: V3[];
  trunkRadii: number[];
  branches: ConiferBranch[];
  snags: V3[][];
  crownCenter: V3;
}

/** Monopodial growth: a dominant leader with whorled laterals that sag, then lift at the tip. */
export function growConifer(spec: TreeSpec, params: TreeParams, d: Dimensions, random: Random): ConiferSkeleton {
  const noise = new Noise(Math.floor(random.next() * 1e9));
  const w = spec.whorl!;
  const trunk: V3[] = [];
  const trunkRadii: number[] = [];
  const steps = 26;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = t * d.height;
    const sway = spec.gnarl * params.branchCurvature * t * (1.1 - t * 0.6);
    trunk.push([noise.noise3(t * 2.4, 3.3, 0.5) * sway * 1.5, y, noise.noise3(t * 2.4, 9.1, 4.2) * sway * 1.5]);
    trunkRadii.push(Math.max(0.008, d.trunkRadius * Math.pow(1 - t * 0.985, 0.85 * params.branchTaper)));
  }
  const at = (y: number): V3 => {
    const f = clamp(y / d.height) * steps;
    const i = Math.min(steps - 1, Math.floor(f));
    const a = trunk[i];
    const b = trunk[i + 1];
    const t = f - i;
    return [lerp(a[0], b[0], t), y, lerp(a[2], b[2], t)];
  };

  const base = d.height * d.crownBase;
  const crown = d.height - base;
  const branches: ConiferBranch[] = [];
  const scale = d.height / spec.height;
  const spacing = (w.spacing * Math.max(0.6, scale)) / Math.sqrt(params.branchCount);
  let y = base + spacing * random.next();
  let turn = random.range(0, 6.28);
  while (y < d.height * 0.985) {
    const t = (y - base) / crown;
    const n = Math.max(2, Math.round(w.count * params.branchCount * random.range(0.8, 1.2)));
    turn += 2.4;
    for (let k = 0; k < n; k++) {
      const a = turn + (k / n) * Math.PI * 2 + random.spread(0.4) * params.randomness;
      const lobes = 1 + noise.noise3(Math.cos(a) * 1.6, t * 4, Math.sin(a) * 1.6) * 0.34 * params.randomness;
      const length = d.radius * crownProfile(spec.crown, t) * lobes * random.range(0.74, 1.08);
      if (length < 0.12) continue;
      if (spec.crown === "irregular" && random.chance(0.14 * params.randomness)) continue;
      const elevation = ((lerp(w.low, w.high, Math.pow(t, 0.9)) + params.branchAngle + random.spread(7)) * Math.PI) / 180;
      const y0 = y + random.spread(spacing * 0.42);
      let p = at(y0);
      const out: V3 = [Math.cos(a), 0, Math.sin(a)];
      const sideways = rotate(out, [0, 1, 0], Math.PI / 2);
      const segs = 6;
      const points: V3[] = [p];
      let heading = 0;
      for (let i = 1; i <= segs; i++) {
        const f = i / segs;
        const pitch = elevation - Math.sin(f * Math.PI * 0.8) * w.sag * params.branchCurvature + f * f * w.upturn * params.branchCurvature;
        heading += random.spread(0.12) * params.branchCurvature * (1 + spec.gnarl);
        const flat = norm(add(out, mul(sideways, heading)));
        p = add(p, [flat[0] * Math.cos(pitch) * (length / segs), Math.sin(pitch) * (length / segs), flat[2] * Math.cos(pitch) * (length / segs)]);
        points.push(p);
      }
      branches.push({ points, phase: random.next(), length, t, radius: Math.min(d.trunkRadius * 0.34, 0.012 + length * 0.0125) });
    }
    y += spacing * random.range(0.75, 1.25);
  }

  // Shaded lower limbs die back and leave bare snags on the bole.
  const snags: V3[][] = [];
  if (spec.crownBase > 0.2) {
    for (let i = 0; i < 9; i++) {
      const sy = base * random.range(0.3, 1);
      const a = random.range(0, 6.28);
      const l = random.range(0.25, 1.1);
      const p0 = at(sy);
      const drop = random.range(-0.25, 0.1);
      snags.push([p0, add(p0, [Math.cos(a) * l * 0.5, drop * l * 0.3, Math.sin(a) * l * 0.5]), add(p0, [Math.cos(a) * l, drop * l, Math.sin(a) * l])]);
    }
  }
  return { trunk, trunkRadii, branches, snags, crownCenter: [0, base + crown * 0.36, 0] };
}

/** Exposed surface roots that leave the flare, snake outward and sink into the soil. */
export function growRoots(count: number, trunkRadius: number, random: Random): { p: V3; r: number }[][] {
  const roots: { p: V3; r: number }[][] = [];
  for (let i = 0; i < count; i++) {
    let a = (i / count) * Math.PI * 2 + random.spread(0.5);
    const length = trunkRadius * random.range(2.6, 5.6);
    const start = trunkRadius * 0.62;
    const segs = 7;
    let p: V3 = [Math.cos(a) * start, trunkRadius * random.range(0.5, 0.85), Math.sin(a) * start];
    const path = [{ p, r: trunkRadius * random.range(0.3, 0.42) }];
    for (let k = 1; k <= segs; k++) {
      const f = k / segs;
      a += random.spread(0.32);
      const y = lerp(trunkRadius * 0.4, -0.2 - trunkRadius * 0.12, Math.pow(f, 0.6)) + random.spread(trunkRadius * 0.06);
      p = [p[0] + (Math.cos(a) * length) / segs, y, p[2] + (Math.sin(a) * length) / segs];
      path.push({ p, r: path[0].r * lerp(1, 0.16, Math.pow(f, 0.8)) });
    }
    roots.push(path);
  }
  return roots;
}

export { cross, dot, perp };
