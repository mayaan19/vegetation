import { type MeshBuilder, PROFILE, type TubePoint, type V3, type Wind, add, addLeaf, addTube, cross, mad, mix3, mul, norm, perp, rotate } from "../../core/MeshBuilder";
import { lerp } from "../../core/Noise";
import type { Random } from "../../core/Random";

export type FlowerHead = "daisy" | "cup" | "five" | "spire" | "bell" | "umbel" | "ragged";

export interface FlowerOptions {
  head: FlowerHead;
  stems: [number, number];
  height: number;
  headSize: number;
  petals: number;
  /** Several pigments give natural drift between neighbouring individuals. */
  colors: V3[];
  center: V3;
  foliage: V3;
  basal: number;
  stemLeaves: number;
  spread: number;
}

/** Petals follow a phyllotactic ring and open around the receptacle axis. */
function petalRing(b: MeshBuilder, random: Random, c: V3, axis: V3, o: { n: number; length: number; width: number; open: number; curl: number; cup: number; color: V3; base: V3; wind: Wind; segments: number; profile?: (t: number) => number; offset?: number }) {
  const ref = perp(axis);
  for (let i = 0; i < o.n; i++) {
    const a = ((i + (o.offset ?? 0)) / o.n) * Math.PI * 2 + random.spread(0.12);
    const out = rotate(ref, axis, a);
    const open = o.open + random.spread(0.14);
    const g = random.range(0.88, 1.08);
    addLeaf(b, {
      base: mad(c, out, o.length * 0.08),
      dir: norm(add(mul(out, Math.cos(open)), mul(axis, Math.sin(open)))),
      normal: norm(add(mul(axis, Math.cos(open)), mul(out, -Math.sin(open)))),
      length: o.length * random.range(0.9, 1.08),
      width: o.width,
      profile: o.profile ?? PROFILE.petal,
      segments: o.segments,
      curl: o.curl,
      cup: o.cup,
      color: mul(o.base, g),
      tip: mul(o.color, g),
      kind: 0.5,
      wind: o.wind,
      flutter: 0.25,
      ao: 0.75,
      aoTip: 1,
      rand: random.next(),
    });
  }
}

/** Domed receptacle built from a shallow lathe. */
function dome(b: MeshBuilder, c: V3, axis: V3, radius: number, height: number, color: V3, wind: Wind, sides: number) {
  const ref = perp(axis);
  const rings = 2;
  let previous = -1;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const rr = radius * Math.cos(t * 1.45);
    const first = b.count;
    for (let s = 0; s <= sides; s++) {
      const out = rotate(ref, axis, (s / sides) * Math.PI * 2);
      b.vertex(add(mad(c, out, rr), mul(axis, height * Math.sin(t * 1.5))), norm(add(mul(out, 1 - t * 0.8), mul(axis, 0.35 + t))), s / sides, t, wind, [lerp(0.6, 1, t), 1, t, 0], color);
    }
    if (previous >= 0) for (let s = 0; s < sides; s++) b.quad(previous + s, previous + s + 1, first + s + 1, first + s);
    previous = first;
  }
}

