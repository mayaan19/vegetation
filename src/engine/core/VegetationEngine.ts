import * as THREE from "three";
import { WindManager } from "../animation/WindManager";
import { CameraController, type Viewpoint } from "../controls/CameraController";
import { BIOMES, applyBiome } from "../ecosystem/BiomeManager";
import type { Distribution, InstanceGroup } from "../ecosystem/DistributionManager";
import { Atmosphere } from "../environment/Atmosphere";
import { Water } from "../environment/Water";
import type { Uniforms } from "../materials/MaterialFactory";
import { createSharedUniforms } from "../materials/SharedUniforms";
import { type SurfaceArrays, TextureBaker } from "../materials/TextureBaker";
import {
  barkUniforms,
  createBarkMaterial,
  createFoliageDepthMaterial,
  createFoliageMaterial,
  createPlantDepthMaterial,
  createPlantMaterial,
  createRockMaterial,
  createWoodDepthMaterial,
  leafUniforms,
  makeFade,
} from "../materials/VegetationMaterials";
import { type Impostor, ImpostorBaker, createImpostorMaterial } from "../rendering/ImpostorBaker";
import { type CullState, InstancePool, type PoolLevel, type PoolPart, type PoolShadow } from "../rendering/InstancePool";
import { PostPipeline } from "../rendering/PostPipeline";
import type { HeightmapSource, TerrainData } from "../terrain/TerrainGenerator";
import { TerrainRenderer } from "../terrain/TerrainRenderer";
import { TerrainSampler } from "../terrain/TerrainSampler";
import { GrassRenderer } from "../vegetation/grass/GrassRenderer";
import { type LeafAtlas, bakeLeafAtlas } from "../vegetation/leaves/LeafAtlas";
import { LEAVES } from "../vegetation/leaves/LeafLibrary";
import { PLANTS } from "../vegetation/plants/PlantSpecies";
import type { TreeVariant } from "../vegetation/trees/TreeGenerator";
import { TREES } from "../vegetation/trees/TreeSpecies";
import { type BiomeId, type EngineConfig, type Scope, type Zone, cloneConfig, treeParamsFor } from "./Config";
import type { GeometryData } from "./MeshBuilder";
import { WorkerPool } from "./WorkerPool";

export interface EngineStats {
  fps: number;
  calls: number;
  triangles: number;
  instances: number;
  blades: number;
  virtualBlades: number;
  trees: number;
  plants: number;
  scale: number;
  counts: Record<string, number>;
}

export interface EngineEvents {
  onProgress?: (label: string, value: number) => void;
  onReady?: () => void;
  onStats?: (stats: EngineStats) => void;
  onError?: (message: string) => void;
}

interface TreeAsset {
  key: string;
  variant: TreeVariant;
  geometries: { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry | null }[];
  vine: THREE.BufferGeometry | null;
  impostor: Impostor;
  bark: Uniforms;
  leaf: Uniforms;
}

interface PlantAsset {
  key: string;
  geometries: [THREE.BufferGeometry, THREE.BufferGeometry];
  size: { radius: number; height: number };
}

export const VIEWPOINTS: Viewpoint[] = [
  { id: "glade", name: "Glade", eye: [-9, 31, 1.75], look: [7, -20, 2.9], fov: 44 },
  { id: "edge", name: "Forest edge", eye: [24, 8, 1.6], look: [52, -10, 3.4], fov: 46 },
  { id: "meadow", name: "In the grass", eye: [2, 14, 0.62], look: [-10, -16, 1.5], fov: 40 },
  { id: "interior", name: "Under the canopy", eye: [58, -34, 1.7], look: [84, -56, 4.5], fov: 50 },
  { id: "overlook", name: "Overlook", eye: [-30, 74, 26], look: [14, -40, 0], fov: 46 },
];

const toGeometry = (d: GeometryData): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(d.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(d.normal, 4, true));
  g.setAttribute("uv", new THREE.BufferAttribute(d.uv, 2));
  g.setAttribute("aWind", new THREE.BufferAttribute(d.wind, 4, true));
  g.setAttribute("aData", new THREE.BufferAttribute(d.data, 4, true));
  if (d.color) g.setAttribute("aColor", new THREE.BufferAttribute(d.color, 4, true));
  g.setIndex(new THREE.BufferAttribute(d.index, 1));
  return g;
};

const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Public entry point of the ecosystem. Owns the renderer, worker pool and subsystems, and maps
 * configuration changes onto the smallest amount of regeneration.
 */
