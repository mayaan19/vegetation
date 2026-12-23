/** Deterministic random generation. Every stochastic decision in the engine flows through this file. */

export function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function hashCombine(...values: number[]): number {
  let h = 0x9e3779b9;
  for (const v of values) {
    h ^= Math.imul((v | 0) + 0x7f4a7c15, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return h >>> 0;
}

/** Mulberry32 with a handful of distribution helpers. */
export class Random {
  private s: number;

  constructor(seed: number) {
    this.s = seed >>> 0;
    // Decorrelate neighbouring integer seeds.
    this.next();
    this.next();
  }

  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }

  /** Symmetric range around zero. */
  spread(a: number): number {
    return (this.next() * 2 - 1) * a;
  }

  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }

  /** Approximately gaussian, bounded to +-1. */
  bell(): number {
    return (this.next() + this.next() + this.next()) / 1.5 - 1;
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(list: readonly T[]): T {
    return list[Math.min(list.length - 1, Math.floor(this.next() * list.length))];
  }

  fork(salt: number): Random {
    return new Random(hashCombine(Math.floor(this.next() * 4294967295), salt));
  }
}
