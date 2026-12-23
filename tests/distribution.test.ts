import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CONFIG, type EngineConfig, mergeConfig } from "../src/engine/core/Config";
import { BIOMES, applyBiome } from "../src/engine/ecosystem/BiomeManager";
import { type Distribution, distribute } from "../src/engine/ecosystem/DistributionManager";
import { TREE_ECOLOGY } from "../src/engine/ecosystem/EcologicalRules";
import { type TerrainData, generateTerrain } from "../src/engine/terrain/TerrainGenerator";
import { TerrainSampler } from "../src/engine/terrain/TerrainSampler";
import { PLANTS, generatePlant } from "../src/engine/vegetation/plants/PlantSpecies";

type Biome = Parameters<typeof applyBiome>[1];

const config = (biome: Biome = "temperate") => {
  const c = applyBiome(mergeConfig(DEFAULT_CONFIG), biome);
  Object.assign(c.terrain, { width: 192, depth: 192, resolution: 192 });
  return c;
};

const run = (c: EngineConfig) => {
  const terrain = generateTerrain(c);
  return { terrain, sampler: new TerrainSampler(terrain), d: distribute(c, terrain) };
};

/** Every instance anchored inside the terrain, as { species, x, y, z, m }. */
function* instances(d: Distribution, sampler: TerrainSampler) {
  for (const g of d.groups) {
    for (let i = 0; i < g.count; i++) {
      const m = g.matrices.subarray(i * 16, i * 16 + 16);
      if (sampler.inside(m[12], m[14], 0)) yield { kind: g.kind, species: g.species, variant: g.variant, x: m[12], y: m[13], z: m[14], m };
    }
  }
}

test("every biome plants finite, grounded vegetation that stays out of open water", () => {
  for (const biome of Object.keys(BIOMES) as Biome[]) {
    const { terrain, sampler, d } = run(config(biome));
    assert.ok(d.plants > 1000, `${biome}: understory missing`);
    for (const it of instances(d, sampler)) {
      for (const v of it.m) assert.ok(Number.isFinite(v), `${biome}: NaN transform for ${it.species}`);
      const ground = sampler.height(it.x, it.z);
      assert.ok(it.y - ground < 0.15, `${biome}: ${it.species} floats ${(it.y - ground).toFixed(2)} m`);
      if (PLANTS[it.species]?.ecology.soil !== "wet") {
        assert.ok(ground > terrain.waterLevel - 0.01, `${biome}: ${it.species} stands in water`);
      }
    }
  }
});

test("fallen logs do not hang in the air at their ends", () => {
  const c = config("woodland");
  c.plants.speciesDensity.log = 6;
  const { sampler, d } = run(c);
  let checked = 0;
  const shapes = new Map<number, [number, number, number]>();
  for (const it of instances(d, sampler)) {
    if (it.species !== "log") continue;
    let shape = shapes.get(it.variant);
    if (!shape) {
      const p = generatePlant("log", it.variant, c.seed).lods[0].position;
      let min = Infinity;
      let max = -Infinity;
      let bottom = Infinity;
      for (let i = 0; i < p.length; i += 3) {
        if (Math.abs(p[i + 2]) > 0.35) continue;
        min = Math.min(min, p[i]);
        max = Math.max(max, p[i]);
        bottom = Math.min(bottom, p[i + 1]);
      }
      shapes.set(it.variant, (shape = [min * 0.9, max * 0.9, bottom]));
    }
    const m = it.m;
    for (const x of [shape[0], shape[1]]) {
      const wx = m[0] * x + m[4] * shape[2] + m[12];
      const wy = m[1] * x + m[5] * shape[2] + m[13];
      const wz = m[2] * x + m[6] * shape[2] + m[14];
      if (!sampler.inside(wx, wz)) continue;
      assert.ok(wy - sampler.height(wx, wz) < 0.3, `log end floats ${(wy - sampler.height(wx, wz)).toFixed(2)} m`);
      checked++;
    }
  }
  assert.ok(checked > 20, `only ${checked} log ends checked`);
});

test("exclusion zones stay empty", () => {
  const c = config();
  c.distribution.exclusions.push({ x: 30, z: -20, radius: 18, strength: 0 });
  const { sampler, d } = run(c);
  for (const it of instances(d, sampler)) assert.ok(Math.hypot(it.x - 30, it.z + 20) >= 18 - 1e-6, `${it.species} inside exclusion zone`);
  const clear = run(config());
  const inside = [...instances(clear.d, clear.sampler)].filter((it) => Math.hypot(it.x - 30, it.z + 20) < 18);
  assert.ok(inside.length > 50, "the zone must have covered real vegetation");
});

test("zero density plants nothing", () => {
  const c = config();
  c.distribution.density = 0;
  const { d } = run(c);
  assert.equal(d.trees, 0);
  assert.equal(d.plants, 0);
});

test("tree density scales the forest roughly in proportion", () => {
  const sparse = config();
  sparse.trees.density = 0.3;
  const ratio = run(sparse).d.trees / run(config()).d.trees;
  assert.ok(ratio > 0.15 && ratio < 0.5, `density 0.3 kept ${(ratio * 100).toFixed(0)}% of the trees`);
});

test("trees respect the slope limit of their habitat", () => {
  const c = config("alpine");
  const { sampler, d } = run(c);
  for (const it of instances(d, sampler)) {
    const habitat = TREE_ECOLOGY[it.species];
    if (it.kind !== "tree" || !habitat) continue;
    const n = sampler.normal(it.x, it.z);
    const slope = (Math.acos(Math.min(1, n[1])) * 180) / Math.PI;
    assert.ok(slope <= habitat.slope + 0.5, `${it.species} on a ${slope.toFixed(0)} degree slope`);
  }
});

test("the same configuration gives the same layout", () => {
  const a = run(config()).d;
  const b = run(config()).d;
  assert.deepEqual(a.counts, b.counts);
  assert.deepEqual(a.groups[0].matrices, b.groups[0].matrices);
});

test("choosing a shrub in the tree species control does not crash", () => {
  const c = config();
  c.trees.species = "hazel";
  assert.doesNotThrow(() => run(c));
});

test("a species that is foreign to the biome still appears in numbers", () => {
  const c = config("mediterranean");
  c.trees.species = "willow";
  const { d } = run(c);
  assert.ok((d.counts.willow ?? 0) > d.trees * 0.08, `only ${d.counts.willow ?? 0} willows among ${d.trees} trees`);
});

test("choosing a native species gives a pure stand of it", () => {
  const c = config("temperate");
  c.trees.species = "birch";
  const { d } = run(c);
  const canopy = d.groups.filter((g) => g.kind === "tree" && TREE_ECOLOGY[g.species]);
  assert.ok(canopy.every((g) => g.species === "birch"));
});
