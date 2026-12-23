import * as THREE from "three";
import type { InstanceGroup } from "../ecosystem/DistributionManager";
import type { FadeUniform } from "../materials/VegetationMaterials";

export interface PoolPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface PoolLevel {
  parts: PoolPart[];
  /** Distance band in metres before the global detail and render multipliers. */
  near: number;
  far: number;
  /** Width of the dithered cross-fade that ends at `far`. */
  band: number;
  /** Which user multiplier stretches `far`. */
  scale: "lod" | "render";
  fade: FadeUniform;
  order: number;
}

export interface PoolShadow {
  parts: PoolPart[];
  range: number;
}

/** View state shared by every pool for one culling pass. */
export interface CullState {
  x: number;
  y: number;
  z: number;
  planes: Float32Array;
  culling: boolean;
  lod: number;
  render: number;
  shadowDistance: number;
  shadowNear: number;
  /** Horizontal shadow drift per metre of height. */
  shadowX: number;
  shadowZ: number;
}

interface Layer {
  meshes: THREE.InstancedMesh[];
  matrices: THREE.InstancedBufferAttribute;
  inst: THREE.InstancedBufferAttribute;
  count: number;
  geometries: THREE.BufferGeometry[];
}

/** A geometry shell that shares vertex buffers but owns its per-instance attributes. */
function shell(source: THREE.BufferGeometry, inst: THREE.InstancedBufferAttribute): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) g.setAttribute(name, attribute);
  g.setIndex(source.index);
  g.setAttribute("aInst", inst);
  return g;
}

/**
 * Renders every instance of one mesh variant. Instances live in spatial cells; each update gathers
 * visible cells per detail level into compact GPU buffers. Cross-fades between levels are evaluated
 * per instance in the shader, so the CPU never touches individual plants.
 */
export class InstancePool {
  readonly object = new THREE.Group();
  private layers: Layer[] = [];
  private shadow: Layer | null = null;
  private shadowNearCount = 0;
  visible = 0;

  constructor(
    readonly group: InstanceGroup,
    private levels: PoolLevel[],
    private shadowSpec: PoolShadow | null,
    /** Radius and height of the mesh at the largest instance scale. */
    private size: { radius: number; height: number },
  ) {
    this.object.name = group.key;
    for (const level of levels) {
      const layer = this.createLayer(level.parts, level.order);
      for (const m of layer.meshes) m.receiveShadow = level.scale === "lod" || level.near < 60;
      this.layers.push(layer);
    }
    if (shadowSpec) {
      const layer = this.createLayer(shadowSpec.parts, 0);
      this.shadow = layer;
      for (const m of layer.meshes) {
        m.castShadow = true;
        // Depth proxies never draw in the colour pass; the near cascade only receives nearby casters.
        (m as THREE.InstancedMesh & { customDepthMaterial: THREE.Material }).customDepthMaterial = m.material as THREE.Material;
        m.onBeforeRender = () => {
          m.count = 0;
        };
        const begin = (camera: THREE.Camera) => {
          const near = (camera as THREE.OrthographicCamera).userData.nfCascade === 0;
          m.count = near ? this.shadowNearCount : layer.count;
        };
        m.onBeforeShadow = (_r, _o, _c, shadowCamera) => begin(shadowCamera);
      }
    }
  }

