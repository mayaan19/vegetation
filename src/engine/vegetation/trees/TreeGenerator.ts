import type { TreeParams } from "../../core/Config";
import {
  type GeometryData,
  MeshBuilder,
  PROFILE,
  type TubePoint,
  type V3,
  type Wind,
  add,
  addLeaf,
  addTube,
  cross,
  dot,
  len,
  mad,
  mix3,
  mul,
  norm,
  perp,
  rotate,
  sub,
} from "../../core/MeshBuilder";
import { Noise, clamp, lerp, smoothstep } from "../../core/Noise";
import { Random, hashCombine, hashString } from "../../core/Random";
import { type ConiferBranch, type Dimensions, growBroadleaf, growConifer, growRoots } from "./BranchGenerator";
import { TREES, type TreeSpec } from "./TreeSpecies";

export interface TreeLod {
  wood: GeometryData;
  leaves: GeometryData | null;
}

export interface TreeVariant {
  species: string;
  variant: number;
  lods: [TreeLod, TreeLod];
  vine: GeometryData | null;
  height: number;
  radius: number;
  trunkRadius: number;
}

/** A spray of foliage anchored to the skeleton. */
interface Spray {
  p: V3;
  dir: V3;
  normal: V3;
  size: number;
  wind: Wind;
  ao: number;
  shade: V3;
  rand: number;
}

/** Atlas layout: 4 x 2 cells. The first six hold sprays, the last two hold single leaves. */
export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 2;
export const SPRAY_CELLS = 6;

const cellUv = (cell: number, u: number, v: number): [number, number] => {
  const inset = 0.012;
  const x = cell % ATLAS_COLS;
  const y = Math.floor(cell / ATLAS_COLS);
  return [(x + inset + u * (1 - 2 * inset)) / ATLAS_COLS, (y + inset + v * (1 - 2 * inset)) / ATLAS_ROWS];
};

/** Folded, drooping card textured with a baked spray of real leaf geometry. */
function addSpray(b: MeshBuilder, s: Spray, cell: number, bend: number, segments: number, width = 1, kind = 0) {
  let dir = s.dir;
  let n = s.normal;
  const side = cross(dir, n);
  let p = s.p;
  let previous = -1;
  const fold = 0.24;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const wind: Wind = [s.wind[0], s.wind[1], s.wind[2], t * 0.85 + 0.15 * (i > 0 ? 1 : 0)];
    const w = s.size * 0.5 * width;
    const lift = mul(n, w * fold);
    const face = norm(mix3(n, s.shade, 0.72));
    const id = b.count;
    const [u0, v0] = cellUv(cell, 0, t);
    const [u1] = cellUv(cell, 0.5, t);
    const [u2] = cellUv(cell, 1, t);
    const ao = clamp(s.ao * lerp(0.82, 1.06, t));
    b.vertex(add(mad(p, side, -w), lift), norm(mad(face, side, -0.25)), u0, v0, wind, [ao, s.rand, kind, 0]);
    b.vertex(p, face, u1, v0, [wind[0], wind[1], wind[2], wind[3] * 0.7], [ao * 0.94, s.rand, kind, 0]);
    b.vertex(add(mad(p, side, w), lift), norm(mad(face, side, 0.25)), u2, v0, wind, [ao, s.rand, kind, 0]);
    if (previous >= 0) {
      b.quad(previous, previous + 1, id + 1, id);
      b.quad(previous + 1, previous + 2, id + 2, id + 1);
    }
    previous = id;
    dir = rotate(dir, side, -bend / segments);
    n = rotate(n, side, -bend / segments);
    p = mad(p, dir, s.size / segments);
  }
}

function buildSprays(sprays: Spray[], loose: Spray[], bend: number, random: Random): [GeometryData, GeometryData] {
  const near = new MeshBuilder();
  const far = new MeshBuilder();
  sprays.forEach((s, i) => {
    addSpray(near, s, Math.floor(random.next() * SPRAY_CELLS), bend * random.range(0.6, 1.4), 2);
    // Every third spray survives in the simplified crown, enlarged to preserve coverage.
    if (i % 3 === 0) addSpray(far, { ...s, size: s.size * 1.48, p: mad(s.p, s.dir, -s.size * 0.18) }, Math.floor(random.next() * SPRAY_CELLS), bend, 1);
  });
  for (const s of loose) addSpray(near, s, SPRAY_CELLS + (s.rand > 0.5 ? 1 : 0), bend * 1.5, 2, 1, 1);
  return [near.finish(), far.finish()];
}

