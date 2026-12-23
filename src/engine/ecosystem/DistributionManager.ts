import { type EngineConfig, treeParamsFor } from "../core/Config";
import { Noise, clamp, lerp, smoothstep } from "../core/Noise";
import { Random, hashCombine, hashString } from "../core/Random";
import { Landscape, type TerrainData } from "../terrain/TerrainGenerator";
import { TerrainSampler } from "../terrain/TerrainSampler";
import { PLANTS, type PlantCategory, generatePlant } from "../vegetation/plants/PlantSpecies";
import { TREES } from "../vegetation/trees/TreeSpecies";
import { BIOMES, type Biome } from "./BiomeManager";
import { type Ecology, SHRUB_ECOLOGY, type Site, TREE_ECOLOGY, suitability } from "./EcologicalRules";

/** Instances of one mesh, sorted into spatial cells for culling and LOD selection. */
export interface InstanceGroup {
  key: string;
  kind: "tree" | "vine" | "plant";
  species: string;
  variant: number;
  count: number;
  matrices: Float32Array;
  /** random, tint variation, wind response, age. */
  inst: Float32Array;
  /** x, y, z, radius of the instance origins in each cell. */
  cells: Float32Array;
  /** start, count for each cell. */
  ranges: Uint32Array;
}

export interface Distribution {
  groups: InstanceGroup[];
  /** RGBA8 on the terrain grid: grass density, canopy, litter, open water or mud. */
  mask: Uint8Array;
  counts: Record<string, number>;
  trees: number;
  plants: number;
}

class SpatialHash {
  private map = new Map<number, number[]>();
  constructor(private size: number) {}
  private key(i: number, j: number) {
    return (i + 4096) * 8192 + (j + 4096);
  }
  add(x: number, z: number, r: number) {
    const k = this.key(Math.floor(x / this.size), Math.floor(z / this.size));
    const list = this.map.get(k);
    if (list) list.push(x, z, r);
    else this.map.set(k, [x, z, r]);
  }
  blocked(x: number, z: number, r: number, reach: number): boolean {
    const i0 = Math.floor((x - reach) / this.size);
    const i1 = Math.floor((x + reach) / this.size);
    const j0 = Math.floor((z - reach) / this.size);
    const j1 = Math.floor((z + reach) / this.size);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const list = this.map.get(this.key(i, j));
        if (!list) continue;
        for (let k = 0; k < list.length; k += 3) {
          const dx = list[k] - x;
          const dz = list[k + 1] - z;
          const d = r + list[k + 2];
          if (dx * dx + dz * dz < d * d) return true;
        }
      }
    }
    return false;
  }
}

class Bucket {
  m: number[] = [];
  inst: number[] = [];
}

const CATEGORY_SLIDER: Record<PlantCategory, keyof EngineConfig["plants"]> = { bush: "bush", fern: "fern", flower: "flower", cover: "cover", rocks: "rocks", debris: "debris" };
const DEG = Math.PI / 180;

