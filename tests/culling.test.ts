import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { DEFAULT_CONFIG, DEFAULT_TREE_PARAMS, mergeConfig } from "../src/engine/core/Config";
import { runTask } from "../src/engine/core/ProceduralGenerator";
import { Random } from "../src/engine/core/Random";
import { BIOMES } from "../src/engine/ecosystem/BiomeManager";
import type { Distribution, InstanceGroup } from "../src/engine/ecosystem/DistributionManager";
import { createSharedUniforms } from "../src/engine/materials/SharedUniforms";
import { makeFade } from "../src/engine/materials/VegetationMaterials";
import { type CullState, FLOOR_REACH, InstancePool } from "../src/engine/rendering/InstancePool";
import { boundsOf } from "../src/engine/rendering/gpu";
import type { TerrainData } from "../src/engine/terrain/TerrainGenerator";
import { TerrainSampler } from "../src/engine/terrain/TerrainSampler";
import { GrassRenderer } from "../src/engine/vegetation/grass/GrassRenderer";
import { TILE, progressivePoisson } from "../src/engine/vegetation/grass/GrassGenerator";
import { generateTree } from "../src/engine/vegetation/trees/TreeGenerator";

const config = mergeConfig(DEFAULT_CONFIG);
const terrain = runTask({ type: "terrain", config }) as TerrainData;
const layout = runTask({ type: "distribute", config, terrain }) as Distribution;
const sampler = new TerrainSampler(terrain);

const SUN = new THREE.Vector3(0.53, 0.515, -0.67).normalize();
const NEAR_END = 29.2;
const FAR_START = 26.3;
const SHADOWS = 110;

function camera(random: Random): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(random.range(38, 55), 16 / 9, 0.08, 3200);
  const x = random.range(-150, 150);
  const z = random.range(-150, 150);
  cam.position.set(x, sampler.height(x, z) + random.range(0.5, random.next() < 0.3 ? 60 : 4), z);
  cam.rotation.set(random.range(-0.7, 0.25), random.range(0, 6.28), 0, "YXZ");
  cam.updateMatrixWorld();
  return cam;
}

/** The camera as it may have drifted before the engine culls again. */
function drifted(cam: THREE.PerspectiveCamera, random: Random): THREE.PerspectiveCamera {
  const c = cam.clone();
  c.position.add(new THREE.Vector3(random.spread(1), random.spread(1), random.spread(1)).setLength(0.19));
  c.rotation.set(cam.rotation.x + random.spread(0.0085), cam.rotation.y + random.spread(0.0085), 0, "YXZ");
  c.updateMatrixWorld();
  return c;
}

function planesOf(cam: THREE.PerspectiveCamera): Float32Array {
  const f = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  return new Float32Array(f.planes.flatMap((p) => [p.normal.x, p.normal.y, p.normal.z, p.constant]));
}

function stateFor(cam: THREE.PerspectiveCamera): CullState {
  const planes = planesOf(cam);
  const f = cam.getWorldDirection(new THREE.Vector3());
  const eye = f.dot(cam.position);
  const slice = (from: number, to: number) => {
    const r = new Float32Array(planes);
    r.set([f.x, f.y, f.z, -eye - from, -f.x, -f.y, -f.z, eye + to], 16);
    return r;
  };
  return {
    x: cam.position.x, y: cam.position.y, z: cam.position.z,
    planes, culling: true, lod: 1, render: 1, slack: 0.25, turn: 0.0135,
    shadowDistance: SHADOWS, shadowNear: SHADOWS * 0.36 + 6,
    receivers: [slice(0, NEAR_END), slice(FAR_START, SHADOWS)],
    sunX: SUN.x, sunY: SUN.y, sunZ: SUN.z, floor: terrain.minHeight, gale: 0, treeFlex: 1, plantFlex: 1,
  };
}

const inFrustum = (p: Float32Array, v: THREE.Vector3) => {
  for (let k = 0; k < 24; k += 4) if (p[k] * v.x + p[k + 1] * v.y + p[k + 2] * v.z + p[k + 3] < 0) return false;
  return true;
};

const tree = generateTree("oak", 0, config.seed, DEFAULT_TREE_PARAMS);
const vertices = tree.lods[0].leaves!.position;
const bounds = boundsOf(tree.lods[0].wood, tree.lods[0].leaves, tree.lods[1].wood, tree.lods[1].leaves);