export function generateTree(speciesId: string, variant: number, seed: number, params: TreeParams): TreeVariant {
  const spec = TREES[speciesId];
  const random = new Random(hashCombine(seed, hashString(speciesId), variant * 7919, params.seed * 104729));
  const mature = lerp(0.42, 1.18, Math.pow(params.age, 0.8)) / lerp(0.42, 1.18, Math.pow(0.6, 0.8));
  const slim = lerp(0.62, 1.25, params.age) / lerp(0.62, 1.25, 0.6);
  const vary = params.randomness;
  const d: Dimensions = {
    height: spec.height * params.height * mature * (1 + random.spread(0.13) * vary),
    radius: spec.radius * params.width * mature * (1 + random.spread(0.15) * vary),
    crownBase: clamp(spec.crownBase * (1 + random.spread(0.2) * vary) * lerp(0.75, 1.1, params.age), 0.02, 0.93),
    trunkRadius: spec.trunkRadius * params.trunkRadius * mature * slim * (1 + random.spread(0.12) * vary),
  };
  if (spec.habit === "conifer") return buildConifer(spec, params, d, random, variant);
  if (spec.habit === "palm") return buildPalm(spec, params, d, random, variant);
  return buildBroadleaf(spec, params, d, random, variant);
}

/** Fluted, irregular bole with a flare that resolves into the root lobes. */
function trunkShape(spec: TreeSpec, params: TreeParams, path: TubePoint[], random: Random) {
  const noise = new Noise(Math.floor(random.next() * 1e9));
  const lobes = Math.max(3, spec.roots || 4);
  const offset = random.range(0, 6.28);
  const flare = spec.flare * params.roots;
  const r0 = path[0].r;
  const reach = Math.max(0.12, r0 * (spec.buttress ? 5 : 1.9));
  return (a: number, i: number) => {
    const y = Math.max(0, path[i].p[1]);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const lump = noise.noise3(c * 1.4 + 3, y * 0.55, s * 1.4) * 0.1 + noise.noise3(c * 3.4, y * 1.6 + 5, s * 3.4) * 0.045;
    const wave = 0.5 + 0.5 * Math.cos(a * lobes + offset + noise.noise3(c, 2, s) * 1.4);
    const ridge = Math.pow(wave, spec.buttress ? 4 : 1.5);
    const fall = Math.exp(-y / reach);
    return 1 + lump * (1 + spec.gnarl) + flare * fall * (0.35 + 0.95 * ridge) + ridge * 0.05 * spec.gnarl;
  };
}

/** Extra rings close to the ground resolve the flare; the first ring is buried. */
function refineTrunk(path: TubePoint[], r0: number): TubePoint[] {
  const out: TubePoint[] = [];
  const first = path[0];
  out.push({ ...first, p: [first.p[0], -0.45, first.p[2]] });
  const levels = [0, 0.18, 0.42, 0.8, 1.35, 2.1, 3.2].map((k) => k * Math.max(0.12, r0));
  const sample = (y: number): TubePoint => {
    for (let i = 1; i < path.length; i++) {
      if (path[i].p[1] >= y) {
        const t = clamp((y - path[i - 1].p[1]) / Math.max(1e-4, path[i].p[1] - path[i - 1].p[1]));
        return {
          p: mix3(path[i - 1].p, path[i].p, t),
          r: lerp(path[i - 1].r, path[i].r, t),
          wind: [lerp(path[i - 1].wind[0], path[i].wind[0], t), 0, 0, 0],
          ao: lerp(path[i - 1].ao, path[i].ao, t),
        };
      }
    }
    return path[path.length - 1];
  };
  let last = -1;
  for (const y of levels) {
    if (y < path[path.length - 1].p[1] * 0.7) {
      out.push({ ...sample(y), ao: lerp(0.45, 1, clamp(y / (r0 * 3))) });
      last = y;
    }
  }
  for (const q of path) if (q.p[1] > last + r0 * 0.5) out.push(q);
  return out;
}