export function distribute(config: EngineConfig, terrain: TerrainData): Distribution {
  const biome = BIOMES[config.biome];
  const sampler = new TerrainSampler(terrain);
  const land = new Landscape(config);
  const seed = hashCombine(config.seed, config.distribution.seed, 509);
  const { nx, nz, width, depth } = terrain;
  const mask = new Uint8Array(nx * nz * 4);
  const canopy = new Float32Array(nx * nz);
  const buckets = new Map<string, Bucket>();
  const counts: Record<string, number> = {};
  const spans = new Map<string, [number, number]>();
  const solids = new SpatialHash(4);
  const dist = config.distribution;
  const span = Math.max(0.5, terrain.maxHeight - terrain.minHeight);
  const n3: [number, number, number] = [0, 1, 0];

  const excluded = (x: number, z: number) => dist.exclusions.some((e) => (x - e.x) ** 2 + (z - e.z) ** 2 < e.radius * e.radius);

  const siteAt = (x: number, z: number): Site => {
    sampler.normal(x, z, n3);
    const altitude = (sampler.height(x, z) - terrain.minHeight) / span;
    const i = Math.round(((x + sampler.halfW) / width) * (nx - 1));
    const j = Math.round(((z + sampler.halfD) / depth) * (nz - 1));
    const c = canopy[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)];
    return {
      altitude,
      slope: Math.acos(clamp(n3[1])) / DEG,
      moisture: clamp(sampler.surface(x, z, 3) + biome.climate.moisture),
      sun: 1 - c,
      temperature: clamp(biome.climate.temperature + dist.temperature - altitude * 0.12),
      rock: sampler.surface(x, z, 2),
      edge: 4 * c * (1 - c),
    };
  };

  const put = (key: string, x: number, y: number, z: number, yaw: number, align: number, normal: [number, number, number], sx: number, sy: number, inst: [number, number, number, number]) => {
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = new Bucket()));
    // Build an orthonormal frame whose up axis blends between vertical and the ground normal.
    let ux = normal[0] * align;
    let uy = 1 + (normal[1] - 1) * align;
    let uz = normal[2] * align;
    const l = 1 / Math.sqrt(ux * ux + uy * uy + uz * uz);
    ux *= l;
    uy *= l;
    uz *= l;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const d = c * ux + s * uz;
    let fx = c - ux * d;
    let fy = -uy * d;
    let fz = s - uz * d;
    const fl = 1 / Math.sqrt(fx * fx + fy * fy + fz * fz);
    fx *= fl;
    fy *= fl;
    fz *= fl;
    const rx = fy * uz - fz * uy;
    const ry = fz * ux - fx * uz;
    const rz = fx * uy - fy * ux;
    b.m.push(fx * sx, fy * sx, fz * sx, 0, ux * sy, uy * sy, uz * sy, 0, rx * sx, ry * sx, rz * sx, 0, x, y, z, 1);
    b.inst.push(inst[0], inst[1], inst[2], inst[3]);
  };

  const waterLine = terrain.waterLevel;
  const trees = placeTrees();
  rasterCanopy();
  buildMask();
  const plants = placeUnderstory() + dressGlade();

  const groups: InstanceGroup[] = [];
  for (const [key, b] of buckets) {
    const [kind, species, variant] = key.split(":");
    groups.push(sortIntoCells(key, kind as InstanceGroup["kind"], species, Number(variant), b));
  }
  return { groups, mask, counts, trees: trees.length, plants };

  // ---------------------------------------------------------------- canopy layer

  function placeTrees() {
    const random = new Random(hashCombine(seed, 17));
    const placed: { x: number; z: number; r: number; trunk: number }[] = [];
    const hash = new SpatialHash(6);
    const density = config.trees.density * dist.density;
    if (density <= 0) return placed;
    const stands = new Noise(hashCombine(seed, 23));
    const picked = TREES[config.trees.species];
    const wanted = picked && !picked.shrub ? picked.id : null;
    const foreign = wanted && !biome.trees.some(([id]) => id === wanted) ? wanted : null;
    // A native choice gives a pure stand; a foreign one is introduced alongside the native mix.
    const choices: [string, number][] = foreign ? [...biome.trees, [foreign, 2.5]] : biome.trees.filter(([id]) => !wanted || id === wanted);

    // An introduced species ignores its climate preference (the user asked for it) but not the terrain.
    const anyClimate: Pick<Ecology, "moisture" | "temperature"> = { moisture: [0.5, 1], temperature: [0.5, 1] };
    const habitats = choices.map(([id]): Ecology => ({ ...TREE_ECOLOGY[id], ...(id === foreign ? anyClimate : {}), sun: [0.5, 2], density: 1, cluster: 0, patch: 1, spacing: 1, edge: 0, soil: "any" }));
    const params = choices.map(([id]) => treeParamsFor(config, id));
    const weights = new Float64Array(choices.length);

    const area = width * depth;
    const inner = Math.round(((area * biome.stocking) / 100) * density * 5);
    const outerReach = Math.max(width, depth) * 0.5 + 330;
    const outer = Math.round((((outerReach * 2) ** 2 - area) * biome.stocking * 0.0042) * density * 2.4);
    for (let i = 0; i < inner + outer; i++) {
      const inside = i < inner;
      const x = inside ? random.spread(width / 2 - 1) : random.spread(outerReach);
      const z = inside ? random.spread(depth / 2 - 1) : random.spread(outerReach);
      const chance = random.next();
      const roll = random.next();
      const sizeRoll = random.bell();
      const yaw = random.range(0, 6.283);
      const variantRoll = random.next();
      const tint = random.next();
      if (!inside && sampler.inside(x, z, 0)) continue;
      const forest = land.forest(x, z, biome.cover);
      const open = biome.cover < 0.5 ? 0.012 : 0.005;
      const p = Math.max(forest, open * (1 - land.clearing(x, z)));
      if (chance > p) continue;

      let site: Site;
      if (inside) {
        site = siteAt(x, z);
        if (site.rock > 0.72 || site.altitude < dist.altitudeMin || site.altitude > dist.altitudeMax) continue;
        if (excluded(x, z) || sampler.height(x, z) < waterLine + 0.15) continue;
      } else {
        site = { altitude: 0.5, slope: 12, moisture: 0.45 + biome.climate.moisture, sun: 0, temperature: biome.climate.temperature, rock: 0, edge: 0 };
      }

      let total = 0;
      for (let k = 0; k < choices.length; k++) {
        const fit = suitability(habitats[k], site, dist.slopeMax);
        const stand = Math.exp(stands.simplex(x * 0.016 + k * 31.7, z * 0.016 - k * 17.3) * 1.7 * dist.clustering);
        weights[k] = fit > 0 ? choices[k][1] * (fit + 0.02) * stand : 0;
        total += weights[k];
      }
      if (total <= 0) continue;
      let pick = roll * total;
      let k = 0;
      while (k < weights.length - 1 && (pick -= weights[k]) > 0) k++;
      const id = choices[k][0];
      const spec = TREES[id];
      const p0 = params[k];

      // Edge trees are shorter; interior trees stretch for light.
      const vigour = lerp(0.8, 1.06, smoothstep(0.15, 0.95, forest));
      const size = clamp(vigour * (1 + sizeRoll * 0.24 * p0.sizeVariation), 0.35, 1.7);
      const crown = spec.radius * p0.width * size;
      // Crowns saturate the canopy long before candidates run out, so sparse stands also need more room.
      const reach = (Math.max(1.5, crown * (inside ? 0.5 : 0.74)) * dist.spacing) / Math.sqrt(Math.min(1, Math.max(0.05, density)));
      if (hash.blocked(x, z, reach, reach + 6)) continue;
      hash.add(x, z, reach);

      const trunk = spec.trunkRadius * p0.trunkRadius * size;
      let y: number;
      if (inside) {
        const e = trunk * 1.6;
        y = Math.min(sampler.height(x - e, z), sampler.height(x + e, z), sampler.height(x, z - e), sampler.height(x, z + e)) + trunk * 0.1;
        solids.add(x, z, trunk * 1.25);
        placed.push({ x, z, r: crown, trunk });
      } else {
        y = land.height(x, z) - 0.4;
        if (y < waterLine - 0.25) continue;
      }
      const variant = Math.floor(variantRoll * config.trees.variants) % Math.max(1, config.trees.variants);
      const stretch = size * lerp(0.93, 1.08, tint);
      const inst: [number, number, number, number] = [roll, tint, spec.flexibility / Math.max(0.6, size), size];
      put(`tree:${id}:${variant}`, x, y, z, yaw, 0.12, sampler.normal(x, z, n3), size, stretch, inst);
      counts[id] = (counts[id] ?? 0) + 1;
      if (inside && spec.habit !== "palm" && !spec.shrub && id !== "sapling" && id !== "cypress") {
        const damp = 0.4 + site.moisture;
        if (((roll * 977) % 1) < config.trees.vines * biome.vines * damp) put(`vine:${id}:${variant}`, x, y, z, yaw, 0.12, sampler.normal(x, z, n3), size, stretch, inst);
      }
    }
    return placed;
  }

  function rasterCanopy() {
    const cx = width / (nx - 1);
    const cz = depth / (nz - 1);
    for (const t of trees) {
      const reach = t.r * 1.2;
      const i0 = Math.max(0, Math.floor((t.x - reach + width / 2) / cx));
      const i1 = Math.min(nx - 1, Math.ceil((t.x + reach + width / 2) / cx));
      const j0 = Math.max(0, Math.floor((t.z - reach + depth / 2) / cz));
      const j1 = Math.min(nz - 1, Math.ceil((t.z + reach + depth / 2) / cz));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const dx = i * cx - width / 2 - t.x;
          const dz = j * cz - depth / 2 - t.z;
          const d = Math.sqrt(dx * dx + dz * dz) / reach;
          if (d >= 1) continue;
          const c = (1 - smoothstep(0.35, 1, d)) * 0.8 * Math.min(1, t.r / 2.2);
          const k = j * nx + i;
          canopy[k] = 1 - (1 - canopy[k]) * (1 - c);
        }
      }
    }
  }

  function buildMask() {
    const bare = new Noise(hashCombine(seed, 41));
    for (let j = 0; j < nz; j++) {
      const z = (j / (nz - 1) - 0.5) * depth;
      for (let i = 0; i < nx; i++) {
        const x = (i / (nx - 1) - 0.5) * width;
        const k = j * nx + i;
        const c = canopy[k];
        const rock = terrain.surface[k * 4 + 2] / 255;
        const moisture = clamp(terrain.surface[k * 4 + 3] / 255 + biome.climate.moisture);
        const patch = bare.fbm(x * 0.045, z * 0.045, 4) * 0.5 + 0.5;
        const under = 1 - smoothstep(-0.1, 0.12, terrain.heights[k] - waterLine);
        const gap = smoothstep(biome.ground.bare * 0.9 - 0.12, biome.ground.bare * 0.9 + 0.14, patch);
        let g = lerp(1, biome.grass.shadeDensity, smoothstep(0.2, 0.85, c)) * (1 - rock) * (1 - under);
        g *= lerp(0.12, 1, gap) * lerp(1, 0.55 + patch * 0.9, smoothstep(0.3, 0.8, c));
        g *= smoothstep(0.02, 0.2, moisture + 0.12);
        if (dist.exclusions.length && excluded(x, z)) g = 0;
        mask[k * 4] = clamp(g * biome.grass.density) * 255;
        mask[k * 4 + 1] = clamp(c) * 255;
        mask[k * 4 + 2] = clamp(smoothstep(0.12, 0.75, c) * (1 - rock * 0.7) * (0.55 + patch * 0.7) * (1 - under)) * 255;
        mask[k * 4 + 3] = clamp(Math.max(under, smoothstep(0.78, 0.98, moisture) * 0.7)) * 255;
      }
    }
    // Trampled, root-bound soil immediately around each bole.
    for (const t of trees) {
      const reach = t.trunk * 2.6 + 0.2;
      const i0 = Math.round(((t.x - reach) / width + 0.5) * (nx - 1));
      const i1 = Math.round(((t.x + reach) / width + 0.5) * (nx - 1));
      const j0 = Math.round(((t.z - reach) / depth + 0.5) * (nz - 1));
      const j1 = Math.round(((t.z + reach) / depth + 0.5) * (nz - 1));
      for (let j = Math.max(0, j0); j <= Math.min(nz - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(nx - 1, i1); i++) mask[(j * nx + i) * 4] *= 0.45;
    }
  }

  // ------------------------------------------------------------ dead wood & glade

  /** Lowers long dead wood until both ends touch the ground instead of hanging over hollows. */
  function settle(id: string, variant: number, x: number, y: number, z: number, yaw: number, normal: [number, number, number], scale: number): number {
    const key = `${id}:${variant}`;
    let span = spans.get(key);
    if (!span) {
      const p = generatePlant(id, variant, config.seed + (config.plants.speciesSeed[id] ?? 0) * 977).lods[0].position;
      let min = 0;
      let max = 0;
      for (let i = 0; i < p.length; i += 3) {
        if (Math.abs(p[i + 2]) > 0.35) continue;
        min = Math.min(min, p[i]);
        max = Math.max(max, p[i]);
      }
      spans.set(key, (span = [min * 0.95, max * 0.95]));
    }
    // Same frame as `put`: the local x axis projected onto the ground plane.
    const along = Math.cos(yaw) * normal[0] + Math.sin(yaw) * normal[2];
    const ax = Math.cos(yaw) - normal[0] * along;
    const ay = -normal[1] * along;
    const az = Math.sin(yaw) - normal[2] * along;
    const k = scale / Math.hypot(ax, ay, az);
    let lift = 0;
    for (const end of span) lift = Math.max(lift, y + ay * k * end - sampler.height(x + ax * k * end, z + az * k * end));
    return y - Math.max(0, lift - 0.03 * scale);
  }

  /** A few composed groups around the central glade give the eye something close to rest on. */
  function dressGlade(): number {
    if (dist.clearing <= 0.5 || dist.density <= 0) return 0;
    const random = new Random(hashCombine(seed, 331));
    const p = config.plants;
    const has = (id: string) => biome.plants.some(([name]) => name === id);
    const ofKind = (category: PlantCategory) => biome.plants.map(([id]) => id).filter((id) => PLANTS[id].category === category);
    const flowers = p.flower > 0 ? ofKind("flower") : [];
    const ferns = p.fern > 0 ? ofKind("fern") : [];
    let placed = 0;
    const add = (id: string, x: number, z: number, scale: number) => {
      if (!sampler.inside(x, z, 1) || excluded(x, z) || sampler.height(x, z) < waterLine + 0.1) return;
      const spec = PLANTS[id];
      const variant = Math.floor(random.next() * spec.variants);
      const yaw = random.range(0, 6.283);
      const y = sampler.height(x, z) - spec.sink * scale;
      const rest = id === "log" ? settle(id, variant, x, y, z, yaw, sampler.normal(x, z, n3), scale) : y;
      put(`plant:${id}:${variant}`, x, rest, z, yaw, spec.align, sampler.normal(x, z, n3), scale, scale, [random.next(), random.next(), spec.material === "plant" ? 1 : 0, 1]);
      counts[id] = (counts[id] ?? 0) + 1;
      placed++;
    };
    const scatter = (id: string, count: number, cx: number, cz: number, inner: number, outer: number, min: number, max: number) => {
      for (let i = 0; i < count; i++) {
        const a = random.range(0, 6.283);
        const r = random.range(inner, outer);
        add(id, cx + Math.cos(a) * r, cz + Math.sin(a) * r, random.range(min, max) * p.scale);
      }
    };
    /** Thins the sward around a group so its stones, ferns and moss stay visible. */
    const thinSward = (cx: number, cz: number, reach: number) => {
      const cell = (v: number, size: number, n: number) => Math.max(0, Math.min(n - 1, Math.round((v / size + 0.5) * (n - 1))));
      for (let j = cell(cz - reach, depth, nz); j <= cell(cz + reach, depth, nz); j++) {
        for (let i = cell(cx - reach, width, nx); i <= cell(cx + reach, width, nx); i++) {
          const d = Math.hypot((i / (nx - 1) - 0.5) * width - cx, (j / (nz - 1) - 0.5) * depth - cz) / reach;
          mask[(j * nx + i) * 4] *= lerp(0.36, 1, smoothstep(0.35, 1, d));
        }
      }
    };
    // x, z, and whether the group is anchored by a boulder.
    for (const [sx, sz, anchor] of [[-12.5, 19, 1], [-3.2, 24.5, 0], [2.5, 15, 1], [-4, 2, 1], [14, -7, 1]]) {
      const cx = sx + random.spread(1.2);
      const cz = sz + random.spread(1.2);
      thinSward(cx, cz, anchor ? 3.4 : 2.4);
      if (p.rocks > 0 && has("stone")) {
        if (anchor && has("boulder")) add("boulder", cx, cz, random.range(1, 1.6));
        scatter("stone", 4, cx, cz, 0.6, 1.8, 0.3, 0.65);
      }
      if (ferns.length && anchor) scatter(ferns[0], 5, cx, cz, 0.9, 2, 0.7, 1.05);
      if (flowers.length) scatter(flowers[Math.floor(random.next() * flowers.length)], 18, cx, cz, 0.7, 3.4, 1.1, 1.45);
      if (p.cover > 0 && has("moss") && anchor) scatter("moss", 4, cx, cz, 0.4, 1.1, 0.7, 1.2);
    }
    if (p.debris > 0 && has("log")) add("log", -7.5, 12, 1);
    return placed;
  }

  // ------------------------------------------------------------ understory layers

  function placeUnderstory(): number {
    interface Layer {
      key: "tree" | "plant";
      id: string;
      ecology: Ecology;
      density: number;
      scale: [number, number];
      align: number;
      sink: number;
      variants: number;
      solid: number;
      /** Flowers gather where the sun reaches the ground. */
      glade: boolean;
    }
    const layers: Layer[] = [];
    const base = PLANTS.herb.ecology;
    const wanted = config.plants.species;
    const multiplier = (id: string) => config.plants.speciesDensity[id] ?? 1;
    const shrubs = biome.shrubs.slice();
    const plantsList = biome.plants.slice();
    if (wanted !== "all") {
      if (TREES[wanted]?.shrub && !shrubs.some(([id]) => id === wanted)) shrubs.push([wanted, 1]);
      if (PLANTS[wanted] && !plantsList.some(([id]) => id === wanted)) plantsList.push([wanted, 1]);
    }
    for (const [id, m] of shrubs) {
      const e: Ecology = { ...base, slope: 34, ...SHRUB_ECOLOGY[id] };
      const w = treeParamsFor(config, id);
      layers.push({ key: "tree", id, ecology: e, density: e.density * m * config.plants.bush * multiplier(id), scale: [0.62, 1.22], align: 0.3, sink: 0.05, variants: config.trees.variants, solid: TREES[id].radius * 0.55 * w.width, glade: false });
    }
    for (const [id, m] of plantsList) {
      const spec = PLANTS[id];
      const slider = config.plants[CATEGORY_SLIDER[spec.category]] as number;
      const solid = spec.ecology.spacing > 1.9 ? 0.8 : spec.category === "fern" ? 0.3 : 0;
      layers.push({ key: "plant", id, ecology: spec.ecology, density: spec.ecology.density * m * slider * multiplier(id), scale: spec.scale, align: spec.align, sink: spec.sink, variants: spec.variants, solid, glade: spec.category === "flower" });
    }
    // Large, slow-growing occupants claim ground first.
    layers.sort((a, b) => b.ecology.spacing - a.ecology.spacing);

    const area = width * depth;
    const expected = layers.reduce((a, l) => a + l.density, 0) * area * 0.3 * dist.density;
    const budget = Math.min(1, config.performance.maxInstances / Math.max(1, expected));
    let placed = 0;

    for (const layer of layers) {
      const density = layer.density * dist.density * (layer.glade ? 2 : 1);
      if (density <= 0) continue;
      const e = layer.ecology;
      const h = hashString(layer.id);
      const random = new Random(hashCombine(seed, h, (config.plants.speciesSeed[layer.id] ?? 0) * 7349));
      const drift = new Noise(hashCombine(seed, h, 5));
      const cluster = clamp(e.cluster * config.plants.patchiness * dist.clustering, 0, 1.4);
      const threshold = lerp(-1, 0.26, Math.min(1, cluster));
      // Jittered stratification approximates blue noise at this density.
      const cell = 1 / Math.sqrt(density);
      const cols = Math.floor(width / cell);
      const rows = Math.floor(depth / cell);
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const x = (i + random.next()) * cell - width / 2;
          const z = (j + random.next()) * cell - depth / 2;
          const chance = random.next();
          const roll = random.next();
          const field = drift.simplex(x / e.patch, z / e.patch) * 0.75 + drift.simplex((x / e.patch) * 2.7 + 9, (z / e.patch) * 2.7) * 0.25;
          const patch = smoothstep(threshold - 0.12, threshold + 0.3, field);
          if (chance > patch * budget) continue;
          if (layer.glade && chance > patch * budget * (0.5 + 0.5 * land.clearing(x, z))) continue;
          const site = siteAt(x, z);
          if (site.altitude < dist.altitudeMin || site.altitude > dist.altitudeMax) continue;
          if (chance > patch * budget * suitability(e, site, dist.slopeMax) * (layer.glade ? 0.5 + 0.5 * land.clearing(x, z) : 1)) continue;
          const wet = sampler.height(x, z) - waterLine;
          if (e.soil === "wet" ? wet < -0.55 || wet > 0.5 : wet < 0.05) continue;
          if (excluded(x, z)) continue;
          const mid = lerp(layer.scale[0], layer.scale[1], roll);
          // Individuals at the heart of a patch are the largest.
          const scale = mid * lerp(0.82, 1.12, patch) * (layer.id === "boulder" || layer.id === "stone" ? 1 : config.plants.scale);
          const radius = layer.solid * scale;
          if (solids.blocked(x, z, Math.max(0.05, radius * dist.spacing), radius + 3.5)) continue;
          if (radius > 0) solids.add(x, z, radius);
          const variant = Math.floor(random.next() * layer.variants) % Math.max(1, layer.variants);
          const y = sampler.height(x, z) - layer.sink * scale;
          // Only living foliage bends; stones and dead wood (and their shadows) stay put.
          const flex = layer.key === "tree" ? TREES[layer.id].flexibility : PLANTS[layer.id].material === "plant" ? 1 : 0;
          const yaw = random.range(0, 6.283);
          const rest = layer.id === "log" || layer.id === "branch" ? settle(layer.id, variant, x, y, z, yaw, sampler.normal(x, z, n3), scale) : y;
          put(`${layer.key}:${layer.id}:${variant}`, x, rest, z, yaw, layer.align, sampler.normal(x, z, n3), scale, scale * lerp(0.88, 1.12, random.next()), [random.next(), random.next(), flex, site.sun]);
          counts[layer.id] = (counts[layer.id] ?? 0) + 1;
          placed++;
        }
      }
    }
    return placed;
  }
}

