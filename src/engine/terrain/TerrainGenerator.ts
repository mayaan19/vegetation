import type { EngineConfig } from "../core/Config";
import { Noise, clamp, lerp, smoothstep } from "../core/Noise";
import { Random, hashCombine } from "../core/Random";

export interface HeightmapSource {
  width: number;
  height: number;
  data: Float32Array;
}

export interface TerrainData {
  width: number;
  depth: number;
  /** Vertices along x and z. */
  nx: number;
  nz: number;
  heights: Float32Array;
  /** RGBA8: normal.x, normal.z, exposed rock, moisture. */
  surface: Uint8Array;
  minHeight: number;
  maxHeight: number;
  waterLevel: number;
  /** Backdrop ring that continues the landscape to the horizon. */
  backdrop: { positions: Float32Array; forest: Float32Array; index: Uint32Array };
}

/** Analytic landscape shared by the detailed terrain, the horizon backdrop and the ecology pass. */
export class Landscape {
  private noise: Noise;
  private detail: Noise;
  private t: EngineConfig["terrain"];

  constructor(private config: EngineConfig) {
    this.t = config.terrain;
    this.noise = new Noise(hashCombine(config.seed, 11));
    this.detail = new Noise(hashCombine(config.seed, 29));
  }

  /** Elongated, irregular opening around the origin where the default view is staged. */
  clearing(x: number, z: number): number {
    const size = this.config.distribution.clearing;
    if (size <= 0.01) return 0;
    const wobble = this.detail.simplex(x * 0.021 + 3, z * 0.021) * 9 + this.detail.simplex(x * 0.06, z * 0.06 + 9) * 4;
    const dx = x / 1.28;
    const dz = z / 1.05;
    const d = Math.sqrt(dx * dx + dz * dz) + wobble;
    return 1 - smoothstep(24 * size, 42 * size, d);
  }

  /** Forest cover probability in [0, 1]. */
  forest(x: number, z: number, cover: number): number {
    const c = this.config.distribution.clustering;
    const broad = this.noise.fbm(x * 0.0085 + 40, z * 0.0085 - 17, 3, 0.5);
    const fine = this.detail.simplex(x * 0.035, z * 0.035 + 31) * 0.18;
    const field = 0.5 + broad * 0.62 * c + fine * c;
    const threshold = 1 - cover;
    const f = smoothstep(threshold - 0.12, threshold + 0.16, field);
    return clamp(f * (1 - this.clearing(x, z)));
  }

  height(x: number, z: number): number {
    const t = this.t;
    const f = t.frequency / 190;
    let px = x * f;
    let pz = z * f;
    if (t.warp > 0) {
      const wx = this.noise.fbm(px * 1.3 + 5.2, pz * 1.3 + 1.3, 3);
      const wz = this.noise.fbm(px * 1.3 - 8.1, pz * 1.3 + 4.7, 3);
      px += wx * t.warp * 0.55;
      pz += wz * t.warp * 0.55;
    }
    const hills = this.noise.fbm(px, pz, Math.round(t.octaves), t.amplitude) * 0.5 + 0.5;
    const ridge = this.noise.ridged(px * 1.4 + 9, pz * 1.4 - 3, Math.min(6, Math.round(t.octaves)), 0.45);
    let h = lerp(hills, hills * 0.62 + ridge * 0.55, t.ridges);
    // Broad basins read as small valleys between the hills.
    h -= smoothstep(0.15, 0.75, this.detail.simplex(x * 0.0048 * t.frequency, z * 0.0048 * t.frequency)) * 0.22;
    h *= t.height;

    const dist = Math.sqrt(x * x + z * z);
    const calm = Math.exp(-(dist * dist) / (2 * 62 * 62));
    h = lerp(h, t.height * 0.36 + (h - t.height * 0.36) * 0.34, calm);

    // The land climbs toward the horizon so the world never ends in a flat line.
    const far = smoothstep(210, 1150, dist);
    const range = this.noise.ridged(x * 0.0017 + 2, z * 0.0017 - 6, 5, 0.48);
    const swell = this.noise.fbm(x * 0.004, z * 0.004 + 60, 3) * 0.5 + 0.5;
    // Crags and gullies break the ranges up so peaks do not read as identical cones.
    const crag = this.noise.ridged(x * 0.0063 - 5, z * 0.0063 + 11, 4, 0.5);
    h += far * (18 + swell * 42 + (Math.pow(range, 1.5) * 290 + range * crag * 110) * t.mountains);
    return h;
  }
}