function pool(): { pool: InstancePool; group: InstanceGroup; matrices: Float32Array } {
  const source = layout.groups.filter((g) => g.kind === "tree").sort((a, b) => b.count - a.count)[0];
  const group = structuredClone(source);
  const matrices = group.matrices.slice();
  const g = new THREE.BufferGeometry();
  const m = new THREE.MeshBasicMaterial();
  const level = (far: number, band: number, scale: "lod" | "render") => ({ parts: [{ geometry: g, material: m }], far, band, scale, fade: makeFade(), order: 0 });
  const made = new InstancePool(group, [level(27, 3.8, "lod"), level(74, 8, "lod"), level(3000, 200, "render")], { parts: [{ geometry: g, material: m }], range: 400 }, bounds, (x, z) => sampler.lowestNear(x, z, FLOOR_REACH));
  return { pool: made, group, matrices };
}

/** Positions present in the draw list of a layer; instances are identified by where they stand. */
function drawn(layer: { count: number; meshes: THREE.InstancedMesh[] }): Set<string> {
  const a = layer.meshes[0].instanceMatrix.array;
  const out = new Set<string>();
  for (let i = 0; i < layer.count; i++) out.add(`${a[i * 16 + 12]},${a[i * 16 + 14]}`);
  return out;
}

test("no tree with a visible vertex is ever culled, at any detail level", () => {
  const { pool: p, matrices } = pool();
  const layers = (p as unknown as { layers: { count: number; meshes: THREE.InstancedMesh[] }[] }).layers;
  const spans = [[-11, 27], [23.2, 74], [66, 3000]];
  const random = new Random(5);
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  let checked = 0;
  let submitted = 0;
  for (let c = 0; c < 40; c++) {
    const cam = camera(random);
    p.update(stateFor(cam));
    const lists = layers.map(drawn);
    submitted += layers.reduce((a, l) => a + l.count, 0);
    const now = drifted(cam, random);
    const planes = planesOf(now);
    for (let i = 0; i < matrices.length / 16; i++) {
      m.fromArray(matrices, i * 16);
      const key = `${matrices[i * 16 + 12]},${matrices[i * 16 + 14]}`;
      const d = now.position.distanceTo(v.setFromMatrixPosition(m));
      let seen = false;
      for (let k = 0; k < vertices.length && !seen; k += 3 * 97) seen = inFrustum(planes, v.fromArray(vertices, k).applyMatrix4(m));
      if (!seen) continue;
      spans.forEach(([near, far], l) => {
        if (d <= near || d >= far) return;
        checked++;
        assert.ok(lists[l].has(key), `view ${c}: tree ${i} at ${d.toFixed(1)} m is missing from level ${l}`);
      });
    }
  }
  assert.ok(checked > 1000, `only ${checked} visible trees exercised`);
  assert.ok(submitted < (matrices.length / 16) * 40, "culling submits more than the whole forest");
});

test("no caster whose shadow lands on a visible surface is dropped from its cascade", () => {
  const { pool: p, matrices, group } = pool();
  const layers = (p as unknown as { shadows: { count: number; meshes: THREE.InstancedMesh[] }[] }).shadows;
  const random = new Random(9);
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  let checked = 0;
  for (let c = 0; c < 30; c++) {
    const cam = camera(random);
    const state = stateFor(cam);
    p.update(state);
    const lists = layers.map(drawn);
    const now = drifted(cam, random);
    const receivers = stateFor(now).receivers;
    // Casters are range-limited per cell, as in the original renderer.
    const cellOf = new Int32Array(group.count);
    for (let k = 0; k < group.ranges.length / 2; k++) cellOf.fill(k, group.ranges[k * 2], group.ranges[k * 2] + group.ranges[k * 2 + 1]);
    for (let i = 0; i < group.count; i++) {
      const cell = cellOf[i] * 4;
      const d = Math.hypot(group.cells[cell] - state.x, group.cells[cell + 1] - state.y, group.cells[cell + 2] - state.z) - group.cells[cell + 3];
      if (d >= SHADOWS) continue;
      m.fromArray(matrices, i * 16);
      const key = `${matrices[i * 16 + 12]},${matrices[i * 16 + 14]}`;
      for (let l = 0; l < 2; l++) {
        if (l === 0 && d >= state.shadowNear) continue;
        let shades = false;
        for (let k = 0; k < vertices.length && !shades; k += 3 * 211) {
          v.fromArray(vertices, k).applyMatrix4(m);
          // March towards the ground exactly as the light does.
          for (let s = 0; s < 80 && !shades; s++) {
            if (!sampler.inside(v.x, v.z) || v.y < sampler.height(v.x, v.z) - 0.6) break;
            shades = inFrustum(receivers[l], v);
            v.addScaledVector(SUN, -0.6);
          }
        }
        if (!shades) continue;
        checked++;
        assert.ok(lists[l].has(key), `view ${c}: caster ${i} missing from cascade ${l}`);
      }
    }
  }
  assert.ok(checked > 500, `only ${checked} casters exercised`);
});