function sortIntoCells(key: string, kind: InstanceGroup["kind"], species: string, variant: number, b: Bucket): InstanceGroup {
  const count = b.inst.length / 4;
  const size = kind === "plant" ? 14 : 12;
  const ids = new Array<number>(count);
  const codes = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    ids[i] = i;
    codes[i] = (Math.floor(b.m[i * 16 + 12] / size) + 5000) * 10000 + Math.floor(b.m[i * 16 + 14] / size) + 5000;
  }
  ids.sort((p, q) => codes[p] - codes[q]);
  const matrices = new Float32Array(count * 16);
  const inst = new Float32Array(count * 4);
  const cells: number[] = [];
  const ranges: number[] = [];
  let start = 0;
  for (let i = 0; i < count; i++) {
    const s = ids[i];
    for (let k = 0; k < 16; k++) matrices[i * 16 + k] = b.m[s * 16 + k];
    for (let k = 0; k < 4; k++) inst[i * 4 + k] = b.inst[s * 4 + k];
    if (i === count - 1 || codes[ids[i + 1]] !== codes[s]) {
      let ax = Infinity, ay = Infinity, az = Infinity, bx = -Infinity, by = -Infinity, bz = -Infinity;
      for (let k = start; k <= i; k++) {
        const x = matrices[k * 16 + 12];
        const y = matrices[k * 16 + 13];
        const z = matrices[k * 16 + 14];
        ax = Math.min(ax, x);
        bx = Math.max(bx, x);
        ay = Math.min(ay, y);
        by = Math.max(by, y);
        az = Math.min(az, z);
        bz = Math.max(bz, z);
      }
      cells.push((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, Math.hypot(bx - ax, by - ay, bz - az) / 2);
      ranges.push(start, i - start + 1);
      start = i + 1;
    }
  }
  return { key, kind, species, variant, count, matrices, inst, cells: new Float32Array(cells), ranges: new Uint32Array(ranges) };
}

export type { Biome };