export function generateTerrain(config: EngineConfig, source?: HeightmapSource): TerrainData {
  const t = config.terrain;
  const longest = Math.max(t.width, t.depth);
  const nx = Math.round((t.resolution * t.width) / longest / 32) * 32 + 1;
  const nz = Math.round((t.resolution * t.depth) / longest / 32) * 32 + 1;
  const cx = t.width / (nx - 1);
  const cz = t.depth / (nz - 1);
  const land = new Landscape(config);
  const heights = new Float32Array(nx * nz);

  if (source) {
    // External terrain: resample the supplied heightfield over the configured extent.
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const u = (i / (nx - 1)) * (source.width - 1);
        const v = (j / (nz - 1)) * (source.height - 1);
        const x0 = Math.min(source.width - 2, Math.floor(u));
        const y0 = Math.min(source.height - 2, Math.floor(v));
        const a = source.data[y0 * source.width + x0];
        const b = source.data[y0 * source.width + x0 + 1];
        const c = source.data[(y0 + 1) * source.width + x0];
        const d = source.data[(y0 + 1) * source.width + x0 + 1];
        heights[j * nx + i] = lerp(lerp(a, b, u - x0), lerp(c, d, u - x0), v - y0);
      }
    }
  } else {
    for (let j = 0; j < nz; j++) {
      const z = -t.depth / 2 + j * cz;
      for (let i = 0; i < nx; i++) heights[j * nx + i] = land.height(-t.width / 2 + i * cx, z);
    }
  }

  const flow = new Float32Array(nx * nz);
  if (!source && t.erosion > 0) {
    const before = heights.slice();
    erode(heights, flow, nx, nz, (cx + cz) / 2, t.erosion, hashCombine(config.seed, 71));
    // Fade erosion out at the border so the terrain meets the analytic backdrop exactly.
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const edge = Math.min(i, j, nx - 1 - i, nz - 1 - j) / 14;
        const k = j * nx + i;
        heights[k] = lerp(before[k], heights[k], smoothstep(0.05, 1, edge));
      }
    }
  }

  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let k = 0; k < heights.length; k++) {
    if (heights[k] < minHeight) minHeight = heights[k];
    if (heights[k] > maxHeight) maxHeight = heights[k];
  }
  const span = Math.max(0.5, maxHeight - minHeight);
  const waterLevel = t.water > 0 ? minHeight + span * t.water * 0.5 : minHeight - 1000;

  const surface = new Uint8Array(nx * nz * 4);
  const moistNoise = new Noise(hashCombine(config.seed, 97));
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const l = heights[j * nx + Math.max(0, i - 1)];
      const r = heights[j * nx + Math.min(nx - 1, i + 1)];
      const u = heights[Math.max(0, j - 1) * nx + i];
      const d = heights[Math.min(nz - 1, j + 1) * nx + i];
      const dx = (l - r) / (2 * cx);
      const dz = (u - d) / (2 * cz);
      const inv = 1 / Math.sqrt(dx * dx + dz * dz + 1);
      const x = -t.width / 2 + i * cx;
      const z = -t.depth / 2 + j * cz;
      const curvature = (l + r + u + d) / 4 - heights[k];
      const steep = 1 - inv;
      const rock = smoothstep(0.1, 0.26, steep + moistNoise.simplex(x * 0.05, z * 0.05) * 0.035 - curvature * 0.25);
      const low = 1 - (heights[k] - minHeight) / span;
      let moisture = 0.18 + low * low * 0.42 + moistNoise.fbm(x * 0.013, z * 0.013, 3) * 0.24;
      moisture += clamp(curvature * 1.6, -0.12, 0.2) + Math.min(0.32, flow[k] * 0.06) + config.distribution.moisture;
      if (waterLevel > minHeight) moisture = Math.max(moisture, 1 - smoothstep(0, 1.6, heights[k] - waterLevel) * 0.55);
      surface[k * 4] = Math.round((dx * inv * 0.5 + 0.5) * 255);
      surface[k * 4 + 1] = Math.round((dz * inv * 0.5 + 0.5) * 255);
      surface[k * 4 + 2] = Math.round(rock * 255);
      surface[k * 4 + 3] = Math.round(clamp(moisture) * 255);
    }
  }

  return {
    width: t.width,
    depth: t.depth,
    nx,
    nz,
    heights,
    surface,
    minHeight,
    maxHeight,
    waterLevel,
    backdrop: buildBackdrop(config, land, heights, nx, nz, !!source),
  };
}

