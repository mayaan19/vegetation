import type { TerrainData } from "./TerrainGenerator";

/**
 * CPU access to the terrain surface. Interpolates over the same triangles that are rendered,
 * so sampled heights match the visible surface exactly.
 */
export class TerrainSampler {
  readonly halfW: number;
  readonly halfD: number;

  constructor(readonly data: TerrainData) {
    this.halfW = data.width / 2;
    this.halfD = data.depth / 2;
  }

  inside(x: number, z: number, margin = 0): boolean {
    return Math.abs(x) <= this.halfW - margin && Math.abs(z) <= this.halfD - margin;
  }

  height(x: number, z: number): number {
    const { nx, nz, heights, width, depth } = this.data;
    const u = Math.max(0, Math.min(nx - 1.0001, ((x + this.halfW) / width) * (nx - 1)));
    const v = Math.max(0, Math.min(nz - 1.0001, ((z + this.halfD) / depth) * (nz - 1)));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const k = j * nx + i;
    const b = heights[k + 1];
    const c = heights[k + nx];
    if (fu + fv <= 1) return heights[k] + (b - heights[k]) * fu + (c - heights[k]) * fv;
    const d = heights[k + nx + 1];
    return d + (c - d) * (1 - fu) + (b - d) * (1 - fv);
  }

  normal(x: number, z: number, out: [number, number, number] = [0, 1, 0]): [number, number, number] {
    const e = this.data.width / (this.data.nx - 1);
    const dx = (this.height(x - e, z) - this.height(x + e, z)) / (2 * e);
    const dz = (this.height(x, z - e) - this.height(x, z + e)) / (2 * e);
    const inv = 1 / Math.sqrt(dx * dx + dz * dz + 1);
    out[0] = dx * inv;
    out[1] = inv;
    out[2] = dz * inv;
    return out;
  }

  /** Nearest-texel lookup in the packed surface map. Channel 2 is rock, 3 is moisture. */
  surface(x: number, z: number, channel: number): number {
    const { nx, nz, surface, width, depth } = this.data;
    const i = Math.max(0, Math.min(nx - 1, Math.round(((x + this.halfW) / width) * (nx - 1))));
    const j = Math.max(0, Math.min(nz - 1, Math.round(((z + this.halfD) / depth) * (nz - 1))));
    return surface[(j * nx + i) * 4 + channel] / 255;
  }
}