function addRoots(b: MeshBuilder, spec: TreeSpec, params: TreeParams, trunkRadius: number, random: Random, sides: number) {
  const count = Math.round(spec.roots * Math.min(1.5, params.roots));
  if (count < 2) return;
  for (const root of growRoots(count, trunkRadius * (1 + spec.flare * 0.3), random)) {
    addTube(
      b,
      root.map((q) => ({ p: q.p, r: q.r, wind: [0, 0, 0, 0] as Wind, ao: clamp(0.5 + q.p[1] * 1.5, 0.35, 0.9) })),
      { sides, texture: 0.7, rand: random.next() },
    );
  }
}

/** Ivy strands that spiral along the actual trunk path of this individual. */
function buildVine(path: TubePoint[], shape: (a: number, i: number) => number, height: number, random: Random): GeometryData {
  const b = new MeshBuilder(true);
  const top = Math.min(height * 0.55, 7.5);
  const strands = 4;
  for (let s = 0; s < strands; s++) {
    let a = random.range(0, 6.28);
    const reach = top * random.range(0.5, 1);
    const stem: TubePoint[] = [];
    let y = -0.05;
    while (y < reach) {
      let i = 1;
      while (i < path.length - 1 && path[i].p[1] < y) i++;
      const t = clamp((y - path[i - 1].p[1]) / Math.max(1e-3, path[i].p[1] - path[i - 1].p[1]));
      const c = mix3(path[i - 1].p, path[i].p, t);
      const r = lerp(path[i - 1].r * shape(a, i - 1), path[i].r * shape(a, i), t);
      const out: V3 = [Math.cos(a), 0, Math.sin(a)];
      const wind: Wind = [y / height, 0, 0, 0];
      const p = mad([c[0], y, c[2]], out, r * 1.02);
      stem.push({ p, r: lerp(0.014, 0.004, y / reach), wind, ao: 0.7 });
      const leaves = Math.round(lerp(8, 3, y / reach));
      for (let k = 0; k < leaves; k++) {
        const la = a + random.spread(0.85);
        const lo: V3 = [Math.cos(la), 0, Math.sin(la)];
        const lp = mad([c[0], y + random.spread(0.12), c[2]], lo, r * 1.02);
        const down = norm(add(mul(lo, random.range(0.25, 0.8)), [random.spread(0.6), random.range(-0.9, 0.3), random.spread(0.6)]));
        const size = random.range(0.055, 0.115);
        const g = random.range(0.75, 1.25);
        addLeaf(b, {
          base: lp,
          dir: down,
          normal: norm(add(lo, [0, 0.55, 0])),
          length: size,
          width: size * 1.05,
          profile: PROFILE.broad,
          segments: 2,
          curl: 0.3,
          cup: 0.12,
          color: [0.034 * g, 0.074 * g, 0.022 * g],
          kind: 0.25,
          wind,
          flutter: 0.35,
          ao: random.range(0.55, 1),
          rand: random.next(),
          shade: 0.35,
          shadeNormal: norm(add(lo, [0, 0.35, 0])),
        });
      }
      a += random.range(-0.06, 0.2);
      y += 0.11;
    }
    addTube(b, stem, { sides: 4, texture: 0.4, color: [0.1, 0.075, 0.05], kind: 0 });
  }
  return b.finish();
}