test("an unchanged view uploads nothing", () => {
  const { pool: p } = pool();
  const cam = camera(new Random(3));
  p.update(stateFor(cam));
  const layer = (p as unknown as { layers: { meshes: THREE.InstancedMesh[]; count: number }[] }).layers[2];
  const version = layer.meshes[0].instanceMatrix.version;
  p.update(stateFor(cam));
  assert.equal(layer.meshes[0].instanceMatrix.version, version);
});

test("every living blade of grass is inside the prefix its tile draws", () => {
  const shared = createSharedUniforms();
  const size = 256;
  const noise = new Uint8Array(size * size * 4);
  const random = new Random(11);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(random.next() * 256);
  shared.uNoise.value = new THREE.DataTexture(noise, size, size);
  shared.uTerrain.value.set(terrain.width, terrain.depth, terrain.nx, terrain.nz);
  const grass = new GrassRenderer(shared);
  grass.configure(config, BIOMES.temperate);
  grass.setGround(sampler, layout.mask);
  const roots = progressivePoisson(3600, 91);
  const levels = (grass as unknown as { levels: { blades: number; batches: { tiles: THREE.InstancedBufferAttribute; blades: number; count: number }[] }[] }).levels;

  const bilinear = (data: Uint8Array, w: number, h: number, channel: number, u: number, v: number, wrap: boolean) => {
    const x = u * w - 0.5;
    const y = v * h - 0.5;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const at = (a: number, b: number) => data[(wrap ? ((b % h) + h) % h : Math.max(0, Math.min(h - 1, b))) * w * 4 + (wrap ? ((a % w) + w) % w : Math.max(0, Math.min(w - 1, a))) * 4 + channel] / 255;
    const [fx, fy] = [x - i, y - j];
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy;
  };
  const range = shared.uGrassRange.value;
  const thickest = Math.max(...shared.uGrassHabit.value.map((h) => h.x));
  let alive = 0;
  let submitted = 0;
  let original = 0;
  for (let c = 0; c < 12; c++) {
    const cam = camera(random);
    grass.update(cam, 540, true);
    for (const l of levels) {
      for (const b of l.batches) {
        const t = b.tiles.array;
        submitted += b.count * b.blades;
        original += b.count * l.blades;
        for (let q = 0; q < b.count; q++) {
          for (let r = b.blades; r < l.blades; r += 13) {
            const lx = roots[r * 2] - TILE / 2;
            const lz = roots[r * 2 + 1] - TILE / 2;
            const [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][t[q * 4 + 2]];
            const x = t[q * 4] + lx * cos - lz * sin;
            const z = t[q * 4 + 1] + lx * sin + lz * cos;
            const u = ((x / terrain.width + 0.5) * (terrain.nx - 1)) / terrain.nx + 0.5 / terrain.nx;
            const v = ((z / terrain.depth + 0.5) * (terrain.nz - 1)) / terrain.nz + 0.5 / terrain.nz;
            const cover = bilinear(layout.mask, terrain.nx, terrain.nz, 0, u, v, false) * (1 + (0.45 + bilinear(noise, size, size, 3, x * 0.041 + 0.17, z * 0.041 + 0.17, true) * 1.1 - 1) * Math.min(1, range.w * 0.75));
            const d = cam.position.distanceTo(new THREE.Vector3(x, sampler.height(x, z), z));
            const want = cover * thickest * range.z / (1 + Math.pow(Math.max(0, d - 5) / 13, 1.55));
            if (want > r / 3600) alive++;
          }
        }
      }
    }
  }
  assert.equal(alive, 0, `${alive} living blades were trimmed`);
  // White noise is the worst case for the bound; the engine's smooth noise trims far more.
  assert.ok(submitted < original * 0.85, `prefixes only trim ${(100 * (1 - submitted / original)).toFixed(0)} %`);
});
