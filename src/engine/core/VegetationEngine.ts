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
  type FadeUniform,
  makeFade,
} from "../materials/VegetationMaterials";
import { BakeStage } from "../rendering/BakeStage";
import { type CardKind, CardPool } from "../rendering/CardPool";
import { type MeshBounds, boundsOf, toGeometry } from "../rendering/gpu";
import { ELEVATIONS, type Impostor, ImpostorBaker, VIEWS, createImpostorMaterial } from "../rendering/ImpostorBaker";
import { type CullState, FLOOR_REACH, InstancePool, type PoolLevel, type PoolPart, type PoolShadow, type Reach } from "../rendering/InstancePool";
import { PostPipeline } from "../rendering/PostPipeline";
import { SheetArray } from "../rendering/SheetArray";
import type { HeightmapSource, TerrainData } from "../terrain/TerrainGenerator";
import { TerrainRenderer } from "../terrain/TerrainRenderer";
import { TerrainSampler } from "../terrain/TerrainSampler";
import { GrassRenderer } from "../vegetation/grass/GrassRenderer";
import { type LeafAtlas, LeafAtlasBaker } from "../vegetation/leaves/LeafAtlas";
import { LEAVES } from "../vegetation/leaves/LeafLibrary";
import { PLANTS } from "../vegetation/plants/PlantSpecies";
import type { TreeVariant } from "../vegetation/trees/TreeGenerator";
import { TREES } from "../vegetation/trees/TreeSpecies";
import { type BiomeId, type EngineConfig, type Scope, type Zone, cloneConfig, treeParamsFor } from "./Config";
import type { Task } from "./ProceduralGenerator";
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
  variant: Pick<TreeVariant, "species" | "variant" | "height" | "radius" | "trunkRadius">;
  /** Regenerates the vertex data, which lives only on the GPU after upload. */
  recipe: Task & { type: "tree" };
  bounds: MeshBounds;
  vineBounds: MeshBounds;
  geometries: { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry | null }[];
  vine: THREE.BufferGeometry | null;
  impostor: Impostor;
  bark: Uniforms;
  leaf: Uniforms;
}

interface PlantAsset {
  key: string;
  geometries: [THREE.BufferGeometry, THREE.BufferGeometry];
  recipe: Task & { type: "plant" };
  bounds: MeshBounds;
  size: { radius: number; height: number };
}

type SheetSize = "tall" | "low";
/** Pixels per impostor view. Shrubs and saplings turn into cards far closer and need fewer. */
const CARD_CELL: Record<SheetSize, number> = { tall: 256, low: 96 };
const isLow = (id: string) => !!TREES[id].shrub || id === "sapling";
const sheetSize = (id: string): SheetSize => (isLow(id) ? "low" : "tall");

/** Mesh, simplified mesh and card distances of a tree. */
function treeReach(id: string): Reach[] {
  const low = isLow(id);
  const [a, b, c] = low ? [15, 42, 170] : TREES[id].habit === "palm" ? [34, 80, 3000] : [27, 74, 3000];
  return [
    { far: a, band: a * 0.14, scale: "lod" },
    { far: b, band: b * 0.11, scale: "lod" },
    { far: c, band: low ? 40 : 200, scale: "render" },
  ];
}