export function buildFlower(b: MeshBuilder, random: Random, detail: number, o: FlowerOptions) {
  const stems = random.int(o.stems[0], o.stems[1]);
  const seg = detail ? 1 : 2;

  for (let k = 0; k < o.basal; k++) {
    const a = k * 2.399 + random.spread(0.5);
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    const g = random.range(0.75, 1.2);
    const length = o.height * random.range(0.28, 0.55);
    addLeaf(b, {
      base: mul(out, random.range(0, o.spread * 0.7)),
      dir: norm(add(out, [0, random.range(0.5, 1.7), 0])),
      normal: [0, 1, 0],
      length,
      width: length * 0.17,
      profile: PROFILE.lance,
      segments: detail ? 2 : 4,
      curl: random.range(0.5, 1.2),
      color: mul(o.foliage, g),
      kind: 0.25,
      wind: [0.1, 0, random.next(), 0],
      flutter: 0.4,
      sway: 0.3,
      ao: 0.4,
      aoTip: 0.95,
      rand: random.next(),
    });
  }

  for (let s = 0; s < stems; s++) {
    const a = random.range(0, 6.28);
    const rr = Math.sqrt(random.next()) * o.spread;
    const root: V3 = [Math.cos(a) * rr, -0.02, Math.sin(a) * rr];
    const height = o.height * random.range(0.68, 1.12);
    const lean: V3 = [random.spread(0.22), 0, random.spread(0.22)];
    const phase = random.next();
    const nod = o.head === "bell" ? 0.75 : random.range(0, 0.18);
    const curve: V3[] = [];
    const segs = detail ? 3 : 5;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      curve.push([root[0] + lean[0] * height * t * t + lean[0] * nod * t * t * t, root[1] + height * (t - nod * 0.16 * t * t * t), root[2] + lean[2] * height * t * t + lean[2] * nod * t * t * t]);
    }
    const thick = Math.max(0.0016, o.height * 0.0042);
    const path: TubePoint[] = curve.map((p, i) => ({ p, r: thick * (1 - (i / segs) * 0.45), wind: [i / segs, 0.2 * (i / segs), phase, 0], ao: lerp(0.35, 1, i / segs) }));
    addTube(b, path, { sides: 3, color: mul(o.foliage, 1.1), kind: 0 });

    const point = (t: number): V3 => {
      const g = Math.min(segs - 1e-4, t * segs);
      const i = Math.floor(g);
      return mix3(curve[i], curve[i + 1], g - i);
    };
    const leaves = detail ? Math.ceil(o.stemLeaves / 2) : o.stemLeaves;
    for (let k = 0; k < leaves; k++) {
      const t = lerp(0.1, 0.72, (k + random.next() * 0.6) / Math.max(1, leaves));
      const la = k * 2.399 + phase * 6;
      const g = random.range(0.8, 1.2);
      const length = o.height * 0.2 * (1.2 - t);
      addLeaf(b, {
        base: point(t),
        dir: norm([Math.cos(la), 0.75, Math.sin(la)]),
        normal: [0, 1, 0],
        length,
        width: length * 0.24,
        profile: PROFILE.lance,
        segments: seg + 1,
        curl: 0.9,
        color: mul(o.foliage, g),
        kind: 0.25,
        wind: [t, 0.2 * t, phase, 0],
        flutter: 0.4,
        ao: 0.6,
        aoTip: 1,
        rand: random.next(),
      });
    }

    const top = curve[segs];
    const axis = norm(add([lean[0] * 1.6 + random.spread(0.3), 1, lean[2] * 1.6 + random.spread(0.3)], [0, 0, 0]));
    const color = random.pick(o.colors);
    const wind: Wind = [1, 0.25, phase, 0.1];
    const size = o.headSize * random.range(0.82, 1.15);

    if (o.head === "daisy") {
      const n = Math.max(7, Math.round(o.petals * (detail ? 0.6 : random.range(0.85, 1.15))));
      petalRing(b, random, top, axis, { n, length: size, width: ((size * 6.28) / n) * (detail ? 0.9 : 0.72), open: random.range(-0.1, 0.35), curl: 0.3, cup: 0.12, color, base: mul(color, 0.85), wind, segments: seg, profile: PROFILE.strap });
      dome(b, mad(top, axis, size * 0.02), axis, size * 0.3, size * 0.15, o.center, wind, detail ? 5 : 8);
    } else if (o.head === "cup" || o.head === "five") {
      const cup = o.head === "cup";
      const open = cup ? random.range(0.35, 0.95) : random.range(0.15, 0.6);
      petalRing(b, random, top, axis, { n: o.petals, length: size, width: size * (cup ? 1.25 : 0.86), open, curl: cup ? -0.55 : -0.2, cup: 0.28, color, base: mix3(color, o.center, cup ? 0.55 : 0.2), wind, segments: detail ? 2 : 3 });
      dome(b, top, axis, size * 0.17, size * 0.22, o.center, wind, detail ? 4 : 7);
    } else if (o.head === "ragged") {
      const n = detail ? 7 : 11;
      petalRing(b, random, top, axis, { n, length: size, width: size * 0.42, open: 0.45, curl: 0.35, cup: 0.3, color, base: mul(color, 0.6), wind, segments: seg });
      petalRing(b, random, top, axis, { n: 6, length: size * 0.55, width: size * 0.26, open: 1.05, curl: 0.1, cup: 0.3, color: mul(color, 0.7), base: o.center, wind, segments: 1, offset: 0.5 });
      dome(b, mad(top, axis, -size * 0.4), axis, size * 0.22, size * 0.42, mul(o.foliage, 0.9), wind, detail ? 4 : 6);
    } else if (o.head === "spire") {
      const start = 0.52;
      const whorls = detail ? 7 : 13;
      for (let w = 0; w < whorls; w++) {
        const t = w / (whorls - 1);
        const c = point(lerp(start, 1, t));
        const n = detail ? 4 : 6;
        const tone = mix3(mul(color, 0.7), mul(color, 1.15), t);
        for (let i = 0; i < n; i++) {
          const la = (i / n) * 6.28 + w * 0.7 + random.spread(0.2);
          const l = size * lerp(1, 0.38, Math.pow(t, 1.4)) * random.range(0.8, 1.15);
          addLeaf(b, { base: c, dir: norm([Math.cos(la), 0.45 + t * 0.7, Math.sin(la)]), normal: [0, 1, 0], length: l, width: l * (detail ? 1 : 0.7), profile: PROFILE.petal, segments: 1 + (detail ? 0 : 1), curl: 0.5, cup: 0.4, color: mul(tone, 0.72), tip: tone, kind: 0.5, wind: [lerp(start, 1, t), 0.2, phase, 0.1], flutter: 0.2, ao: 0.6, aoTip: 1, rand: random.next() });
        }
      }
    } else if (o.head === "bell") {
      const bells = detail ? 5 : 8;
      const heading = Math.atan2(lean[2], lean[0]);
      for (let i = 0; i < bells; i++) {
        const t = lerp(0.56, 1, i / (bells - 1));
        const c = point(t);
        const la = heading + random.spread(0.9);
        const hang = norm([Math.cos(la) * 0.6, -0.85, Math.sin(la) * 0.6]);
        const l = size * lerp(1, 0.6, (t - 0.56) / 0.44);
        const hook = add(c, [Math.cos(la) * l * 0.5, -l * 0.05, Math.sin(la) * l * 0.5]);
        petalRing(b, random, hook, hang, { n: detail ? 3 : 5, length: l, width: l * (detail ? 0.85 : 0.52), open: 1.32, curl: 0.55, cup: 0.35, color, base: mul(color, 0.62), wind: [t, 0.3, phase, 0.15], segments: seg });
      }
    } else {
      // Compound umbel: rays carry flat platforms of minute florets.
      const rays = detail ? 7 : 13;
      const ref = perp(axis);
      for (let i = 0; i < rays; i++) {
        const la = i * 2.399;
        const reach = size * Math.sqrt((i + 0.5) / rays);
        const out = rotate(ref, axis, la);
        const c = add(mad(top, out, reach), mul(axis, size * 0.42 - reach * 0.2));
        addTube(b, [{ p: mad(top, axis, -size * 0.15), r: thick * 0.4, wind, ao: 0.8 }, { p: c, r: thick * 0.25, wind, ao: 0.9 }], { sides: 3, color: o.foliage, kind: 0 });
        petalRing(b, random, c, axis, { n: detail ? 3 : 6, length: size * 0.19, width: size * (detail ? 0.24 : 0.14), open: 0.25, curl: 0.2, cup: 0.1, color, base: mul(color, 0.8), wind, segments: 1, profile: (t) => (t < 0.5 ? 0.6 + t * 0.8 : 1.6 - t * 0.8) });
      }
    }
  }
}

export { cross };