function buildBroadleaf(spec: TreeSpec, params: TreeParams, d: Dimensions, random: Random, variant: number): TreeVariant {
  const s = growBroadleaf(spec, params, d, random);
  const n = s.p.length;
  const c = s.crownCenter;
  const reach = Math.max(0.5, d.radius * 1.5);
  const depth = (p: V3) => Math.sqrt(Math.pow((p[0] - c[0]) / d.radius, 2) + Math.pow((p[1] - c[1]) / (s.crownHeight * 0.56), 2) + Math.pow((p[2] - c[2]) / d.radius, 2));
  const windAt = (i: number): Wind => [clamp(s.p[i][1] / d.height), clamp(s.branch[i] / reach), s.phase[i], 0];
  const woodAo = (p: V3) => (spec.leaf ? lerp(0.5, 0.95, smoothstep(0.2, 1, depth(p))) : 1);

  const near = new MeshBuilder();
  const far = new MeshBuilder();
  let vine: GeometryData | null = null;

  // Decompose the skeleton into continuous limbs, always following the thickest child.
  const stack: number[] = [];
  for (let i = 0; i < n; i++) if (s.parent[i] < 0) stack.push(i);
  while (stack.length) {
    const start = stack.pop()!;
    const chain: number[] = [start];
    let current = start;
    while (s.children[current].length) {
      const kids = s.children[current].slice().sort((a, b) => s.radius[b] - s.radius[a]);
      for (let k = 1; k < kids.length; k++) stack.push(kids[k]);
      current = kids[0];
      chain.push(current);
    }
    const parent = s.parent[start];
    let path: TubePoint[] = chain.map((i) => ({ p: s.p[i], r: s.radius[i], wind: windAt(i), ao: woodAo(s.p[i]) }));
    if (parent >= 0) {
      // Start inside the parent limb with a swollen collar so junctions read as grown, not attached.
      path.unshift({
        p: mad(s.p[parent], sub(s.p[start], s.p[parent]), 0.08),
        r: Math.min(s.radius[parent] * 0.92, path[0].r * 1.45),
        wind: windAt(parent),
        ao: woodAo(s.p[parent]) * 0.8,
      });
    }
    path[path.length - 1].r *= spec.leaf ? 0.45 : 0.3;
    const r = path[0].r;
    const isTrunk = parent < 0;
    const detail = (hi: number[]) => (r > 0.16 ? hi[0] : r > 0.07 ? hi[1] : r > 0.025 ? hi[2] : hi[3]);
    if (isTrunk && !spec.shrub) {
      path = refineTrunk(path, r);
      const shape = trunkShape(spec, params, path, random);
      addTube(near, path, { sides: spec.buttress ? 26 : 18, texture: 0.85, shape, rand: random.next() });
      addTube(far, path.filter((_, i) => i < 6 || i % 2 === 0 || i === path.length - 1), {
        sides: 9,
        texture: 0.85,
        shape: (a, i) => shape(a, Math.min(path.length - 1, i < 6 ? i : 6 + (i - 6) * 2)),
      });
      addRoots(near, spec, params, r, random, 7);
      if (spec.id !== "sapling") vine = buildVine(path, shape, d.height, random);
      continue;
    }
    if (!spec.leaf && random.chance(0.35) && path.length > 4) path = path.slice(0, Math.ceil(path.length * random.range(0.4, 0.8)));
    addTube(near, path, { sides: detail([10, 8, 5, 3]), texture: 0.7, rand: random.next(), cap: !spec.leaf });
    if (r > (spec.shrub ? 0.012 : 0.024)) {
      addTube(far, path.filter((_, i) => i % 2 === 0 || i === path.length - 1), { sides: detail([6, 5, 3, 3]), texture: 0.7 });
    }
  }

  // Foliage: L-system style terminal sprays seated on every fine twig.
  let leaves: [GeometryData, GeometryData] | null = null;
  const target = Math.round(spec.sprays * params.leafCount * params.crownDensity * lerp(0.8, 1.05, params.age) * Math.pow(d.radius / spec.radius, 0.8));
  if (spec.leaf && target > 0) {
    const twig = spec.shrub ? 0.009 : Math.max(0.017, d.trunkRadius * 0.055);
    const sites: number[] = [];
    for (let i = 0; i < n; i++) {
      if (s.trunk[i] && s.children[i].length) continue;
      if (s.radius[i] < twig) sites.push(i);
      if (!s.children[i].length) sites.push(i, i);
    }
    const sprays: Spray[] = [];
    const loose: Spray[] = [];
    const droop = spec.droop + params.leafOrientation * 0.9;
    const make = (size: number): Spray => {
      const i = random.pick(sites);
      const parent = Math.max(0, s.parent[i]);
      const f = random.next();
      const p = mix3(s.p[parent], s.p[i], f);
      const along = norm(sub(s.p[i], s.p[parent]));
      const out = norm([p[0] - c[0], (p[1] - c[1]) * 0.7, p[2] - c[2]]);
      const around = rotate(perp(along), along, random.range(0, 6.28));
      let dir = norm(add(add(mul(along, 0.55), mul(around, 0.75)), mul(out, 0.42)));
      dir = norm([dir[0], dir[1] - droop + 0.12, dir[2]]);
      if (droop > 0.9) dir = norm([dir[0] * 0.45, -Math.abs(dir[1]) - 0.8, dir[2] * 0.45]);
      const up: V3 = droop > 0.9 ? norm([out[0], 0.2, out[2]]) : [random.spread(0.45), 1, random.spread(0.45)];
      let normal = sub(up, mul(dir, dot(up, dir)));
      normal = len(normal) < 0.05 ? perp(dir) : norm(normal);
      normal = rotate(normal, dir, random.spread(0.85));
      const k = depth(p);
      const shade = norm([(p[0] - c[0]) / d.radius, (p[1] - c[1]) / (s.crownHeight * 0.5) + 0.32, (p[2] - c[2]) / d.radius]);
      const ao = lerp(0.4, 1, smoothstep(0.3, 1.0, k)) * lerp(0.76, 1, smoothstep(0, 0.65, (p[1] - d.height * d.crownBase) / s.crownHeight));
      const wind = windAt(i);
      return { p, dir, normal, size, wind, ao, shade, rand: random.next() };
    };
    const scale = spec.spraySize * params.leafSize * Math.pow(d.height / spec.height, 0.35);
    for (let k = 0; k < target; k++) sprays.push(make(scale * random.range(0.7, 1.25)));
    const singles = Math.round(spec.looseLeaves * params.leafCount);
    for (let k = 0; k < singles; k++) loose.push(make(scale * random.range(0.11, 0.18)));
    leaves = buildSprays(sprays, loose, 0.42 + Math.max(0, droop) * 0.2, random);
  }

  return {
    species: spec.id,
    variant,
    lods: [
      { wood: near.finish(), leaves: leaves?.[0] ?? null },
      { wood: far.finish(), leaves: leaves?.[1] ?? null },
    ],
    vine,
    height: d.height * 1.06,
    radius: d.radius * 1.15,
    trunkRadius: d.trunkRadius,
  };
}