export class VegetationEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.08, 3200);
  readonly controls: CameraController;
  config: EngineConfig;
  sampler: TerrainSampler | null = null;

  private shared = createSharedUniforms();
  private wind = new WindManager(this.shared);
  private workers = new WorkerPool();
  private atmosphere: Atmosphere;
  private water: Water;
  private post: PostPipeline;
  private terrain: TerrainRenderer;
  private grass: GrassRenderer;
  private groundArrays: SurfaceArrays;
  private barkArrays: SurfaceArrays;
  private impostors: ImpostorBaker;
  private atlases = new Map<string, LeafAtlas>();
  private traits = new Map<string, { value: THREE.Vector4 }>();
  private trees = new Map<string, TreeAsset>();
  private plants = new Map<string, PlantAsset>();
  private pools: InstancePool[] = [];
  private poolGroup = new THREE.Group();
  private quad = new THREE.PlaneGeometry(2, 2);
  private depth: { wood: THREE.MeshDepthMaterial; plant: THREE.MeshDepthMaterial };
  private terrainData: TerrainData | null = null;
  private distribution: Distribution | null = null;
  private heightmap: HeightmapSource | undefined;
  private cleared = false;
  private terrainDirty = false;
  private settled = false;
  private build = 0;
  private running = true;
  private frame = 0;
  private last = 0;
  private elapsed = 0;
  private observer: ResizeObserver;
  private cullPosition = new THREE.Vector3(1e9, 0, 0);
  private cullRotation = new THREE.Quaternion();
  private cullDirty = true;
  private shadowDirty = 2;
  private adaptive = 1;
  private frameTimes: number[] = [];
  private statsClock = 0;
  private first = true;
  private pendingScope: Scope | null = null;
  private timer = 0;

  constructor(
    private container: HTMLElement,
    config: EngineConfig,
    private events: EngineEvents = {},
  ) {
    this.config = cloneConfig(config);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false });
    const r = this.renderer;
    r.outputColorSpace = THREE.LinearSRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.info.autoReset = false;
    const canvas = r.domElement;
    canvas.style.cssText = "display:block;width:100%;height:100%;outline:none;touch-action:none;cursor:grab";
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "Procedural landscape. Drag to look, W A S D to move.");
    container.appendChild(canvas);

    const baker = new TextureBaker(r);
    this.shared.uNoise.value = baker.noise();
    this.groundArrays = baker.ground();
    this.barkArrays = baker.bark();
    baker.dispose();

    this.atmosphere = new Atmosphere(this.shared);
    this.water = new Water(this.shared);
    this.post = new PostPipeline(r);
    this.terrain = new TerrainRenderer(this.shared, this.groundArrays);
    this.grass = new GrassRenderer(this.shared);
    this.impostors = new ImpostorBaker(r, this.shared);
    this.depth = { wood: createWoodDepthMaterial(this.shared), plant: createPlantDepthMaterial(this.shared) };
    this.scene.add(this.atmosphere.group, this.terrain.group, this.grass.group, this.poolGroup, this.water.mesh);
    this.controls = new CameraController(this.camera, canvas);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.applyLive();
    this.resize();
    this.frame = requestAnimationFrame(this.tick);
    void this.rebuild("terrain");
  }

  // -------------------------------------------------------------- public control

  /** Applies a new configuration and schedules the regeneration its scope demands. */
  setConfig(config: EngineConfig, scope: Scope) {
    this.config = cloneConfig(config);
    this.applyLive();
    if (scope !== "live") this.schedule(scope);
  }

  setBiome(id: BiomeId): EngineConfig {
    this.config = applyBiome(this.config, id);
    this.heightmap = undefined;
    this.cleared = false;
    this.applyLive();
    void this.rebuild("terrain");
    return cloneConfig(this.config);
  }

  /** Replaces the whole configuration (presets, reset, randomize) and rebuilds the world. */
  load(config: EngineConfig) {
    this.config = cloneConfig(config);
    this.heightmap = undefined;
    this.cleared = false;
    this.applyLive();
    void this.rebuild("terrain");
  }

  generateTerrain() {
    void this.rebuild("terrain");
  }

  generateVegetation() {
    this.cleared = false;
    void this.rebuild("distribution");
  }

  /** Grows new individuals of one species and replants them; every other species is untouched. */
  regenerateSpecies(id: string): EngineConfig {
    if (TREES[id]) {
      const current = this.config.trees.params[id] ?? {};
      this.config.trees.params[id] = { ...current, seed: ((current.seed ?? 0) + 1) % 100 };
    } else if (PLANTS[id]) {
      this.config.plants.speciesSeed[id] = (this.config.plants.speciesSeed[id] ?? 0) + 1;
    }
    this.cleared = false;
    void this.rebuild("distribution");
    return cloneConfig(this.config);
  }

  clearVegetation() {
    // Deliberately leaves `build` alone: a terrain rebuild in flight must still land.
    this.cleared = true;
    this.clearPools();
    this.distribution = null;
    this.grass.group.visible = false;
    if (this.terrainData) {
      const { nx, nz } = this.terrainData;
      this.terrain.setMask(new Uint8Array(nx * nz * 4), this.config, nx, nz);
    }
    this.shadowDirty = 2;
    this.events.onProgress?.("", 1);
  }

  /** Uses an external heightfield (metres) instead of the procedural landscape. */
  setHeightmap(source: HeightmapSource | undefined) {
    this.heightmap = source;
    void this.rebuild("terrain");
  }

  /** Samples any terrain mesh from above into a heightfield and plants on it. */
  setTerrainMesh(mesh: THREE.Mesh, resolution = 256) {
    mesh.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(mesh);
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const data = new Float32Array(resolution * resolution);
    const from = new THREE.Vector3();
    for (let j = 0; j < resolution; j++) {
      for (let i = 0; i < resolution; i++) {
        from.set(THREE.MathUtils.lerp(box.min.x, box.max.x, i / (resolution - 1)), box.max.y + 1, THREE.MathUtils.lerp(box.min.z, box.max.z, j / (resolution - 1)));
        ray.set(from, down);
        data[j * resolution + i] = ray.intersectObject(mesh, false)[0]?.point.y ?? box.min.y;
      }
    }
    this.config.terrain.width = Math.max(32, box.max.x - box.min.x);
    this.config.terrain.depth = Math.max(32, box.max.z - box.min.z);
    this.setHeightmap({ width: resolution, height: resolution, data });
  }

  setView(id: string, animate = true) {
    const view = VIEWPOINTS.find((v) => v.id === id);
    if (!view || !this.sampler) return;
    const [x, z] = this.clearSpot(view.eye[0], view.eye[1], view.eye[2]);
    this.controls.setView({ ...view, eye: [x, z, view.eye[2]] }, this.sampler, animate);
  }

  /** Nudges a preset camera out of any bush or trunk that this particular world grew there. */
  private clearSpot(x: number, z: number, eye: number): [number, number] {
    const near: [number, number, number][] = [];
    for (const { group } of this.pools) {
      if (group.kind === "vine") continue;
      const tree = group.kind === "tree" ? TREES[group.species] : null;
      const plant = tree ? undefined : [...this.plants].find(([k]) => k.startsWith(`${group.species}:${group.variant}:`))?.[1];
      const radius = tree ? (tree.shrub || tree.id === "sapling" ? tree.radius : tree.trunkRadius + 1.2) : (plant?.size.radius ?? 0);
      const height = tree ? tree.height : (plant?.size.height ?? 0);
      if (height < eye * 0.6) continue;
      const m = group.matrices;
      for (let i = 0; i < group.count; i++) {
        const px = m[i * 16 + 12];
        const pz = m[i * 16 + 14];
        if (Math.abs(px - x) < 12 && Math.abs(pz - z) < 12) near.push([px, pz, radius * Math.hypot(m[i * 16 + 4], m[i * 16 + 5], m[i * 16 + 6])]);
      }
    }
    for (let ring = 0; ring <= 12; ring++) {
      for (let k = 0; k < 8; k++) {
        const cx = x + Math.cos((k / 8) * 6.283) * ring * 0.6;
        const cz = z + Math.sin((k / 8) * 6.283) * ring * 0.6;
        if (near.every(([px, pz, r]) => Math.hypot(px - cx, pz - cz) > r + 0.5)) return [cx, cz];
      }
    }
    return [x, z];
  }

  aimZone(radius: number, strength: number): Zone | null {
    if (!this.sampler) return null;
    const p = this.controls.aim(this.sampler);
    return { x: Math.round(p.x * 10) / 10, z: Math.round(p.z * 10) / 10, radius, strength };
  }

  /** Exports the detailed mesh of one generated individual as binary glTF. */
  async exportSpecies(id: string): Promise<Blob> {
    const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
    const root = new THREE.Group();
    root.name = `NatureForge ${id}`;
    const plain = (g: THREE.BufferGeometry, color?: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
      const out = new THREE.BufferGeometry();
      out.setAttribute("position", g.getAttribute("position"));
      const n = g.getAttribute("normal");
      const normals = new Float32Array(n.count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < n.count; i++) {
        v.set(n.getX(i), n.getY(i), n.getZ(i)).normalize();
        v.toArray(normals, i * 3);
      }
      out.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
      out.setAttribute("uv", g.getAttribute("uv"));
      if (color) {
        const c = new Float32Array(n.count * 3);
        for (let i = 0; i < n.count; i++) {
          c[i * 3] = color.getX(i) ** 2;
          c[i * 3 + 1] = color.getY(i) ** 2;
          c[i * 3 + 2] = color.getZ(i) ** 2;
        }
        out.setAttribute("color", new THREE.BufferAttribute(c, 3));
      }
      out.setIndex(g.index);
      return out;
    };
    const tree = [...this.trees.values()].find((t) => t.variant.species === id);
    const plant = [...this.plants.entries()].find(([k]) => k.startsWith(`${id}:`))?.[1];
    if (tree) {
      const spec = TREES[id];
      const wood = new THREE.Mesh(plain(tree.geometries[0].wood), new THREE.MeshStandardMaterial({ color: new THREE.Color(...spec.barkColor), roughness: 0.95 }));
      wood.name = "wood";
      root.add(wood);
      const leaves = tree.geometries[0].leaves;
      if (leaves && spec.leaf) {
        const map = this.atlasImage(spec.leaf);
        const mesh = new THREE.Mesh(plain(leaves), new THREE.MeshStandardMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.75 }));
        mesh.name = "foliage";
        root.add(mesh);
      }
    } else if (plant) {
      const g = plant.geometries[0];
      const color = g.getAttribute("aColor");
      root.add(new THREE.Mesh(plain(g, color), new THREE.MeshStandardMaterial({ vertexColors: !!color, color: color ? 0xffffff : 0x8a857a, side: THREE.DoubleSide, roughness: 0.85 })));
    } else throw new Error(`${id} has not been generated in this scene.`);
    const result = await new GLTFExporter().parseAsync(root, { binary: true });
    return new Blob([result as ArrayBuffer], { type: "model/gltf-binary" });
  }

  screenshot(): Promise<Blob | null> {
    this.post.render(this.scene, this.camera, this.atmosphere.direction);
    return new Promise((resolve) => this.renderer.domElement.toBlob(resolve, "image/png"));
  }

  dispose() {
    this.running = false;
    this.build++;
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.workers.dispose();
    this.clearPools();
    for (const a of this.trees.values()) this.disposeTree(a);
    for (const p of this.plants.values()) p.geometries.forEach((g) => g.dispose());
    for (const a of this.atlases.values()) a.dispose();
    this.grass.dispose();
    this.terrain.dispose();
    this.water.dispose();
    this.atmosphere.dispose();
    this.post.dispose();
    for (const s of [this.groundArrays, this.barkArrays]) {
      s.albedo.dispose();
      s.detail.dispose();
    }
    this.shared.uNoise.value.dispose();
    this.quad.dispose();
    this.depth.wood.dispose();
    this.depth.plant.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  // -------------------------------------------------------------- configuration

  private applyLive() {
    const c = this.config;
    const u = this.shared;
    const biome = BIOMES[c.biome];
    const m = c.materials;
    u.uLook.value.set(m.season, m.saturation, m.colorVariation, m.translucency);
    u.uLook2.value.set(m.roughness, m.moss, c.grass.dryness, 0);
    u.uLeafTint.value.set(m.leafTint);
    u.uBarkTint.value.set(m.barkTint);
    u.uSoilTint.value.set(m.soilTint);
    u.uGrassTint.value.set(m.grassTint);
    for (const [id, t] of this.traits) t.value.w = TREES[id].hue + treeParamsFor(c, id).leafHue * 0.35;
    this.wind.configure(c);
    this.grass.configure(c, biome);
    this.atmosphere.configure(c, this.terrainData?.minHeight ?? 0);
    this.atmosphere.configureShadows(c.lighting.shadowQuality, c.performance.shadowDistance);
    this.post.configure(c);
    // Distant forest on the horizon takes the mean canopy colour of the biome.
    const forest = new THREE.Color(0, 0, 0);
    let total = 0;
    for (const [id, w] of biome.trees) {
      const leaf = TREES[id].leaf;
      if (!leaf) continue;
      const l = LEAVES[leaf];
      const turning = l.evergreen ? 0 : THREE.MathUtils.smoothstep(m.season, 0.55, 0.78);
      forest.r += (l.summer[0] + (l.autumn[0] - l.summer[0]) * turning) * w;
      forest.g += (l.summer[1] + (l.autumn[1] - l.summer[1]) * turning) * w;
      forest.b += (l.summer[2] + (l.autumn[2] - l.summer[2]) * turning) * w;
      total += w;
    }
    forest.multiplyScalar(0.62 / Math.max(0.01, total)).multiply(u.uLeafTint.value);
    this.terrain.configure(biome, forest);
    if (!c.performance.adaptive) this.adaptive = 1;
    this.resize();
    this.cullDirty = true;
    this.shadowDirty = 2;
  }

  /** Coalesces bursts of slider input into one rebuild of the widest requested scope. */
  private schedule(scope: Scope) {
    const rank: Record<Scope, number> = { live: 0, plants: 1, distribution: 1, trees: 2, terrain: 3 };
    if (!this.pendingScope || rank[scope] > rank[this.pendingScope]) this.pendingScope = scope;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      const next = this.pendingScope;
      this.pendingScope = null;
      if (next) void this.rebuild(next);
    }, 220);
  }

  private resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const ratio = Math.min(window.devicePixelRatio || 1, 2) * this.config.performance.pixelRatio * this.adaptive;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.post.setSize(w * ratio, h * ratio);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.cullDirty = true;
  }

  // ----------------------------------------------------------------- generation

  private async rebuild(scope: Scope) {
    // A newer request supersedes this one, so pending terrain work is remembered until it lands.
    if (scope === "terrain") this.terrainDirty = true;
    const token = ++this.build;
    const stale = () => token !== this.build || !this.running;
    const config = cloneConfig(this.config);
    try {
      if (this.terrainDirty || !this.terrainData) {
        this.progress(config.terrain.erosion > 0 ? "Eroding the landscape" : "Shaping the landscape", 0.04);
        const data = await this.workers.run({ type: "terrain", config, source: this.heightmap });
        if (stale()) return;
        this.terrainDirty = false;
        this.terrainData = data;
        this.terrain.setTerrain(data, config);
        this.sampler = new TerrainSampler(data);
        this.water.setLevel(data.waterLevel, data.width, data.depth, config.terrain.water > 0);
        this.atmosphere.configure(config, data.minHeight);
        if (this.first) {
          this.first = false;
          this.controls.setView(VIEWPOINTS[0], this.sampler, false);
        }
      }
      if (!this.cleared) {
        this.progress("Reading soil, slope and shade", 0.16);
        const result = await this.workers.run({ type: "distribute", config, terrain: this.terrainData! });
        if (stale()) return;
        await this.grow(result, config, stale);
        if (stale()) return;
        if (!this.settled) {
          this.settled = true;
          this.setView(VIEWPOINTS[0].id, false);
        }
      }
      // Clear may have been pressed while the terrain or layout was still being computed.
      if (this.cleared) this.clearVegetation();
      this.progress("", 1);
      this.events.onReady?.();
    } catch (error) {
      if (!stale()) this.events.onError?.(error instanceof Error ? error.message.split("\n")[0] : String(error));
      console.error(error);
    }
  }

  private progress(label: string, value: number) {
    this.events.onProgress?.(label, value);
  }

  private async grow(result: Distribution, config: EngineConfig, stale: () => boolean) {
    // Resolve which meshes this layout needs and reuse everything already grown.
    const treeJobs = new Map<string, InstanceGroup>();
    const plantJobs = new Map<string, InstanceGroup>();
    for (const g of result.groups) {
      const key = this.assetKey(g, config);
      if (g.kind === "plant") plantJobs.set(key, g);
      else treeJobs.set(key, g);
    }
    const missing = [
      ...[...treeJobs].filter(([k]) => !this.trees.has(k)).map(([key, g]) => ({ key, g, tree: true })),
      ...[...plantJobs].filter(([k]) => !this.plants.has(k)).map(([key, g]) => ({ key, g, tree: false })),
    ];
    let done = 0;
    await Promise.all(
      missing.map(async ({ key, g, tree }) => {
        if (tree) {
          const variant = await this.workers.run({ type: "tree", species: g.species, variant: g.variant, seed: config.seed, params: treeParamsFor(config, g.species) });
          if (stale()) return;
          await nextFrame();
          if (stale()) return;
          this.trees.set(key, this.createTree(key, variant));
        } else {
          const variant = await this.workers.run({ type: "plant", species: g.species, variant: g.variant, seed: config.seed + (config.plants.speciesSeed[g.species] ?? 0) * 977 });
          if (stale()) return;
          const geometries = variant.lods.map(toGeometry) as [THREE.BufferGeometry, THREE.BufferGeometry];
          geometries[0].computeBoundingBox();
          const box = geometries[0].boundingBox!;
          const size = { radius: Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z), height: box.max.y };
          this.plants.set(key, { key, geometries, size });
        }
        done++;
        const name = tree ? TREES[g.species].name : PLANTS[g.species].name;
        this.progress(`Growing ${name.toLowerCase()}`, 0.24 + 0.74 * (done / missing.length));
      }),
    );
    if (stale() || this.cleared) return;

    this.clearPools();
    this.distribution = result;
    const { nx, nz } = this.terrainData!;
    this.terrain.setMask(result.mask, config, nx, nz);
    this.grass.group.visible = true;
    for (const g of result.groups) {
      const pool = this.createPool(g, this.assetKey(g, config));
      this.pools.push(pool);
      this.poolGroup.add(pool.object);
    }
    for (const [k, a] of this.trees) {
      if (!treeJobs.has(k)) {
        this.disposeTree(a);
        this.trees.delete(k);
      }
    }
    for (const [k, a] of this.plants) {
      if (!plantJobs.has(k)) {
        a.geometries.forEach((g) => g.dispose());
        this.plants.delete(k);
      }
    }
    // Leaf atlases are large; keep only those the current forest still samples.
    const used = new Set([...this.trees.values()].map((a) => TREES[a.variant.species].leaf ?? "beech"));
    for (const [id, atlas] of this.atlases) {
      if (used.has(id)) continue;
      atlas.dispose();
      this.atlases.delete(id);
    }
    this.cullDirty = true;
    this.shadowDirty = 2;
  }

  private assetKey(g: InstanceGroup, config: EngineConfig): string {
    if (g.kind === "plant") return `${g.species}:${g.variant}:${config.seed}:${config.plants.speciesSeed[g.species] ?? 0}`;
    const { leafHue: _h, sizeVariation: _s, ...shape } = treeParamsFor(config, g.species);
    // Bark moss is baked into the asset, so biomes with different moss must not share it.
    return `${g.species}:${g.variant}:${config.seed}:${BIOMES[config.biome].ground.moss}:${JSON.stringify(shape)}`;
  }

  private atlas(id: string): LeafAtlas {
    let a = this.atlases.get(id);
    if (!a) this.atlases.set(id, (a = bakeLeafAtlas(this.renderer, LEAVES[id], 384)));
    return a;
  }

  private createTree(key: string, variant: TreeVariant): TreeAsset {
    const spec = TREES[variant.species];
    const biome = BIOMES[this.config.biome];
    const bark = barkUniforms(spec, this.barkArrays, biome.ground.moss * (spec.bark === 2 ? 0.35 : 1));
    const leafType = LEAVES[spec.leaf ?? "beech"];
    let traits = this.traits.get(spec.id);
    if (!traits) {
      traits = { value: new THREE.Vector4(leafType.evergreen ? 1 : 0, leafType.gloss, leafType.translucency, spec.hue + treeParamsFor(this.config, spec.id).leafHue * 0.35) };
      this.traits.set(spec.id, traits);
    }
    const leaf = leafUniforms(leafType, this.atlas(leafType.id), traits);
    const geometries = variant.lods.map((l) => ({ wood: toGeometry(l.wood), leaves: l.leaves ? toGeometry(l.leaves) : null }));
    const small = spec.shrub || spec.id === "sapling";
    const impostor = this.impostors.bake(geometries[0].wood, geometries[0].leaves, bark, spec.leaf ? leaf : null, variant, small ? 96 : 256);
    return { key, variant, geometries, vine: variant.vine ? toGeometry(variant.vine) : null, impostor, bark, leaf };
  }

  private createPool(g: InstanceGroup, key: string): InstancePool {
    const s = this.shared;
    let scale = 1;
    for (let i = 0; i < g.count; i++) scale = Math.max(scale, Math.hypot(g.matrices[i * 16 + 4], g.matrices[i * 16 + 5], g.matrices[i * 16 + 6]));

    if (g.kind === "plant") {
      const spec = PLANTS[g.species];
      const asset = this.plants.get(key)!;
      const material = (fade: { value: THREE.Vector4 }): THREE.Material => {
        if (spec.material === "rock") return createRockMaterial(s, this.groundArrays, this.terrain.look.uRock, this.terrain.rockMoss, fade);
        if (spec.material === "bark") return createBarkMaterial(s, barkUniforms({ bark: g.species === "log" ? 4 : 0, barkColor: [0.19, 0.155, 0.12] }, this.barkArrays, BIOMES[this.config.biome].ground.moss * 1.5), fade);
        return createPlantMaterial(s, fade, { gloss: spec.category === "fern" ? 0.35 : 0.24, translucency: spec.category === "debris" ? 0.15 : 0.9 });
      };
      const levels: PoolLevel[] = [0, 1].map((i) => {
        const fade = makeFade();
        const far = i ? spec.far : spec.near;
        return { parts: [{ geometry: asset.geometries[i], material: material(fade) }], near: 0, far, band: i ? far * 0.3 : Math.min(4, far * 0.3), scale: i ? "render" : "lod", fade, order: 2 + i * 0.2 } satisfies PoolLevel;
      });
      const depth = spec.material === "plant" ? this.depth.plant : this.depth.wood;
      const shadow: PoolShadow | null = spec.shadow ? { parts: [{ geometry: asset.geometries[1], material: depth }], range: Math.min(spec.far, 55) } : null;
      return new InstancePool(g, levels, shadow, { radius: asset.size.radius * scale, height: asset.size.height * scale });
    }

    const asset = this.trees.get(key)!;
    const spec = TREES[g.species];
    const size = { radius: asset.variant.radius * scale, height: asset.variant.height * scale };
    if (g.kind === "vine") {
      const fade = makeFade();
      const material = createPlantMaterial(s, fade, { gloss: 0.45, translucency: 0.5 }, true);
      return new InstancePool(g, [{ parts: asset.vine ? [{ geometry: asset.vine, material }] : [], near: 0, far: 34, band: 9, scale: "lod", fade, order: 1.5 }], null, size);
    }

    const small = spec.shrub || spec.id === "sapling";
    const distances = small ? [15, 42, 170] : spec.habit === "palm" ? [34, 80, 3000] : [27, 74, 3000];
    const parts = (i: number, fade: { value: THREE.Vector4 }): PoolPart[] => {
      const { wood, leaves } = asset.geometries[i];
      const out: PoolPart[] = [{ geometry: wood, material: createBarkMaterial(s, asset.bark, fade) }];
      if (leaves) out.push({ geometry: leaves, material: createFoliageMaterial(s, asset.leaf, fade) });
      return out;
    };
    const f0 = makeFade();
    const f1 = makeFade();
    const f2 = makeFade();
    const levels: PoolLevel[] = [
      { parts: parts(0, f0), near: 0, far: distances[0], band: distances[0] * 0.14, scale: "lod", fade: f0, order: 0 },
      { parts: parts(1, f1), near: 0, far: distances[1], band: distances[1] * 0.11, scale: "lod", fade: f1, order: 1 },
      { parts: [{ geometry: this.quad, material: createImpostorMaterial(s, asset.impostor, asset.leaf, f2) }], near: 0, far: distances[2], band: small ? 40 : 200, scale: "render", fade: f2, order: 6 },
    ];
    const proxy: PoolPart[] = [{ geometry: asset.geometries[1].wood, material: this.depth.wood }];
    if (asset.geometries[1].leaves) proxy.push({ geometry: asset.geometries[1].leaves, material: createFoliageDepthMaterial(s, asset.leaf) });
    return new InstancePool(g, levels, { parts: proxy, range: small ? 50 : 400 }, size);
  }

  private clearPools() {
    for (const p of this.pools) {
      p.object.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m && m !== this.depth.wood && m !== this.depth.plant) m.dispose();
      });
      p.dispose();
    }
    this.pools = [];
    this.poolGroup.clear();
  }

  private disposeTree(a: TreeAsset) {
    for (const g of a.geometries) {
      g.wood.dispose();
      g.leaves?.dispose();
    }
    a.vine?.dispose();
    a.impostor.target.dispose();
  }

  private atlasImage(id: string): THREE.CanvasTexture {
    const texture = this.atlas(id).color;
    const { width, height } = texture.image as { width: number; height: number };
    const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
    const material = new THREE.ShaderMaterial({
      uniforms: { t: { value: texture }, s: { value: new THREE.Vector3(...LEAVES[id].summer) } },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
      fragmentShader: "varying vec2 vUv; uniform sampler2D t; uniform vec3 s; void main() { vec4 c = texture2D( t, vUv ); gl_FragColor = vec4( pow( c.rgb * c.rgb * 2.0 * s, vec3( 1.0 / 2.2 ) ), c.a ); }",
      blending: THREE.NoBlending,
      depthTest: false,
    });
    const mesh = new THREE.Mesh(this.quad, material);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    this.renderer.setRenderTarget(target);
    this.renderer.render(scene, new THREE.Camera());
    const pixels = new Uint8Array(width * height * 4);
    this.renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    this.renderer.setRenderTarget(null);
    target.dispose();
    material.dispose();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
    const out = new THREE.CanvasTexture(canvas);
    out.flipY = false;
    out.colorSpace = THREE.SRGBColorSpace;
    return out;
  }

  // ---------------------------------------------------------------- frame loop

  private tick = (now: number) => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.tick);
    const raw = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    this.step(Math.min(0.1, raw));
    this.measure(raw);
  };

  /** Advances the simulation by dt seconds and renders one frame. */
  step(dt: number) {
    this.elapsed += dt;
    this.renderer.info.reset();
    this.wind.update(dt);
    this.controls.update(dt, this.sampler, this.elapsed);
    if (this.sampler) {
      const p = this.config.performance;
      this.cull();
      this.grass.update(this.camera, this.sampler, this.post.pixelHeight, p.culling);
      this.terrain.update(this.camera, p.lodDistance);
      const interval = Math.max(1, Math.round(p.shadowInterval));
      const due = Math.round(this.elapsed * 60) % interval === 0;
      this.renderer.shadowMap.needsUpdate = this.shadowDirty > 0 || due;
      if (this.shadowDirty > 0) this.shadowDirty--;
    }
    this.adapt(dt);
    this.post.render(this.scene, this.camera, this.atmosphere.direction);
  }

  private light = -1;

  /** Eye adaptation: exposure opens up beneath a closed canopy and settles again in the open. */
  private adapt(dt: number) {
    const s = this.sampler;
    if (!s) return;
    const { nx, nz, width, depth } = s.data;
    let shade = 0;
    const mask = this.distribution?.mask;
    if (mask) {
      const heading = this.camera.getWorldDirection(new THREE.Vector3());
      for (const reach of [0, 7, 15]) {
        const x = this.camera.position.x + heading.x * reach;
        const z = this.camera.position.z + heading.z * reach;
        const i = THREE.MathUtils.clamp(Math.round((x / width + 0.5) * (nx - 1)), 0, nx - 1);
        const j = THREE.MathUtils.clamp(Math.round((z / depth + 0.5) * (nz - 1)), 0, nz - 1);
        shade += mask[(j * nx + i) * 4 + 1] / 255 / 3;
      }
      const above = this.camera.position.y - s.height(this.camera.position.x, this.camera.position.z);
      shade *= 1 - THREE.MathUtils.smoothstep(above, 7, 18);
    }
    const target = 1 + shade * 1.15;
    this.light = this.light < 0 || dt === 0 ? target : this.light + (target - this.light) * (1 - Math.exp(-dt * 1.4));
    this.post.adaptation = this.light;
  }

  private planes = new Float32Array(24);
  private frustum = new THREE.Frustum();
  private viewProjection = new THREE.Matrix4();

  private cull() {
    const cam = this.camera;
    const moved = cam.position.distanceToSquared(this.cullPosition) > 0.04 || Math.abs(cam.quaternion.dot(this.cullRotation)) < 0.99998;
    if (!moved && !this.cullDirty) return;
    this.cullDirty = false;
    this.shadowDirty = Math.max(1, this.shadowDirty);
    this.cullPosition.copy(cam.position);
    this.cullRotation.copy(cam.quaternion);
    this.frustum.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    this.frustum.planes.forEach((p, i) => this.planes.set([p.normal.x, p.normal.y, p.normal.z, p.constant], i * 4));
    const p = this.config.performance;
    const d = this.atmosphere.direction;
    const slope = 1 / Math.max(0.18, d.y);
    const state: CullState = {
      x: cam.position.x,
      y: cam.position.y,
      z: cam.position.z,
      planes: this.planes,
      culling: p.culling,
      lod: p.lodDistance,
      render: p.renderDistance,
      shadowDistance: this.config.lighting.shadowQuality > 0 ? p.shadowDistance : 0,
      shadowNear: p.shadowDistance * 0.36 + 6,
      shadowX: -d.x * slope,
      shadowZ: -d.z * slope,
    };
    for (const pool of this.pools) pool.update(state);
  }

  private measure(raw: number) {
    this.frameTimes.push(raw);
    this.statsClock += raw;
    if (this.statsClock < 0.5) return;
    this.statsClock = 0;
    const sorted = this.frameTimes.slice().sort((a, b) => a - b);
    this.frameTimes = [];
    const median = sorted[Math.floor(sorted.length / 2)];
    if (this.config.performance.adaptive && document.visibilityState === "visible" && this.distribution) {
      // Render scale drifts toward a stable frame time instead of dropping frames.
      const target = 1 / 50;
      const next = median > target * 1.12 ? this.adaptive * 0.93 : median < target * 0.88 ? this.adaptive * 1.03 : this.adaptive;
      const bounded = Math.max(0.5, Math.min(1, next));
      if (Math.abs(bounded - this.adaptive) > 0.01) {
        this.adaptive = bounded;
        this.resize();
      }
    }
    this.events.onStats?.({
      fps: Math.round(1 / Math.max(1e-3, median)),
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      instances: this.pools.reduce((a, p) => a + p.visible, 0),
      blades: this.grass.group.visible ? this.grass.bladesDrawn : 0,
      virtualBlades: this.grass.virtualBlades,
      trees: this.distribution?.trees ?? 0,
      plants: this.distribution?.plants ?? 0,
      scale: this.adaptive * this.config.performance.pixelRatio,
      counts: this.distribution?.counts ?? {},
    });
  }
}
