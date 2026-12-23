import * as THREE from "three";
import { Random } from "../../core/Random";

export const TILE = 4;

/**
 * Progressive blue-noise roots over a wrapping tile. Points are emitted with a shrinking exclusion
 * radius (Poisson-disk dart throwing), so any prefix of the list is itself well distributed. LOD
 * levels use prefixes of the same list, which keeps every surviving blade exactly where it was.
 */
export function progressivePoisson(count: number, seed: number): Float32Array {
  const random = new Random(seed);
  const out = new Float32Array(count * 2);
  const n = 64;
  const cell = TILE / n;
  const grid: number[][] = Array.from({ length: n * n }, () => []);
  let radius = TILE * 0.32;
  let made = 0;
  let misses = 0;
  while (made < count) {
    const x = random.next() * TILE;
    const y = random.next() * TILE;
    const reach = Math.min(n >> 1, Math.ceil(radius / cell));
    const ci = Math.floor(x / cell);
    const cj = Math.floor(y / cell);
    let ok = true;
    for (let j = -reach; j <= reach && ok; j++) {
      for (let i = -reach; i <= reach && ok; i++) {
        for (const k of grid[((cj + j + n) % n) * n + ((ci + i + n) % n)]) {
          let dx = Math.abs(out[k * 2] - x);
          let dy = Math.abs(out[k * 2 + 1] - y);
          if (dx > TILE / 2) dx = TILE - dx;
          if (dy > TILE / 2) dy = TILE - dy;
          if (dx * dx + dy * dy < radius * radius) {
            ok = false;
            break;
          }
        }
      }
    }
    if (ok) {
      out[made * 2] = x;
      out[made * 2 + 1] = y;
      grid[cj * n + ci].push(made++);
      misses = 0;
    } else if (++misses > 24) {
      radius *= 0.93;
      misses = 0;
    }
  }
  return out;
}

/** Merged tile of individual blades. Curvature, taper and wind are resolved in the vertex shader. */
export function buildGrassTile(roots: Float32Array, count: number, total: number, segments: number, seed: number): THREE.InstancedBufferGeometry {
  const random = new Random(seed);
  const rows = segments + 1;
  const perBlade = segments * 2 + 1;
  const position = new Float32Array(count * perBlade * 3);
  const blade = new Float32Array(count * perBlade * 4);
  const index = new (count * perBlade > 65535 ? Uint32Array : Uint16Array)(count * (segments * 2 - 1) * 3);
  let v = 0;
  let q = 0;
  for (let b = 0; b < count; b++) {
    const r1 = random.next();
    const r2 = random.next();
    const r3 = random.next();
    const first = v;
    for (let s = 0; s < rows; s++) {
      const t = s / segments;
      for (const side of s === segments ? [1] : [-1, 1]) {
        position[v * 3] = roots[b * 2];
        position[v * 3 + 1] = t;
        position[v * 3 + 2] = roots[b * 2 + 1];
        blade[v * 4] = b / total;
        blade[v * 4 + 1] = r1;
        blade[v * 4 + 2] = r2;
        // The sign carries the blade side, the magnitude a random value.
        blade[v * 4 + 3] = side * (0.25 + r3 * 0.75);
        v++;
      }
    }
    for (let s = 0; s < segments - 1; s++) {
      const a = first + s * 2;
      index[q++] = a;
      index[q++] = a + 1;
      index[q++] = a + 2;
      index[q++] = a + 1;
      index[q++] = a + 3;
      index[q++] = a + 2;
    }
    const a = first + (segments - 1) * 2;
    index[q++] = a;
    index[q++] = a + 1;
    index[q++] = a + 2;
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(position, 3));
  // Placeholder normals keep the stock lighting path enabled; the shader derives the real ones.
  const up = new Int8Array(count * perBlade * 4);
  for (let i = 1; i < up.length; i += 4) up[i] = 127;
  g.setAttribute("normal", new THREE.BufferAttribute(up, 4, true));
  g.setAttribute("aBlade", new THREE.BufferAttribute(blade, 4));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}