function buildConifer(spec: TreeSpec, params: TreeParams, d: Dimensions, random: Random, variant: number): TreeVariant {
  const s = growConifer(spec, params, d, random);
  const near = new MeshBuilder();
  const far = new MeshBuilder();
  let path: TubePoint[] = s.trunk.map((p, i) => ({ p, r: s.trunkRadii[i], wind: [p[1] / d.height, 0, 0, 0] as Wind, ao: spec.crownBase > 0.3 ? 0.9 : 0.6 }));
  path = refineTrunk(path, d.trunkRadius);
  const shape = trunkShape(spec, params, path, random);
  addTube(near, path, { sides: 16, texture: 0.8, shape, rand: random.next() });
  addTube(far, path.filter((_, i) => i < 6 || i % 3 === 0 || i === path.length - 1), { sides: 8, texture: 0.8 });
  addRoots(near, spec, params, d.trunkRadius, random, 6);
  for (const snag of s.snags) {
    addTube(near, snag.map((p, i) => ({ p, r: 0.022 * (1 - i * 0.4), wind: [p[1] / d.height, 0, 0, 0] as Wind, ao: 0.8 })), { sides: 4, texture: 0.6 });
  }

  const sprays: Spray[] = [];
  const total = s.branches.reduce((a, b) => a + b.length, 0);
  const perMetre = (spec.sprays * params.leafCount * params.crownDensity) / Math.max(1, total);
  const size = spec.spraySize * params.leafSize * Math.pow(d.height / spec.height, 0.4);
  const reach = Math.max(0.6, d.radius * 1.4);
  const droop = spec.droop + params.leafOrientation * 0.8;
  const tufted = spec.leaf === "pine" || spec.leaf === "cedar";

  const pointOn = (b: ConiferBranch, f: number): [V3, V3] => {
    const g = f * (b.points.length - 1);
    const i = Math.min(b.points.length - 2, Math.floor(g));
    return [mix3(b.points[i], b.points[i + 1], g - i), norm(sub(b.points[i + 1], b.points[i]))];
  };

  for (const b of s.branches) {
    const y0 = b.points[0][1] / d.height;
    const wood: TubePoint[] = b.points.map((p, i) => ({
      p,
      r: b.radius * (1 - (i / (b.points.length - 1)) * 0.85),
      wind: [y0, clamp(((i / (b.points.length - 1)) * b.length) / reach), b.phase, 0] as Wind,
      ao: lerp(0.35, 0.8, i / (b.points.length - 1)),
    }));
    addTube(near, wood, { sides: b.radius > 0.03 ? 5 : 3, texture: 0.6 });
    if (b.radius > 0.022) addTube(far, [wood[0], wood[3], wood[6]], { sides: 3, texture: 0.6 });

    const count = Math.max(2, Math.round(b.length * perMetre));
    for (let k = 0; k < count; k++) {
      // Older wood near the bole is bare; pines carry needles only toward the tips.
      const inner = tufted ? 0.38 : 0.14;
      const f = k === 0 ? 0.97 : lerp(inner, 0.99, Math.pow(random.next(), tufted ? 0.7 : 0.85));
      const [p, along] = pointOn(b, f);
      const right = norm(cross(along, [0, 1, 0]));
      const up = norm(cross(right, along));
      const sideSign = k % 2 ? 1 : -1;
      const spread = k === 0 ? 0 : random.range(0.5, 1.15);
      let dir = norm(add(mul(along, 1 - spread * 0.35), add(mul(right, sideSign * spread), mul(up, tufted ? random.range(-0.1, 0.9) : random.spread(0.25)))));
      dir = norm([dir[0], dir[1] - droop * random.range(0.3, 1.1), dir[2]]);
      const ref = droop > 0.3 && random.chance(0.4) ? right : up;
      let normal = sub(ref, mul(dir, dot(ref, dir)));
      normal = len(normal) < 0.05 ? perp(dir) : norm(normal);
      normal = rotate(normal, dir, random.spread(tufted ? 1.4 : 0.7));
      const lateral = (1 - f) * b.length * 0.42 + size * 0.52;
      const sz = Math.min(size * 1.35, Math.max(size * 0.5, lateral)) * random.range(0.8, 1.2);
      const out: V3 = [p[0], 0, p[2]];
      const rel = clamp(len(out) / Math.max(0.3, b.length + 0.1));
      const ao = lerp(0.32, 1, smoothstep(0.2, 0.95, rel)) * lerp(0.7, 1, smoothstep(0, 0.5, b.t));
      const shade = norm(add(mul(norm(out), 0.95), [0, 0.6 + b.t * 0.3, 0]));
      sprays.push({ p, dir, normal, size: sz, wind: [p[1] / d.height, clamp((f * b.length) / reach), b.phase, 0], ao, shade, rand: random.next() });
    }
  }
  // Leader tuft.
  const apex = s.trunk[s.trunk.length - 1];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * 6.28;
    const dir = norm([Math.cos(a) * 0.35, 1, Math.sin(a) * 0.35]);
    sprays.push({ p: [apex[0], apex[1] - size * 0.35, apex[2]], dir, normal: perp(dir), size: size * 0.7, wind: [1, 0, 0, 0], ao: 1, shade: [0, 1, 0], rand: random.next() });
  }
  for (let i = sprays.length - 1; i > 0; i--) {
    const j = Math.floor(random.next() * (i + 1));
    [sprays[i], sprays[j]] = [sprays[j], sprays[i]];
  }
  const leaves = params.leafCount > 0 ? buildSprays(sprays, [], 0.22, random) : null;
  return {
    species: spec.id,
    variant,
    lods: [
      { wood: near.finish(), leaves: leaves?.[0] ?? null },
      { wood: far.finish(), leaves: leaves?.[1] ?? null },
    ],
    vine: spec.crownBase > 0.3 ? buildVine(path, shape, d.height, random) : null,
    height: d.height * 1.03,
    radius: d.radius * 1.2,
    trunkRadius: d.trunkRadius,
  };
}

