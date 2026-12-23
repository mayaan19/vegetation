import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_TREE_PARAMS } from "../src/engine/core/Config";
import type { GeometryData } from "../src/engine/core/MeshBuilder";
import { TILE, progressivePoisson } from "../src/engine/vegetation/grass/GrassGenerator";
import { PLANTS, generatePlant } from "../src/engine/vegetation/plants/PlantSpecies";
import { generateTree } from "../src/engine/vegetation/trees/TreeGenerator";
import { TREES, TREE_IDS } from "../src/engine/vegetation/trees/TreeSpecies";

function validate(g: GeometryData, label: string) {
  const n = g.position.length / 3;
  assert.ok(n > 0, `${label}: empty`);
  assert.equal(g.normal.length, n * 4, `${label}: normals`);
  assert.equal(g.uv.length, n * 2, `${label}: uvs`);
  assert.equal(g.wind.length, n * 4, `${label}: wind`);
  assert.equal(g.data.length, n * 4, `${label}: data`);
  if (g.color) assert.equal(g.color.length, n * 4, `${label}: colour`);
  for (const v of g.position) assert.ok(Number.isFinite(v), `${label}: non-finite vertex`);
  for (const i of g.index) assert.ok(i < n, `${label}: index out of range`);
  assert.equal(g.index.length % 3, 0, `${label}: not a triangle list`);
}

test("every tree species grows valid geometry at both detail levels", () => {
  for (const id of Object.keys(TREES)) {
    const tree = generateTree(id, 0, 1847, DEFAULT_TREE_PARAMS);
    for (const [i, lod] of tree.lods.entries()) {
      validate(lod.wood, `${id} wood LOD${i}`);
      if (lod.leaves) validate(lod.leaves, `${id} leaves LOD${i}`);
      else assert.equal(TREES[id].leaf, null, `${id}: foliage missing`);
    }
    assert.ok(tree.height > TREES[id].height * 0.5 && tree.height < TREES[id].height * 1.8, `${id}: implausible height ${tree.height}`);
    const low = tree.lods[1].wood.index.length + (tree.lods[1].leaves?.index.length ?? 0);
    const high = tree.lods[0].wood.index.length + (tree.lods[0].leaves?.index.length ?? 0);
    assert.ok(low < high * 0.45, `${id}: LOD1 saves too little`);
  }
});

test("tree growth is deterministic and seeds differ", () => {
  const a = generateTree("oak", 0, 1847, DEFAULT_TREE_PARAMS);
  const b = generateTree("oak", 0, 1847, DEFAULT_TREE_PARAMS);
  assert.deepEqual(a.lods[0].wood.position, b.lods[0].wood.position);
  const c = generateTree("oak", 1, 1847, DEFAULT_TREE_PARAMS);
  assert.notDeepEqual(c.lods[0].wood.position, a.lods[0].wood.position);
});

test("the requested species are all present", () => {
  const required = ["oak", "maple", "birch", "willow", "pine", "spruce", "fir", "cedar", "cypress", "palm", "tropical", "aspen", "beech", "dead", "ancient"];
  for (const id of required) assert.ok(TREE_IDS.includes(id), `missing species ${id}`);
});

test("species silhouettes are measurably different", () => {
  const shape = (id: string) => {
    const t = generateTree(id, 0, 1847, DEFAULT_TREE_PARAMS);
    const p = t.lods[0].leaves?.position ?? t.lods[0].wood.position;
    let r = 0;
    let top = 0;
    for (let i = 0; i < p.length; i += 3) {
      r = Math.max(r, Math.hypot(p[i], p[i + 2]));
      top = Math.max(top, p[i + 1]);
    }
    return top / r;
  };
  assert.ok(shape("cypress") > shape("oak") * 2.5, "cypress must be a narrow column");
  assert.ok(shape("spruce") > shape("cedar") * 1.3, "spruce taller and narrower than cedar");
  assert.ok(shape("birch") > shape("oak") * 1.2, "birch narrower than oak");
});

test("every plant species builds valid geometry", () => {
  for (const id of Object.keys(PLANTS)) {
    const plant = generatePlant(id, 0, 1847);
    validate(plant.lods[0], `${id} LOD0`);
    validate(plant.lods[1], `${id} LOD1`);
    assert.ok(plant.lods[1].index.length <= plant.lods[0].index.length, `${id}: LOD1 heavier than LOD0`);
  }
});

test("grass roots stay inside the tile and any prefix covers it evenly", () => {
  const roots = progressivePoisson(3600, 91);
  for (const v of roots) assert.ok(v >= 0 && v <= TILE);
  const quadrant = [0, 0, 0, 0];
  for (let i = 0; i < 400; i++) quadrant[(roots[i * 2] > TILE / 2 ? 1 : 0) + (roots[i * 2 + 1] > TILE / 2 ? 2 : 0)]++;
  for (const q of quadrant) assert.ok(q > 70 && q < 130, `uneven prefix ${quadrant}`);
});
