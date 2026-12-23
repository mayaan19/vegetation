import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CONFIG, PARAMETERS, cloneConfig, mergeConfig } from "../src/engine/core/Config";
import { sanitizeConfig } from "../src/engine/core/presets";

test("every UI parameter has a default inside its range", () => {
  for (const p of PARAMETERS) {
    if (p.perSpecies) continue;
    const value = (DEFAULT_CONFIG[p.section] as unknown as Record<string, unknown>)[p.key];
    assert.notEqual(value, undefined, `${p.section}.${p.key} has no default`);
    if (typeof value === "number") assert.ok(value >= p.min! && value <= p.max!, `${p.section}.${p.key} default out of range`);
  }
});

test("a saved preset survives the round trip unchanged", () => {
  const c = mergeConfig(DEFAULT_CONFIG);
  c.biome = "pine";
  c.seed = 42;
  c.trees.species = "pine";
  c.trees.params = { pine: { height: 1.3, leafHue: -0.5 } };
  c.plants.speciesDensity = { fern: 2 };
  c.wind.zones = [{ x: 1, z: 2, radius: 3, strength: 0.2 }];
  c.distribution.exclusions = [{ x: 5, z: 6, radius: 7, strength: 0 }];
  assert.deepEqual(sanitizeConfig(JSON.parse(JSON.stringify(c))), c);
});

test("hostile or stale preset values fall back instead of breaking the engine", () => {
  const bad = sanitizeConfig({
    biome: "moon",
    trees: { species: "hazel", density: 1e9, params: { unicorn: { height: 2 }, oak: { height: "tall", nonsense: 3 } } },
    grass: { species: "__proto__", density: "lots" },
    plants: { species: "triffid", speciesDensity: { fern: -4, x: 2 } },
    distribution: { exclusions: "all", seed: 2.7 },
    wind: { zones: [{ x: "a" }, null] },
    materials: { grassTint: "red" },
    performance: { adaptive: "yes" },
  });
  const d = cloneConfig(DEFAULT_CONFIG);
  assert.equal(bad.biome, d.biome);
  assert.equal(bad.trees.species, "all");
  assert.equal(bad.trees.density, 2);
  assert.deepEqual(bad.trees.params, { oak: { height: 1 } });
  assert.equal(bad.grass.species, "biome");
  assert.equal(bad.grass.density, d.grass.density);
  assert.equal(bad.plants.species, "all");
  assert.deepEqual(bad.plants.speciesDensity, { fern: 0 });
  assert.deepEqual(bad.distribution.exclusions, []);
  assert.equal(bad.distribution.seed, 2);
  assert.deepEqual(bad.wind.zones, []);
  assert.equal(bad.materials.grassTint, "#ffffff");
  assert.equal(bad.performance.adaptive, true);
});

test("garbage input yields the default configuration", () => {
  for (const input of [null, 7, "preset", []]) assert.deepEqual(sanitizeConfig(input), DEFAULT_CONFIG);
});
