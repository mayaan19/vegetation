import * as THREE from "three";
import type { EngineConfig } from "../core/Config";
import type { Biome } from "../ecosystem/BiomeManager";
import { createGroundMaterial } from "../materials/GroundMaterial";
import type { SharedUniforms } from "../materials/SharedUniforms";
import type { SurfaceArrays } from "../materials/TextureBaker";
import { ANYWHERE, gpuOnly } from "../rendering/gpu";
import type { TerrainData } from "./TerrainGenerator";

const CHUNK = 48;

interface Chunk {
  mesh: THREE.Mesh;
  x: number;
  z: number;
  indices: THREE.BufferAttribute[];
  level: number;
}

/** Chunked terrain with three index-level LODs and skirts, plus the horizon backdrop. */
export class TerrainRenderer {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  private backdrop: THREE.Mesh | null = null;
  private material: THREE.MeshStandardMaterial;
  private farMaterial: THREE.MeshStandardMaterial;
  private textures: THREE.Texture[] = [];
  private maskTexture: THREE.DataTexture | null = null;
  readonly look = {
    uSoil: { value: new THREE.Color() },
    uLitter: { value: new THREE.Color() },
    uRock: { value: new THREE.Color() },
    uGroundTraits: { value: new THREE.Vector4() },
    uForestColor: { value: new THREE.Color(0.035, 0.055, 0.02) },
  };
  readonly rockMoss = { value: 1 };

  constructor(
    private shared: SharedUniforms,
    arrays: SurfaceArrays,
  ) {
    this.material = createGroundMaterial(shared, arrays, this.look, false);
    this.farMaterial = createGroundMaterial(shared, arrays, this.look, true);
  }

  configure(biome: Biome, forest: THREE.Color) {
    const g = biome.ground;
    this.look.uSoil.value.setRGB(...g.soil);
    this.look.uLitter.value.setRGB(...g.litter);
    this.look.uRock.value.setRGB(...g.rock);
    this.look.uGroundTraits.value.set(g.sand, g.moss, g.needles, 0);
    this.look.uForestColor.value.copy(forest);
    this.rockMoss.value = g.moss;
  }

  setTerrain(data: TerrainData, config: EngineConfig) {
    this.clear();
    const { nx, nz, width, depth, heights } = data;
    const height = new THREE.DataTexture(heights as Float32Array<ArrayBuffer>, nx, nz, THREE.RedFormat, THREE.FloatType);
    height.minFilter = height.magFilter = THREE.NearestFilter;
    height.needsUpdate = true;
    const surface = this.dataTexture(data.surface, nx, nz);
    this.textures.push(height, surface);
    this.shared.uHeightTex.value = height;
    this.shared.uSurfaceTex.value = surface;
    this.shared.uTerrain.value.set(width, depth, nx, nz);
    this.shared.uWaterLevel.value = data.waterLevel;

    const cx = width / (nx - 1);
    const cz = depth / (nz - 1);
    const cache = new Map<string, THREE.BufferAttribute[]>();
    for (let j0 = 0; j0 < nz - 1; j0 += CHUNK) {
      for (let i0 = 0; i0 < nx - 1; i0 += CHUNK) {
        const w = Math.min(CHUNK, nx - 1 - i0);
        const h = Math.min(CHUNK, nz - 1 - j0);
        const key = `${w}x${h}`;
        let indices = cache.get(key);
        if (!indices) cache.set(key, (indices = [1, 2, 4].map((s) => gridIndex(w, h, s))));
        const count = (w + 1) * (h + 1);
        const border = 2 * (w + h);
        const position = new Float32Array((count + border) * 3);
        const normal = new Float32Array((count + border) * 3);
        for (let j = 0; j <= h; j++) {
          for (let i = 0; i <= w; i++) {
            const a = i0 + i;
            const b = j0 + j;
            const k = (j * (w + 1) + i) * 3;
            position[k] = -width / 2 + a * cx;
            position[k + 1] = heights[b * nx + a];
            position[k + 2] = -depth / 2 + b * cz;
            const dx = (heights[b * nx + Math.max(0, a - 1)] - heights[b * nx + Math.min(nx - 1, a + 1)]) / (2 * cx);
            const dz = (heights[Math.max(0, b - 1) * nx + a] - heights[Math.min(nz - 1, b + 1) * nx + a]) / (2 * cz);
            const inv = 1 / Math.sqrt(dx * dx + dz * dz + 1);
            normal[k] = dx * inv;
            normal[k + 1] = inv;
            normal[k + 2] = dz * inv;
          }
        }
        // Skirts hang below the border to hide seams between detail levels.
        borderLoop(w, h).forEach((v, n) => {
          const k = (count + n) * 3;
          position[k] = position[v * 3];
          position[k + 1] = position[v * 3 + 1] - 1.6;
          position[k + 2] = position[v * 3 + 2];
          normal[k] = normal[v * 3];
          normal[k + 1] = normal[v * 3 + 1];
          normal[k + 2] = normal[v * 3 + 2];
        });
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", gpuOnly(new THREE.BufferAttribute(position, 3)));
        g.setAttribute("normal", gpuOnly(new THREE.BufferAttribute(normal, 3)));
        g.setIndex(indices[0]);
        // Needs the vertices, so it has to happen before they are handed to the GPU.
        g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, this.material);
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.matrixAutoUpdate = false;
        mesh.renderOrder = 4;
        this.group.add(mesh);
        this.chunks.push({ mesh, x: -width / 2 + (i0 + w / 2) * cx, z: -depth / 2 + (j0 + h / 2) * cz, indices, level: 0 });
      }
    }