export const VIEWPOINTS: Viewpoint[] = [
  { id: "glade", name: "Glade", eye: [-9, 31, 1.75], look: [7, -20, 2.9], fov: 44 },
  { id: "edge", name: "Forest edge", eye: [24, 8, 1.6], look: [52, -10, 3.4], fov: 46 },
  { id: "meadow", name: "In the grass", eye: [2, 14, 0.62], look: [-10, -16, 1.5], fov: 40 },
  { id: "interior", name: "Under the canopy", eye: [58, -34, 1.7], look: [84, -56, 4.5], fov: 50 },
  { id: "overlook", name: "Overlook", eye: [-30, 74, 26], look: [14, -40, 0], fov: 46 },
];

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
  private stage: BakeStage;
  private impostors: ImpostorBaker;
  private leafBaker: LeafAtlasBaker;
  private atlases = new Map<string, LeafAtlas>();
  private traits = new Map<string, { value: THREE.Vector4 }>();
  private trees = new Map<string, TreeAsset>();
  private plants = new Map<string, PlantAsset>();
  private pools: InstancePool[] = [];
  private cards: CardPool[] = [];
  /** Impostor sheets on screen, and those a rebuild in progress is filling. */
  private sheets: Record<SheetSize, SheetArray | null> = { tall: null, low: null };
  private nextSheets: Record<SheetSize, SheetArray | null> = { tall: null, low: null };
  /** Every variant of a species shares its materials; only meshes and impostor sheets differ. */
  private materials = new Map<string, { material: THREE.Material; fade: FadeUniform }>();
  /** Trees being grown ahead of the layout that will ask for them. */
  private ahead = new Map<string, Promise<TreeVariant>>();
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
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false, depth: false });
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
    this.grass = new GrassRenderer(this.shared, r);
    this.stage = new BakeStage(r);
    this.impostors = new ImpostorBaker(r, this.shared, this.stage);
    this.leafBaker = new LeafAtlasBaker(r, this.stage);
    this.atmosphere.attach(r);
    this.depth = { wood: createWoodDepthMaterial(this.shared), plant: createPlantDepthMaterial(this.shared) };
    this.scene.add(this.atmosphere.group, this.terrain.group, this.grass.group, this.poolGroup, this.water.mesh);
    this.controls = new CameraController(this.camera, canvas);
    canvas.addEventListener("webglcontextlost", this.lost);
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

  private lost = () => {
    if (this.running) this.events.onError?.("The graphics driver was reset. Reload the page to continue.");
  };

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
    const treeAsset = [...this.trees.values()].find((t) => t.variant.species === id);
    const plantAsset = [...this.plants.entries()].find(([k]) => k.startsWith(`${id}:`))?.[1];
    const tree = treeAsset ? (await this.workers.run(treeAsset.recipe)).lods[0] : null;
    const plant = plantAsset ? (await this.workers.run(plantAsset.recipe)).lods[0] : null;
    if (tree) {
      const spec = TREES[id];
      const wood = new THREE.Mesh(plain(toGeometry(tree.wood, true)), new THREE.MeshStandardMaterial({ color: new THREE.Color(...spec.barkColor), roughness: 0.95 }));
      wood.name = "wood";
      root.add(wood);
      const leaves = tree.leaves ? toGeometry(tree.leaves, true) : null;
      if (leaves && spec.leaf) {
        const map = this.atlasImage(spec.leaf);
        const mesh = new THREE.Mesh(plain(leaves), new THREE.MeshStandardMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.75 }));
        mesh.name = "foliage";
        root.add(mesh);
      }
    } else if (plant) {
      const g = toGeometry(plant, true);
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
    this.renderer.domElement.removeEventListener("webglcontextlost", this.lost);
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.workers.dispose();
    this.clearPools();
    for (const a of this.trees.values()) this.disposeTree(a);
    for (const s of new Set([...Object.values(this.sheets), ...Object.values(this.nextSheets)])) s?.dispose();
    for (const p of this.plants.values()) p.geometries.forEach((g) => g.dispose());
    for (const a of this.atlases.values()) a.dispose();
    this.impostors.dispose();
    this.leafBaker.dispose();
    this.stage.dispose();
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
    for (const pool of this.cards) pool.refresh();
    this.wind.configure(c);
    this.grass.thrifty = c.performance.profile === "performance";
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
        const terrain = this.workers.run({ type: "terrain", config, source: this.heightmap }, true);
        if (!this.cleared) this.growAhead(config);
        const data = await terrain;
        if (stale()) return;
        this.terrainDirty = false;
        this.terrainData = data;
        this.terrain.setTerrain(data, config);
        // Only the renderer needed the horizon ring; it would otherwise be cloned to a worker with every layout.
        data.backdrop = { positions: new Float32Array(0), forest: new Float32Array(0), index: new Uint32Array(0) };
        this.sampler = new TerrainSampler(data);
        this.grass.setGround(this.sampler, new Uint8Array(data.nx * data.nz * 4));
        this.water.setLevel(data.waterLevel, data.width, data.depth, config.terrain.water > 0);
        this.atmosphere.configure(config, data.minHeight);
        if (this.first) {
          this.first = false;
          this.controls.setView(VIEWPOINTS[0], this.sampler, false);
        }
      }
      if (!this.cleared) {
        this.progress("Reading soil, slope and shade", 0.16);
        const result = await this.workers.run({ type: "distribute", config, terrain: this.terrainData! }, true);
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

  /**
   * Starts growing the biome's trees while the terrain erodes. Which individuals a layout will use is
   * known in advance; a wrong guess costs only idle worker time.
   */
  private growAhead(config: EngineConfig) {
    if (!this.workers.parallel || config.trees.density <= 0) return;
    const chosen = config.trees.species;
    const species = chosen === "all" ? BIOMES[config.biome].trees.map(([id]) => id) : [chosen];
    for (const id of species) {
      if (!TREES[id]) continue;
      for (let variant = 0; variant < config.trees.variants; variant++) {
        const key = this.treeKey(id, variant, config);
        if (this.trees.has(key) || this.ahead.has(key)) continue;
        const job = this.workers.run(this.treeTask(id, variant, config));
        job.catch(() => this.ahead.delete(key));
        this.ahead.set(key, job);
      }
    }
  }

  private treeTask(species: string, variant: number, config: EngineConfig): Task & { type: "tree" } {
    return { type: "tree", species, variant, seed: config.seed, params: treeParamsFor(config, species) };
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
    this.prepareSheets([...treeJobs.keys()], treeJobs);
    const missing = [
      ...[...treeJobs].filter(([k]) => !this.trees.has(k)).map(([key, g]) => ({ key, g, tree: true })),
      ...[...plantJobs].filter(([k]) => !this.plants.has(k)).map(([key, g]) => ({ key, g, tree: false })),
    ];
    let done = 0;
    await Promise.all(
      missing.map(async ({ key, g, tree }) => {
        if (tree) {
          const task = this.treeTask(g.species, g.variant, config);
          const variant = await (this.ahead.get(key) ?? this.workers.run(task));
          if (stale()) return;
          await nextFrame();
          if (stale()) return;
          this.trees.set(key, this.createTree(key, variant, task));
        } else {
          const task = { type: "plant" as const, species: g.species, variant: g.variant, seed: config.seed + (config.plants.speciesSeed[g.species] ?? 0) * 977 };
          const variant = await this.workers.run(task);
          if (stale()) return;
          const p = variant.lods[0].position;
          const size = { radius: 0, height: -Infinity };
          for (let i = 0; i < p.length; i += 3) {
            size.radius = Math.max(size.radius, Math.abs(p[i]), Math.abs(p[i + 2]));
            size.height = Math.max(size.height, p[i + 1]);
          }
          const bounds = boundsOf(...variant.lods);
          const geometries = variant.lods.map((l) => toGeometry(l)) as [THREE.BufferGeometry, THREE.BufferGeometry];
          this.plants.set(key, { key, geometries, recipe: task, bounds, size });
        }
        done++;
        const name = tree ? TREES[g.species].name : PLANTS[g.species].name;
        this.progress(`Growing ${name.toLowerCase()}`, 0.24 + 0.74 * (done / missing.length));
      }),
    );
    this.stage.release();
    this.ahead.clear();
    if (stale() || this.cleared) return;

    this.clearPools();
    this.adoptSheets([...treeJobs.keys()]);
    this.distribution = result;
    const { nx, nz } = this.terrainData!;
    this.terrain.setMask(result.mask, config, nx, nz);
    this.grass.setGround(this.sampler!, result.mask);
    this.grass.group.visible = true;
    for (const g of result.groups) {
      const pool = this.createPool(g, this.assetKey(g, config));
      this.pools.push(pool);
      this.poolGroup.add(pool.object);
      pool.casters.forEach((c, i) => c.children.length && this.atmosphere.cascades[i].add(c));
    }
    this.createCards(result, config);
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
    this.warmup = 3;
  }

  /** Decides which texture array this layout's impostors will live in and makes room there. */
  private prepareSheets(keys: string[], jobs: Map<string, InstanceGroup>) {
    for (const size of ["tall", "low"] as const) {
      const need = keys.filter((k) => sheetSize(jobs.get(k)!.species) === size);
      const shown = this.sheets[size];
      if (!need.length || (shown && shown.capacity <= need.length * 2 && need.every((k) => this.trees.get(k)?.impostor.sheet === shown))) {
        this.dropSheets(size);
        this.nextSheets[size] = need.length ? shown : null;
        continue;
      }
      // A superseded rebuild may have left a partly filled array. Keep what this layout can use of it.
      const wanted = new Set(need);
      let next = this.nextSheets[size];
      if (next === shown) next = null;
      if (next && next.capacity < need.length) {
        this.dropSheets(size);
        next = null;
      }
      if (next) for (const [k, a] of [...this.trees]) if (a.impostor.sheet === next && !wanted.has(k)) this.forget(k, a);
      const cell = CARD_CELL[size];
      this.nextSheets[size] = next ?? new SheetArray(this.stage, cell * VIEWS, cell * ELEVATIONS.length, need.length);
    }
  }

  /** Discards the pending array of a superseded rebuild together with the trees that only live there. */
  private dropSheets(size: SheetSize) {
    const next = this.nextSheets[size];
    this.nextSheets[size] = null;
    if (!next || next === this.sheets[size]) return;
    for (const [k, a] of [...this.trees]) if (a.impostor.sheet === next) this.forget(k, a);
    next.dispose();
  }

  private forget(key: string, asset: TreeAsset) {
    this.disposeTree(asset);
    this.trees.delete(key);
  }

  /** Moves reused impostors into the new array, finishes its mip chain and retires the old one. */
  private adoptSheets(keys: string[]) {
    for (const size of ["tall", "low"] as const) {
      const next = this.nextSheets[size];
      const old = this.sheets[size];
      if (next && next !== old) {
        for (const k of keys) {
          const a = this.trees.get(k)!;
          if (sheetSize(a.variant.species) !== size || a.impostor.sheet === next) continue;
          const slot = next.take();
          next.adopt(a.impostor.sheet, a.impostor.slot, slot);
          a.impostor = { ...a.impostor, sheet: next, slot };
        }
        next.seal();
      }
      if (old && old !== next) old.dispose();
      this.sheets[size] = next;
      this.nextSheets[size] = null;
    }
    this.renderer.setRenderTarget(null);
  }

  private createCards(result: Distribution, config: EngineConfig) {
    for (const size of ["tall", "low"] as const) {
      const sheet = this.sheets[size];
      if (!sheet) continue;
      const kinds = result.groups
        .filter((g) => g.kind === "tree" && sheetSize(g.species) === size)
        .map((group): CardKind => {
          const { impostor, leaf } = this.trees.get(this.assetKey(group, config))!;
          const { slot, halfWidth, halfHeight, center } = impostor;
          return { group, slot, halfWidth, halfHeight, center, leaf, levels: treeReach(group.species) };
        });
      if (!kinds.length) continue;
      const pool = new CardPool(kinds, sheet.capacity, this.quad, (traits) => createImpostorMaterial(this.shared, sheet.texture, traits), size === "tall" ? 6 : 1.1);
      this.cards.push(pool);
      this.poolGroup.add(pool.object);
    }
  }

  private assetKey(g: InstanceGroup, config: EngineConfig): string {
    if (g.kind === "plant") return `${g.species}:${g.variant}:${config.seed}:${config.plants.speciesSeed[g.species] ?? 0}`;
    return this.treeKey(g.species, g.variant, config);
  }

  private treeKey(species: string, variant: number, config: EngineConfig): string {
    const { leafHue: _h, sizeVariation: _s, ...shape } = treeParamsFor(config, species);
    // Bark moss is baked into the asset, so biomes with different moss must not share it.
    return `${species}:${variant}:${config.seed}:${BIOMES[config.biome].ground.moss}:${JSON.stringify(shape)}`;
  }

  private atlas(id: string): LeafAtlas {
    let a = this.atlases.get(id);
    if (!a) this.atlases.set(id, (a = this.leafBaker.bake(LEAVES[id], 384)));
    return a;
  }

  private createTree(key: string, variant: TreeVariant, recipe: TreeAsset["recipe"]): TreeAsset {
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
    const [full, simple] = variant.lods;
    const bounds = boundsOf(full.wood, full.leaves, simple.wood, simple.leaves);
    const vineBounds = boundsOf(variant.vine);
    const geometries = variant.lods.map((l) => ({ wood: toGeometry(l.wood), leaves: l.leaves ? toGeometry(l.leaves) : null }));
    const size = sheetSize(spec.id);
    const impostor = this.impostors.bake(geometries[0].wood, geometries[0].leaves, bark, spec.leaf ? leaf : null, variant, CARD_CELL[size], this.nextSheets[size]!);
    const { species, variant: index, height, radius, trunkRadius } = variant;
    return { key, variant: { species, variant: index, height, radius, trunkRadius }, recipe, bounds, vineBounds, geometries, vine: variant.vine ? toGeometry(variant.vine) : null, impostor, bark, leaf };
  }

  /** One material and cross-fade per species and detail level, created on first use. */
  private shareMaterial(key: string, create: (fade: FadeUniform) => THREE.Material) {
    let entry = this.materials.get(key);
    if (!entry) {
      const fade = makeFade();
      this.materials.set(key, (entry = { material: create(fade), fade }));
    }
    return entry;
  }

  private createPool(g: InstanceGroup, key: string): InstancePool {
    const s = this.shared;
    const ground = (x: number, z: number) => this.sampler!.lowestNear(x, z, FLOOR_REACH);

    if (g.kind === "plant") {
      const spec = PLANTS[g.species];
      const asset = this.plants.get(key)!;
      const create = (fade: FadeUniform): THREE.Material => {
        if (spec.material === "rock") return createRockMaterial(s, this.groundArrays, this.terrain.look.uRock, this.terrain.rockMoss, fade);
        if (spec.material === "bark") return createBarkMaterial(s, barkUniforms({ bark: g.species === "log" ? 4 : 0, barkColor: [0.19, 0.155, 0.12] }, this.barkArrays, BIOMES[this.config.biome].ground.moss * 1.5), fade);
        return createPlantMaterial(s, fade, { gloss: spec.category === "fern" ? 0.35 : 0.24, translucency: spec.category === "debris" ? 0.15 : 0.9 });
      };
      const levels: PoolLevel[] = [0, 1].map((i) => {
        const { material, fade } = this.shareMaterial(`${g.species}:${i}`, create);
        const far = i ? spec.far : spec.near;
        // Drawn roughly front to back between the grass rings, so covered surfaces are never shaded.
        return { parts: [{ geometry: asset.geometries[i], material }], far, band: i ? far * 0.3 : Math.min(4, far * 0.3), scale: i ? "render" : "lod", fade, order: i ? 0.8 : 0.2 } satisfies PoolLevel;
      });
      const depth = spec.material === "plant" ? this.depth.plant : this.depth.wood;
      const shadow: PoolShadow | null = spec.shadow ? { parts: [{ geometry: asset.geometries[1], material: depth }], range: Math.min(spec.far, 55) } : null;
      return new InstancePool(g, levels, shadow, asset.bounds, ground);
    }

    const asset = this.trees.get(key)!;
    const spec = TREES[g.species];
    if (g.kind === "vine") {
      const { material, fade } = this.shareMaterial("vine", (f) => createPlantMaterial(s, f, { gloss: 0.45, translucency: 0.5 }, true));
      return new InstancePool(g, [{ parts: asset.vine ? [{ geometry: asset.vine, material }] : [], far: 34, band: 9, scale: "lod", fade, order: 0.4 }], null, asset.vineBounds, ground);
    }

    const solid = (i: number): Pick<PoolLevel, "parts" | "fade"> => {
      const { wood, leaves } = asset.geometries[i];
      const bark = this.shareMaterial(`${spec.id}:wood${i}`, (f) => createBarkMaterial(s, asset.bark, f));
      const parts: PoolPart[] = [{ geometry: wood, material: bark.material }];
      if (leaves) parts.push({ geometry: leaves, material: this.shareMaterial(`${spec.id}:leaf${i}`, () => createFoliageMaterial(s, asset.leaf, bark.fade)).material });
      return { parts, fade: bark.fade };
    };
    // The third level, a card, is drawn for all species together by CardPool.
    const [near, middle] = treeReach(g.species);
    const levels: PoolLevel[] = [
      { ...solid(0), ...near, order: 0.3 },
      { ...solid(1), ...middle, order: 1 },
    ];
    const proxy: PoolPart[] = [{ geometry: asset.geometries[1].wood, material: this.depth.wood }];
    if (asset.geometries[1].leaves) proxy.push({ geometry: asset.geometries[1].leaves, material: this.shareMaterial(`${spec.id}:depth`, () => createFoliageDepthMaterial(s, asset.leaf)).material });
    return new InstancePool(g, levels, { parts: proxy, range: isLow(g.species) ? 50 : 400 }, asset.bounds, ground);
  }

  private clearPools() {
    for (const p of [...this.pools, ...this.cards]) p.dispose();
    this.cards = [];
    for (const { material } of this.materials.values()) material.dispose();
    this.materials.clear();
    this.pools = [];
    this.poolGroup.clear();
  }

  private disposeTree(a: TreeAsset) {
    for (const g of a.geometries) {
      g.wood.dispose();
      g.leaves?.dispose();
    }
    a.vine?.dispose();
    a.impostor.sheet.give(a.impostor.slot);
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
      if (this.grass.group.visible) this.grass.update(this.camera, this.post.pixelHeight, p.culling);
      this.terrain.update(this.camera, p.lodDistance);
      this.renderer.shadowMap.needsUpdate = this.shadowsDue(Math.max(1, Math.round(p.shadowInterval)));
    }
    this.adapt(dt);
    if (this.sampler) this.grass.prepare(this.camera);
    this.post.render(this.scene, this.camera, this.atmosphere.direction);
  }

  private shadowAge = 0;
  private shadowBeat = 0;
  private shadowPosition = new THREE.Vector3(1e9, 0, 0);
  private shadowRotation = new THREE.Quaternion();

  /**
   * Quality redraws shadows on every new view and on a fixed beat for the wind. Performance keeps the
   * same maps but lets small camera motion wait for the beat, since the cascades overlap the view.
   */
  private shadowsDue(interval: number): boolean {
    const forced = this.shadowDirty;
    if (this.shadowDirty > 0) this.shadowDirty--;
    const cam = this.camera;
    if (this.config.performance.profile !== "performance") {
      this.atmosphere.refreshNearOnly(false);
      return forced > 0 || Math.round(this.elapsed * 60) % interval === 0;
    }
    const strayed = cam.position.distanceToSquared(this.shadowPosition) > 0.25 || Math.abs(cam.quaternion.dot(this.shadowRotation)) < 0.99985;
    const due = forced > 1 || ++this.shadowAge >= Math.max(3, interval) || (forced > 0 && strayed);
    if (due) {
      // With the view at rest only the wind moves shadows; beyond 26 m half the refresh rate is plenty.
      const resting = forced === 0 && cam.position.equals(this.shadowPosition) && cam.quaternion.equals(this.shadowRotation);
      this.shadowBeat = resting ? this.shadowBeat + 1 : 0;
      this.atmosphere.refreshNearOnly(this.shadowBeat % 2 === 1);
      this.shadowAge = 0;
      this.shadowPosition.copy(cam.position);
      this.shadowRotation.copy(cam.quaternion);
    }
    return due;
  }

  private light = -1;
  private heading = new THREE.Vector3();

  /** Eye adaptation: exposure opens up beneath a closed canopy and settles again in the open. */
  private adapt(dt: number) {
    const s = this.sampler;
    if (!s) return;
    const { nx, nz, width, depth } = s.data;
    let shade = 0;
    const mask = this.distribution?.mask;
    if (mask) {
      const heading = this.camera.getWorldDirection(this.heading);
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

  private cullFov = 0;
  private receivers = [new Float32Array(24), new Float32Array(24)];

  private cull() {
    const cam = this.camera;
    const moved = cam.position.distanceToSquared(this.cullPosition) > 0.04 || Math.abs(cam.quaternion.dot(this.cullRotation)) < 0.99998 || cam.fov !== this.cullFov;
    if (!moved && !this.cullDirty) return;
    this.cullDirty = false;
    this.shadowDirty = Math.max(1, this.shadowDirty);
    this.cullPosition.copy(cam.position);
    this.cullRotation.copy(cam.quaternion);
    this.cullFov = cam.fov;
    this.frustum.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    this.frustum.planes.forEach((p, i) => {
      this.planes[i * 4] = p.normal.x;
      this.planes[i * 4 + 1] = p.normal.y;
      this.planes[i * 4 + 2] = p.normal.z;
      this.planes[i * 4 + 3] = p.constant;
    });
    const { performance: p, wind, lighting } = this.config;
    // A cascade is sampled only between two view depths, so its casters are those shading that slice.
    const forward = cam.getWorldDirection(this.heading);
    const eye = forward.dot(cam.position);
    const { nearEnd, farStart } = this.atmosphere.splits(cam, p.shadowDistance);
    const slices = [
      [0, nearEnd],
      [farStart, p.shadowDistance],
    ];
    slices.forEach(([from, to], c) => {
      const r = this.receivers[c];
      r.set(this.planes.subarray(0, 16));
      r.set([forward.x, forward.y, forward.z, -eye - from, -forward.x, -forward.y, -forward.z, eye + to], 16);
    });
    const d = this.atmosphere.direction;
    const state: CullState = {
      x: cam.position.x,
      y: cam.position.y,
      z: cam.position.z,
      planes: this.planes,
      culling: p.culling,
      lod: p.lodDistance,
      render: p.renderDistance,
      // The thresholds above, rounded up: 0.2 m of travel and 0.73 degrees of turn.
      slack: 0.25,
      turn: 0.0135,
      shadowDistance: lighting.shadowQuality > 0 ? p.shadowDistance : 0,
      shadowNear: p.shadowDistance * 0.36 + 6,
      receivers: this.receivers,
      sunX: d.x,
      sunY: d.y,
      sunZ: d.z,
      floor: this.sampler!.data.minHeight,
      gale: wind.strength * (0.34 + wind.gustStrength * 1.7) * wind.zones.reduce((a, z) => a * Math.max(1, z.strength), 1),
      treeFlex: wind.treeFlex,
      plantFlex: wind.grassFlex,
    };
    for (const pool of this.pools) pool.update(state);
    for (const pool of this.cards) pool.update(state);
  }

  /** Half-second samples to wait before trying a higher render scale again. */
  private hold = 0;
  private patience = 4;
  private climbing = false;
  /** Samples to ignore after a rebuild, while shaders compile. */
  private warmup = 0;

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
      let next = this.adaptive;
      if (this.warmup > 0) this.warmup--;
      else if (median > target * 1.12) {
        next *= 0.93;
        // Every change reallocates all render targets, so a climb that failed is retried ever later
        // instead of oscillating around the limit.
        if (this.climbing) this.patience = Math.min(24, this.patience * 2);
        this.climbing = false;
        this.hold = this.patience;
      } else if (median < target * 0.88 && this.hold-- <= 0) {
        next *= 1.03;
        this.climbing = true;
      }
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
      instances: [...this.pools, ...this.cards].reduce((a, p) => a + p.visible, 0),
      blades: this.grass.group.visible ? this.grass.bladesDrawn : 0,
      virtualBlades: this.grass.virtualBlades,
      trees: this.distribution?.trees ?? 0,
      plants: this.distribution?.plants ?? 0,
      scale: this.adaptive * this.config.performance.pixelRatio,
      counts: this.distribution?.counts ?? {},
    });
  }
}
