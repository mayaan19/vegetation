import { Random } from "./Random";

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const GRAD = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1, 0.7, 0.7, -0.7, 0.7, 0.7, -0.7, -0.7, -0.7];

/** Seeded 2D simplex and 3D gradient noise with fractal helpers. */
export class Noise {
  private p = new Uint8Array(512);

  constructor(seed: number) {
    const r = new Random(seed);
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i++) base[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(r.next() * (i + 1));
      const t = base[i];
      base[i] = base[j];
      base[j] = t;
    }
    for (let i = 0; i < 512; i++) this.p[i] = base[i & 255];
  }

  /** Simplex noise in [-1, 1]. */
  simplex(x: number, y: number): number {
    const p = this.p;
    const s = (x + y) * F2;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const t = (i + j) * G2;
    const x0 = x - (i - t);
    const y0 = y - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = 1 - i1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let a = 0.5 - x0 * x0 - y0 * y0;
    if (a > 0) {
      const g = (p[ii + p[jj]] % 12) * 2;
      a *= a;
      n += a * a * (GRAD[g] * x0 + GRAD[g + 1] * y0);
    }
    a = 0.5 - x1 * x1 - y1 * y1;
    if (a > 0) {
      const g = (p[ii + i1 + p[jj + j1]] % 12) * 2;
      a *= a;
      n += a * a * (GRAD[g] * x1 + GRAD[g + 1] * y1);
    }
    a = 0.5 - x2 * x2 - y2 * y2;
    if (a > 0) {
      const g = (p[ii + 1 + p[jj + 1]] % 12) * 2;
      a *= a;
      n += a * a * (GRAD[g] * x2 + GRAD[g + 1] * y2);
    }
    return Math.max(-1, Math.min(1, 70 * n));
  }

  /** Smooth 3D value noise in [-1, 1]; used for organic surface displacement. */
  noise3(x: number, y: number, z: number): number {
    const p = this.p;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const fx = x - xi;
    const fy = y - yi;
    const fz = z - zi;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const w = fz * fz * (3 - 2 * fz);
    const h = (a: number, b: number, c: number) => p[(p[(p[(xi + a) & 255] + yi + b) & 255] + zi + c) & 255] / 127.5 - 1;
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
      l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v),
      l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v),
      w,
    );
  }

  fbm(x: number, y: number, octaves: number, gain = 0.5, lacunarity = 2.03): number {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += this.simplex(x, y) * amp;
      norm += amp;
      amp *= gain;
      const nx = (x * 0.8 - y * 0.6) * lacunarity + 13.7;
      y = (x * 0.6 + y * 0.8) * lacunarity - 7.1;
      x = nx;
    }
    return sum / norm;
  }

  /** Ridged multifractal in [0, 1]. */
  ridged(x: number, y: number, octaves: number, gain = 0.5): number {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    let prev = 1;
    for (let i = 0; i < octaves; i++) {
      let n = 1 - Math.abs(this.simplex(x, y));
      n *= n;
      sum += n * amp * prev;
      norm += amp;
      prev = n;
      amp *= gain;
      const nx = (x * 0.8 - y * 0.6) * 2.1 + 5.3;
      y = (x * 0.6 + y * 0.8) * 2.1 + 9.2;
      x = nx;
    }
    return sum / norm;
  }
}

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