/** Droplet-based hydraulic erosion followed by a light thermal relaxation. */
function erode(h: Float32Array, flow: Float32Array, nx: number, nz: number, cell: number, strength: number, seed: number) {
  const random = new Random(seed);
  const drops = Math.round(nx * nz * 0.42 * strength);
  const brush: number[] = [];
  const weights: number[] = [];
  let total = 0;
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      const w = Math.max(0, 2.4 - Math.sqrt(x * x + y * y));
      if (w > 0) {
        brush.push(y * nx + x);
        weights.push(w);
        total += w;
      }
    }
  }
  for (let i = 0; i < weights.length; i++) weights[i] /= total;

  for (let n = 0; n < drops; n++) {
    let x = random.range(3, nx - 4);
    let y = random.range(3, nz - 4);
    let dx = 0;
    let dy = 0;
    let speed = 1;
    let water = 1;
    let sediment = 0;
    for (let life = 0; life < 34; life++) {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const k = yi * nx + xi;
      const u = x - xi;
      const v = y - yi;
      const a = h[k];
      const b = h[k + 1];
      const c = h[k + nx];
      const d = h[k + nx + 1];
      const gx = (b - a) * (1 - v) + (d - c) * v;
      const gy = (c - a) * (1 - u) + (d - b) * u;
      dx = dx * 0.12 - gx * 0.88;
      dy = dy * 0.12 - gy * 0.88;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-5) break;
      dx /= len;
      dy /= len;
      const here = lerp(lerp(a, b, u), lerp(c, d, u), v);
      x += dx;
      y += dy;
      if (x < 3 || y < 3 || x > nx - 4 || y > nz - 4) break;
      const xj = Math.floor(x);
      const yj = Math.floor(y);
      const m = yj * nx + xj;
      const next = lerp(lerp(h[m], h[m + 1], x - xj), lerp(h[m + nx], h[m + nx + 1], x - xj), y - yj);
      const delta = next - here;
      flow[k] += water * 0.12;
      const capacity = Math.max((-delta / cell) * speed * water * 2.2, 0.004) * cell;
      if (sediment > capacity || delta > 0) {
        const drop = delta > 0 ? Math.min(delta, sediment) : (sediment - capacity) * 0.3;
        sediment -= drop;
        h[k] += drop * (1 - u) * (1 - v);
        h[k + 1] += drop * u * (1 - v);
        h[k + nx] += drop * (1 - u) * v;
        h[k + nx + 1] += drop * u * v;
      } else {
        const take = Math.min((capacity - sediment) * 0.24, -delta);
        for (let i = 0; i < brush.length; i++) h[k + brush[i]] -= take * weights[i];
        sediment += take;
      }
      speed = Math.sqrt(Math.max(0.01, speed * speed - (delta / cell) * 2));
      water *= 0.975;
    }
  }

  // Thermal relaxation removes single-cell spikes while keeping channels.
  const copy = h.slice();
  for (let j = 1; j < nz - 1; j++) {
    for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      const avg = (copy[k - 1] + copy[k + 1] + copy[k - nx] + copy[k + nx]) / 4;
      h[k] = lerp(copy[k], avg, 0.45);
    }
  }
}

function buildBackdrop(config: EngineConfig, land: Landscape, heights: Float32Array, nx: number, nz: number, external: boolean) {
  const { width, depth } = config.terrain;
  const stride = 4;
  const border: [number, number][] = [];
  for (let i = 0; i < nx - 1; i += stride) border.push([i, 0]);
  for (let j = 0; j < nz - 1; j += stride) border.push([nx - 1, j]);
  for (let i = nx - 1; i > 0; i -= stride) border.push([i, nz - 1]);
  for (let j = nz - 1; j > 0; j -= stride) border.push([0, j]);
  const loops = 40;
  const n = border.length;
  const positions = new Float32Array((loops + 1) * n * 3);
  const forest = new Float32Array((loops + 1) * n);
  for (let l = 0; l <= loops; l++) {
    const s = Math.pow(11, l / loops);
    for (let b = 0; b < n; b++) {
      const [i, j] = border[b];
      const bx = (i / (nx - 1) - 0.5) * width;
      const bz = (j / (nz - 1) - 0.5) * depth;
      const x = bx * s;
      const z = bz * s;
      const k = (l * n + b) * 3;
      positions[k] = x;
      positions[k + 2] = z;
      if (l === 0) positions[k + 1] = heights[j * nx + i];
      else {
        const y = land.height(x, z);
        const edgeHeight = heights[j * nx + i];
        positions[k + 1] = external ? lerp(edgeHeight, y, smoothstep(1, 2.2, s)) : y;
      }
      forest[l * n + b] = land.forest(x, z, 0.62);
    }
  }
  const index = new Uint32Array(loops * n * 6);
  let q = 0;
  for (let l = 0; l < loops; l++) {
    for (let b = 0; b < n; b++) {
      const c = (b + 1) % n;
      const a0 = l * n + b;
      const a1 = l * n + c;
      const b0 = (l + 1) * n + b;
      const b1 = (l + 1) * n + c;
      index[q++] = a0;
      index[q++] = a1;
      index[q++] = b0;
      index[q++] = a1;
      index[q++] = b1;
      index[q++] = b0;
    }
  }
  return { positions, forest, index };
}