    const far = new THREE.BufferGeometry();
    far.setAttribute("position", new THREE.BufferAttribute(data.backdrop.positions, 3));
    far.setAttribute("aForest", new THREE.BufferAttribute(data.backdrop.forest, 1));
    far.setIndex(new THREE.BufferAttribute(data.backdrop.index, 1));
    far.computeVertexNormals();
    far.boundingSphere = ANYWHERE;
    for (const a of [...Object.values(far.attributes), far.index!]) gpuOnly(a as THREE.BufferAttribute);
    // The first ring borrows the detailed terrain's normals so lighting is continuous.
    this.backdrop = new THREE.Mesh(far, this.farMaterial);
    this.backdrop.frustumCulled = false;
    this.backdrop.renderOrder = 5;
    this.backdrop.matrixAutoUpdate = false;
    this.group.add(this.backdrop);
    this.setMask(new Uint8Array(nx * nz * 4), config, nx, nz);
  }

  setMask(mask: Uint8Array, _config: EngineConfig, nx: number, nz: number) {
    this.maskTexture?.dispose();
    this.maskTexture = this.dataTexture(mask, nx, nz);
    this.shared.uMaskTex.value = this.maskTexture;
  }

  private dataTexture(data: Uint8Array, nx: number, nz: number) {
    const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, nx, nz, THREE.RGBAFormat);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }

  update(camera: THREE.Camera, lod: number) {
    for (const c of this.chunks) {
      const d = Math.hypot(c.x - camera.position.x, c.z - camera.position.z);
      const level = d < 115 * lod ? 0 : d < 210 * lod ? 1 : 2;
      if (level !== c.level) {
        c.level = level;
        c.mesh.geometry.setIndex(c.indices[level]);
      }
    }
  }

  private clear() {
    for (const c of this.chunks) c.mesh.geometry.dispose();
    this.chunks = [];
    this.backdrop?.geometry.dispose();
    this.backdrop = null;
    this.group.clear();
    for (const t of this.textures) t.dispose();
    this.textures = [];
  }

  dispose() {
    this.clear();
    this.maskTexture?.dispose();
    this.material.dispose();
    this.farMaterial.dispose();
  }
}

/** Border vertex indices in a consistent loop: north, east, south, west. */
function borderLoop(w: number, h: number): number[] {
  const out: number[] = [];
  const at = (i: number, j: number) => j * (w + 1) + i;
  for (let i = 0; i < w; i++) out.push(at(i, 0));
  for (let j = 0; j < h; j++) out.push(at(w, j));
  for (let i = w; i > 0; i--) out.push(at(i, h));
  for (let j = h; j > 0; j--) out.push(at(0, j));
  return out;
}

function gridIndex(w: number, h: number, stride: number): THREE.BufferAttribute {
  const out: number[] = [];
  const at = (i: number, j: number) => j * (w + 1) + i;
  for (let j = 0; j < h; j += stride) {
    for (let i = 0; i < w; i += stride) {
      const a = at(i, j);
      const b = at(i + stride, j);
      const c = at(i, j + stride);
      const d = at(i + stride, j + stride);
      out.push(a, c, b, b, c, d);
    }
  }
  const loop = borderLoop(w, h);
  const base = (w + 1) * (h + 1);
  for (let k = 0; k < loop.length; k += stride) {
    const n = (k + stride) % loop.length;
    out.push(loop[k], loop[n], base + k, loop[n], base + n, base + k);
  }
  return gpuOnly(new THREE.BufferAttribute(base + loop.length > 65535 ? new Uint32Array(out) : new Uint16Array(out), 1));
}
