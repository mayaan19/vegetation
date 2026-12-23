import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CONFIG, mergeConfig } from "../src/engine/core/Config";
import { applyBiome } from "../src/engine/ecosystem/BiomeManager";
import { generateTerrain } from "../src/engine/terrain/TerrainGenerator";
import { TerrainSampler } from "../src/engine/terrain/TerrainSampler";

const small = (biome: Parameters<typeof applyBiome>[1] = "temperate") => {
  const c = applyBiome(mergeConfig(DEFAULT_CONFIG), biome);
  Object.assign(c.terrain, { width: 192, depth: 192, resolution: 192 });
  return c;
};

test("heights are finite and every surface normal is a unit vector", () => {
  for (const biome of ["temperate", "alpine"] as const) {
    const t = generateTerrain(small(biome));
    assert.equal(t.heights.length, t.nx * t.nz);
    for (const h of t.heights) assert.ok(Number.isFinite(h));
    for (let k = 0; k < t.nx * t.nz; k++) {
      const x = (t.surface[k * 4] / 255) * 2 - 1;
      const z = (t.surface[k * 4 + 1] / 255) * 2 - 1;
      assert.ok(x * x + z * z <= 1.02, `normal at ${k} leaves the unit sphere`);
    }
  }
});

test("the CPU sampler matches the rendered grid exactly", () => {
  const t = generateTerrain(small());
  const s = new TerrainSampler(t);
  for (let j = 0; j < t.nz; j += 17) {
    for (let i = 0; i < t.nx; i += 13) {
      const x = -t.width / 2 + (i / (t.nx - 1)) * t.width;
      const z = -t.depth / 2 + (j / (t.nz - 1)) * t.depth;
      assert.ok(Math.abs(s.height(x, z) - t.heights[j * t.nx + i]) < 1e-3);
    }
  }
});

test("the horizon backdrop starts on the terrain border", () => {
  const t = generateTerrain(small());
  const n = t.backdrop.positions.length / 3 / 41;
  const s = new TerrainSampler(t);
  for (let b = 0; b < n; b++) {
    const [x, y, z] = t.backdrop.positions.subarray(b * 3, b * 3 + 3);
    assert.ok(Math.abs(s.height(x, z) - y) < 1e-3, "backdrop ring 0 must weld to the terrain edge");
  }
});

test("terrain is deterministic per seed", () => {
  const a = generateTerrain(small());
  const b = generateTerrain(small());
  assert.deepEqual(a.heights, b.heights);
  const c = small();
  c.seed += 1;
  assert.notDeepEqual(generateTerrain(c).heights, a.heights);
});

test("an external heightmap is resampled over the configured extent", () => {
  const source = { width: 2, height: 2, data: new Float32Array([0, 10, 0, 10]) };
  const t = generateTerrain(small(), source);
  const s = new TerrainSampler(t);
  assert.ok(Math.abs(s.height(-96, 0) - 0) < 1e-3);
  assert.ok(Math.abs(s.height(0, 0) - 5) < 0.1);
  assert.ok(Math.abs(s.height(96, 0) - 10) < 1e-2);
});