/** Solitary palm: ringed, curving stipe with arching pinnate fronds and a skirt of dead ones. */
function buildPalm(spec: TreeSpec, params: TreeParams, d: Dimensions, random: Random, variant: number): TreeVariant {
  const near = new MeshBuilder();
  const far = new MeshBuilder();
  const steps = 22;
  const lean = random.range(0.05, 0.3) * params.branchCurvature;
  const heading = random.range(0, 6.28);
  let path: TubePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const off = Math.sin(t * 1.5) * lean * d.height * 0.42;
    path.push({
      p: [Math.cos(heading) * off, t * d.height, Math.sin(heading) * off],
      r: d.trunkRadius * lerp(1, 0.68, t) * (i % 2 ? 1.03 : 0.97),
      wind: [t, 0, 0, 0],
      ao: 0.95,
    });
  }
  const top = path[steps].p;
  path = refineTrunk(path, d.trunkRadius);
  const shape = trunkShape({ ...spec, roots: 7 }, params, path, random);
  addTube(near, path, { sides: 14, texture: 0.55, shape, cap: true });
  addTube(far, path.filter((_, i) => i % 3 === 0 || i === path.length - 1), { sides: 7, texture: 0.55 });

  const leafNear = new MeshBuilder();
  const leafFar = new MeshBuilder();
  const fronds = Math.max(6, Math.round(spec.sprays * params.leafCount * params.crownDensity));
  for (let k = 0; k < fronds; k++) {
    const age = k / (fronds - 1);
    const a = k * 2.399 + random.spread(0.25);
    const pitch = lerp(1.3, -0.3, Math.pow(age, 0.95)) + random.spread(0.12) + (params.branchAngle * Math.PI) / 180;
    const length = d.radius * random.range(0.85, 1.12) * lerp(0.72, 1, Math.sin(Math.min(1, age * 1.6) * 1.57)) * params.leafSize;
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    let dir = norm(add(mul(out, Math.cos(pitch)), [0, Math.sin(pitch), 0]));
    const side = norm(cross(dir, [0, 1, 0]));
    const phase = random.next();
    const rachis: { p: V3; dir: V3; up: V3 }[] = [];
    let p = mad(top, out, d.trunkRadius * 0.4);
    const segs = 12;
    const bend = lerp(1.0, 1.55, random.next()) * (0.75 + params.leafOrientation * 0.4);
    for (let i = 0; i <= segs; i++) {
      rachis.push({ p, dir, up: cross(side, dir) });
      dir = rotate(dir, side, (-bend / segs) * (0.4 + (i / segs) * 1.2));
      p = mad(p, dir, length / segs);
    }
    addTube(
      near,
      rachis.map((q, i) => ({ p: q.p, r: lerp(0.032, 0.005, i / segs), wind: [1, clamp(i / segs), phase, 0] as Wind, ao: 0.8 })),
      { sides: 4, texture: 0.6 },
    );
    const pairs = 36;
    const ao = lerp(1, 0.62, age);
    for (let i = 0; i < pairs; i++) {
      const f = lerp(0.14, 0.995, i / (pairs - 1));
      const g = f * segs;
      const j = Math.min(segs - 1, Math.floor(g));
      const base = mix3(rachis[j].p, rachis[j + 1].p, g - j);
      const along = rachis[j].dir;
      const up = rachis[j].up;
      const size = length * 0.29 * Math.pow(Math.sin(Math.PI * (0.12 + f * 0.8)), 0.7);
      for (const sgn of [-1, 1]) {
        const ld = norm(add(add(mul(side, sgn), mul(along, 0.55 + f * 0.7)), mul(up, 0.28 + random.spread(0.16))));
        const normal = norm(sub(up, mul(ld, dot(up, ld))));
        const wind: Wind = [1, clamp(f), phase, 0];
        const shade = norm(add(mul(up, 0.7), [0, 0.5, 0]));
        addSpray(leafNear, { p: base, dir: ld, normal, size, wind, ao, shade, rand: age * 0.5 + random.next() * 0.3 }, SPRAY_CELLS + (i % 2), 0.7 + age * 0.5, 2, 0.17, 1);
      }
    }
    const card: Spray = { p: rachis[0].p, dir: rachis[0].dir, normal: rachis[0].up, size: length, wind: [1, 0.5, phase, 0], ao, shade: rachis[4].up, rand: 0.4 };
    addSpray(leafFar, card, k % SPRAY_CELLS, bend, 3, 0.62);
  }
  return {
    species: spec.id,
    variant,
    lods: [
      { wood: near.finish(), leaves: leafNear.finish() },
      { wood: far.finish(), leaves: leafFar.finish() },
    ],
    vine: null,
    height: d.height + d.radius * 0.9,
    radius: d.radius * 1.35,
    trunkRadius: d.trunkRadius,
  };
}
