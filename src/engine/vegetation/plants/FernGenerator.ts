import { type MeshBuilder, PROFILE, type V3, type Wind, add, addLeaf, addTube, cross, mad, mix3, mul, norm, rotate } from "../../core/MeshBuilder";
import { lerp } from "../../core/Noise";
import type { Random } from "../../core/Random";

/** Tapered pinna: broad at the rachis, pointed at the tip. The shader cuts the lobed margin. */
const pinna = (t: number) => Math.pow(1 - t, 0.72);

/** Shuttlecock of arching bipinnate fronds, including a few half-unrolled young ones. */
export function buildFern(b: MeshBuilder, random: Random, detail: number, options: { fronds: number; length: number; color: V3; upright: number }) {
  const count = Math.round(options.fronds * (detail ? 0.8 : 1));
  for (let f = 0; f < count; f++) {
    const age = f / count;
    const a = f * 2.399 + random.spread(0.35);
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    const length = options.length * random.range(0.72, 1.1) * (age > 0.85 ? 0.55 : 1);
    const pitch = lerp(0.75, 1.2, random.next()) * options.upright + (age > 0.85 ? 0.35 : 0);
    let dir = norm(add(mul(out, Math.cos(pitch)), [0, Math.sin(pitch), 0]));
    const side = norm(cross(dir, [0, 1, 0]));
    dir = rotate(dir, side, random.spread(0.1));
    const segs = detail ? 5 : 9;
    const bend = random.range(0.9, 1.65);
    let p: V3 = mul(out, 0.02);
    const spine: { p: V3; dir: V3; up: V3 }[] = [];
    const phase = random.next();
    const twist = random.spread(0.25);
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      spine.push({ p, dir, up: norm(rotate(cross(side, dir), dir, twist * t)) });
      dir = rotate(dir, side, (-bend / segs) * (0.35 + t * 1.3));
      p = mad(p, dir, length / segs);
    }
    const tone = random.range(0.78, 1.22);
    const yellow = random.range(0, 0.25);
    const base: V3 = [options.color[0] * tone * (1 + yellow), options.color[1] * tone, options.color[2] * tone * (1 - yellow)];
    addTube(
      b,
      spine.map((q, i) => ({ p: q.p, r: lerp(0.0055, 0.0012, i / segs), wind: [q.p[1] / options.length, i / segs, phase, 0] as Wind, ao: lerp(0.35, 0.95, i / segs) })),
      { sides: 3, color: [0.1, 0.105, 0.03], kind: 0 },
    );
    const pairs = detail ? 11 : 22;
    for (let i = 0; i < pairs; i++) {
      const t = lerp(0.13, 0.985, i / (pairs - 1));
      const g = t * segs;
      const j = Math.min(segs - 1, Math.floor(g));
      const at = mix3(spine[j].p, spine[j + 1].p, g - j);
      const { dir: along, up } = spine[j];
      const right = cross(along, up);
      const size = length * 0.27 * Math.pow(Math.sin(Math.PI * Math.pow(0.06 + t * 0.92, 0.62)), 0.85) + 0.008;
      const wind: Wind = [at[1] / options.length, t, phase, 0.12];
      for (const s of [-1, 1]) {
        addLeaf(b, {
          base: at,
          dir: norm(add(add(mul(right, s), mul(along, 0.28 + t * 0.35)), mul(up, 0.1 + random.spread(0.08)))),
          normal: up,
          length: size,
          width: (length / pairs) * (detail ? 1.18 : 1.12),
          profile: pinna,
          segments: detail ? 1 : 2,
          curl: 0.45 + random.spread(0.2),
          cup: 0.1,
          color: base,
          tip: [base[0] * 1.3, base[1] * 1.22, base[2]],
          kind: 0.75,
          wind,
          flutter: 0.3,
          ao: lerp(0.38, 0.92, t),
          aoTip: lerp(0.6, 1, t),
          rand: random.next(),
        });
      }
    }
  }
}

/** Large-leaved tropical understory plant with long petioles and drooping, veined blades. */
export function buildLargeLeaf(b: MeshBuilder, random: Random, detail: number, options: { leaves: number; size: number; color: V3; slender: number }) {
  for (let k = 0; k < options.leaves; k++) {
    const a = k * 2.399 + random.spread(0.4);
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    const height = options.size * random.range(0.6, 1.25);
    const phase = random.next();
    const reach = height * random.range(0.35, 0.75);
    const mid: V3 = [out[0] * reach * 0.35, height * 0.62, out[2] * reach * 0.35];
    const end: V3 = [out[0] * reach, height, out[2] * reach];
    addTube(
      b,
      [
        { p: mul(out, 0.03), r: 0.014 * options.size, wind: [0, 0, phase, 0], ao: 0.4 },
        { p: mid, r: 0.011 * options.size, wind: [0.45, 0.3, phase, 0], ao: 0.7 },
        { p: end, r: 0.007 * options.size, wind: [0.85, 0.7, phase, 0], ao: 0.9 },
      ],
      { sides: detail ? 3 : 5, color: [0.09, 0.12, 0.035], kind: 0 },
    );
    const g = random.range(0.75, 1.25);
    const length = options.size * random.range(0.6, 0.95);
    addLeaf(b, {
      base: mad(end, out, -length * 0.08),
      dir: norm([out[0], random.range(-0.1, 0.45), out[2]]),
      normal: [0, 1, 0],
      length,
      width: length * options.slender,
      profile: PROFILE.broad,
      segments: detail ? 3 : 8,
      curl: random.range(0.7, 1.4),
      cup: 0.22,
      color: [options.color[0] * g, options.color[1] * g, options.color[2] * g],
      kind: 0.25,
      wind: [0.85, 0.7, phase, 0],
      flutter: 0.6,
      ao: 0.85,
      aoTip: 1,
      rand: random.next(),
    });
  }
}