  private createLayer(parts: PoolPart[], order: number): Layer {
    const n = this.group.count;
    const matrices = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16);
    const inst = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    matrices.setUsage(THREE.DynamicDrawUsage);
    inst.setUsage(THREE.DynamicDrawUsage);
    const geometries: THREE.BufferGeometry[] = [];
    const meshes = parts.map((p) => {
      const g = shell(p.geometry, inst);
      geometries.push(g);
      const m = new THREE.InstancedMesh(g, p.material, 1);
      m.instanceMatrix = matrices;
      m.count = 0;
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.renderOrder = order;
      this.object.add(m);
      return m;
    });
    return { meshes, matrices, inst, count: 0, geometries };
  }

  private copy(layer: Layer, start: number, count: number) {
    const src = this.group.matrices;
    const dst = layer.matrices.array as Float32Array;
    let d = layer.count * 16;
    for (let s = start * 16, e = s + count * 16; s < e; s++) dst[d++] = src[s];
    const a = this.group.inst;
    const b = layer.inst.array as Float32Array;
    d = layer.count * 4;
    for (let s = start * 4, e = s + count * 4; s < e; s++) b[d++] = a[s];
    layer.count += count;
  }

  /** Effective end distance of a level under the current quality settings. */
  private reach(level: PoolLevel, state: CullState) {
    return level.far * (level.scale === "lod" ? state.lod : state.render);
  }

  update(state: CullState) {
    const { cells, ranges } = this.group;
    const n = ranges.length / 2;
    const { radius, height } = this.size;
    let previousFar = -10;
    let previousBand = 1;
    const spans = this.levels.map((level) => {
      const far = Math.max(this.reach(level, state), previousFar);
      const band = Math.min(level.band, far * 0.4);
      const near = previousFar - previousBand;
      // Overlapping cross-fade: the incoming level dithers in while the outgoing one is still solid,
      // and only then does the outgoing one dither out. Complementary dithering of two meshes whose
      // leaf gaps differ let the sky through both, which read as smeared, see-through trees.
      level.fade.value.set(near, near + previousBand * 0.5, far - band * 0.5, far);
      previousFar = far;
      previousBand = band;
      return { near, far };
    });
    const last = spans[spans.length - 1].far;
    for (const l of this.layers) l.count = 0;
    const shadow = this.shadow;
    const shadowRange = this.shadowSpec ? Math.min(this.shadowSpec.range, state.shadowDistance) : 0;
    if (shadow) shadow.count = 0;
    const late: number[] = [];

    for (let i = 0; i < n; i++) {
      const x = cells[i * 4];
      const y = cells[i * 4 + 1] + height * 0.5;
      const z = cells[i * 4 + 2];
      const spread = cells[i * 4 + 3];
      const dx = x - state.x;
      const dz = z - state.z;
      // True 3D distance, so a view from high above drops to impostors instead of full meshes.
      const dy = cells[i * 4 + 1] - state.y;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d - spread > last && d - spread > shadowRange) continue;
      const bound = spread + Math.max(radius, height * 0.5) + 0.5;
      let inside = true;
      if (state.culling) {
        const p = state.planes;
        for (let k = 0; k < 24; k += 4) {
          if (p[k] * x + p[k + 1] * y + p[k + 2] * z + p[k + 3] < -bound) {
            inside = false;
            break;
          }
        }
      }
      const start = ranges[i * 2];
      const count = ranges[i * 2 + 1];
      if (inside) {
        for (let l = 0; l < spans.length; l++) {
          if (d + spread >= spans[l].near && d - spread <= spans[l].far) this.copy(this.layers[l], start, count);
        }
      }
      if (shadow && d - spread < shadowRange) {
        // A caster outside the view still matters when its shadow falls inside it.
        let casts = inside;
        if (!casts) {
          const sx = x + state.shadowX * height * 0.6;
          const sz = z + state.shadowZ * height * 0.6;
          const r = bound + Math.hypot(state.shadowX, state.shadowZ) * height * 0.6;
          casts = true;
          const p = state.planes;
          for (let k = 0; k < 24; k += 4) {
            if (p[k] * sx + p[k + 1] * (y - height * 0.5) + p[k + 2] * sz + p[k + 3] < -r) {
              casts = false;
              break;
            }
          }
        }
        if (casts) {
          if (d - spread < state.shadowNear) this.copy(shadow, start, count);
          else late.push(start, count);
        }
      }
    }
    if (shadow) {
      this.shadowNearCount = shadow.count;
      for (let k = 0; k < late.length; k += 2) this.copy(shadow, late[k], late[k + 1]);
    }
    this.visible = 0;
    for (const l of this.layers) this.commit(l, true);
    if (shadow) this.commit(shadow, false);
  }

  private commit(layer: Layer, draw: boolean) {
    layer.matrices.clearUpdateRanges();
    layer.inst.clearUpdateRanges();
    if (layer.count) {
      layer.matrices.addUpdateRange(0, layer.count * 16);
      layer.inst.addUpdateRange(0, layer.count * 4);
      layer.matrices.needsUpdate = true;
      layer.inst.needsUpdate = true;
    }
    for (const m of layer.meshes) {
      if (draw) m.count = layer.count;
      m.visible = layer.count > 0;
    }
    if (draw) this.visible += layer.count;
  }

  dispose() {
    for (const l of [...this.layers, ...(this.shadow ? [this.shadow] : [])]) {
      for (const g of l.geometries) {
        // Vertex buffers are shared with the asset cache; only instance data is released here.
        for (const name of Object.keys(g.attributes)) if (name !== "aInst") g.deleteAttribute(name);
        g.setIndex(null);
        g.dispose();
      }
      for (const m of l.meshes) m.dispose();
    }
    this.object.clear();
  }
}
