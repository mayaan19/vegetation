import { type GeometryData, MeshBuilder, PROFILE, type TubePoint, type V3, type Wind, add, addLeaf, addTube, cross, dot, mad, mix3, mul, norm, sub } from "../../core/MeshBuilder";
import { Noise, clamp, lerp } from "../../core/Noise";
import type { Random } from "../../core/Random";

const STILL: Wind = [0, 0, 0, 0];

/** Tussock of arching blades with optional seed heads; also used for reeds and sedges. */
export function buildTussock(b: MeshBuilder, random: Random, detail: number, o: { blades: number; height: number; width: number; spread: number; droop: number; color: V3; tip: V3; heads: number; headColor: V3; headType: "plume" | "cattail" | "spike" }) {
  const blades = Math.round(o.blades * (detail ? 0.5 : 1));
  for (let i = 0; i < blades; i++) {
    const a = random.range(0, 6.28);
    const rr = Math.sqrt(random.next()) * o.spread;
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    const h = o.height * random.range(0.5, 1.05) * (1 - (rr / o.spread) * 0.25);
    const g = random.range(0.78, 1.22);
    addLeaf(b, {
      base: [out[0] * rr, -0.03, out[2] * rr],
      dir: norm(add(mul(out, random.range(0.08, 0.5)), [random.spread(0.12), 1, random.spread(0.12)])),
      normal: norm(add(mul(out, -1), [0, 0.35, 0])),
      length: h,
      width: o.width * random.range(0.7, 1.2) * (detail ? 1.7 : 1),
      profile: PROFILE.strap,
      segments: detail ? 3 : 5,
      curl: -o.droop * random.range(0.4, 1.4),
      cup: 0.3,
      color: mul(o.color, g),
      tip: mul(o.tip, g),
      kind: 0.25,
      wind: [0, 0, random.next(), 0],
      sway: Math.min(1, h / o.height),
      flutter: 0.35,
      ao: 0.25,
      aoTip: 1,
      rand: random.next(),
      shade: 0.5,
      shadeNormal: norm(add(mul(out, 0.5), [0, 1, 0])),
    });
  }
  const heads = Math.round(o.heads * (detail ? 0.6 : 1));
  for (let i = 0; i < heads; i++) {
    const a = random.range(0, 6.28);
    const rr = Math.sqrt(random.next()) * o.spread * 0.7;
    const h = o.height * random.range(0.95, 1.3);
    const lean = random.range(0.03, 0.2) * h;
    const phase = random.next();
    const at = (t: number): V3 => [Math.cos(a) * (rr + lean * t * t), h * t, Math.sin(a) * (rr + lean * t * t)];
    const w = (t: number): Wind => [t, 0.2 * t, phase, 0];
    addTube(b, [0, 0.4, 0.75, 1].map((t) => ({ p: at(t), r: lerp(0.0032, 0.0014, t), wind: w(t), ao: lerp(0.4, 1, t) })), { sides: 3, color: mix3(o.color, o.tip, 0.6), kind: 0 });
    if (o.headType === "cattail") {
      const path: TubePoint[] = [0.78, 0.785, 0.86, 0.93, 0.935].map((t, k) => ({ p: at(t), r: k === 0 || k === 4 ? 0.003 : 0.0125, wind: w(t), ao: 0.95 }));
      addTube(b, path, { sides: detail ? 4 : 7, color: o.headColor, kind: 1 });
    } else {
      const n = detail ? 8 : o.headType === "plume" ? 26 : 16;
      for (let k = 0; k < n; k++) {
        const t = lerp(o.headType === "plume" ? 0.66 : 0.78, 1, k / n);
        const la = k * 2.399;
        const l = h * (o.headType === "plume" ? 0.095 : 0.034) * lerp(1, 0.55, (t - 0.66) / 0.34) * (detail ? 1.4 : 1);
        addLeaf(b, { base: at(t), dir: norm([Math.cos(la) * 0.55, 1, Math.sin(la) * 0.55]), normal: [Math.cos(la), 0.2, Math.sin(la)], length: l, width: l * (o.headType === "plume" ? 0.16 : 0.42), profile: PROFILE.lance, segments: 2, curl: -0.7, color: mul(o.headColor, random.range(0.8, 1.15)), kind: 0.5, wind: w(t), flutter: 0.4, ao: 0.9, rand: random.next() });
      }
    }
  }
}

/** Low mats: clover trefoils, creeping runners, plantain rosettes and leafy herbs. */
export function buildCover(b: MeshBuilder, random: Random, detail: number, o: { form: "trefoil" | "creeper" | "rosette" | "herb" | "seedling"; color: V3; size: number; count: number; spread: number }) {
  const count = Math.round(o.count * (detail ? 0.55 : 1));
  const big = detail ? 1.35 : 1;
  const leafAt = (base: V3, dir: V3, length: number, width: number, wind: Wind, ao: number, profile = PROFILE.oval, curl = 0.5) => {
    const g = random.range(0.76, 1.24);
    addLeaf(b, { base, dir, normal: [random.spread(0.2), 1, random.spread(0.2)], length, width, profile, segments: detail ? 2 : 3, curl, cup: 0.16, color: mul(o.color, g), tip: mul(o.color, g * 1.12), kind: 0.25, wind, flutter: 0.35, ao, aoTip: Math.min(1, ao + 0.15), rand: random.next() });
  };
  if (o.form === "trefoil") {
    for (let i = 0; i < count; i++) {
      const a = random.range(0, 6.28);
      const rr = Math.sqrt(random.next()) * o.spread;
      const h = o.size * random.range(0.5, 1.4);
      const c: V3 = [Math.cos(a) * rr, h, Math.sin(a) * rr];
      const wind: Wind = [0.12, 0, random.next(), 0];
      if (!detail) addTube(b, [{ p: [c[0], -0.01, c[2]], r: 0.0014, wind: STILL, ao: 0.4 }, { p: c, r: 0.001, wind, ao: 0.8 }], { sides: 3, color: mul(o.color, 1.2), kind: 0 });
      const t0 = random.range(0, 6.28);
      for (let k = 0; k < 3; k++) {
        const la = t0 + (k / 3) * 6.28;
        leafAt(c, norm([Math.cos(la), 0.24, Math.sin(la)]), o.size * 0.55 * big, o.size * 0.5 * big, wind, lerp(0.55, 1, clamp(h / o.size - 0.4)), PROFILE.petal, 0.25);
      }
    }
  } else if (o.form === "creeper") {
    const runners = 6;
    for (let r = 0; r < runners; r++) {
      let a = (r / runners) * 6.28 + random.spread(0.5);
      let p: V3 = [0, 0.02, 0];
      const path: TubePoint[] = [{ p, r: 0.003, wind: STILL, ao: 0.6 }];
      const steps = Math.round(count / runners);
      for (let i = 0; i < steps; i++) {
        a += random.spread(0.5);
        p = add(p, [(Math.cos(a) * o.spread) / steps, random.spread(0.008), (Math.sin(a) * o.spread) / steps]);
        p[1] = clamp(p[1], 0.008, 0.05);
        path.push({ p, r: 0.0022, wind: STILL, ao: 0.6 });
        for (const s of [-1, 1]) {
          leafAt(p, norm([Math.cos(a + s * 1.2), random.range(0.25, 0.9), Math.sin(a + s * 1.2)]), o.size * random.range(0.8, 1.2) * big, o.size * 0.58 * big, [0.05, 0, random.next(), 0], random.range(0.6, 1), PROFILE.oval, 0.6);
        }
      }
      if (!detail) addTube(b, path, { sides: 3, color: [0.1, 0.085, 0.045], kind: 0 });
    }
  } else if (o.form === "rosette") {
    for (let i = 0; i < count; i++) {
      const a = i * 2.399 + random.spread(0.3);
      const l = o.size * random.range(0.65, 1.15);
      leafAt([Math.cos(a) * 0.015, 0, Math.sin(a) * 0.015], norm([Math.cos(a), random.range(0.25, 1.1), Math.sin(a)]), l, l * 0.4, [0.1, 0, random.next(), 0], 0.6, PROFILE.oval, random.range(0.6, 1.3));
    }
  } else {
    const stems = o.form === "herb" ? Math.max(3, Math.round(count / 12)) : 1;
    for (let s = 0; s < stems; s++) {
      const a = random.range(0, 6.28);
      const rr = Math.sqrt(random.next()) * o.spread;
      const h = o.size * random.range(0.65, 1.15);
      const lean: V3 = [random.spread(0.16), 0, random.spread(0.16)];
      const phase = random.next();
      const at = (t: number): V3 => [Math.cos(a) * rr + lean[0] * h * t * t, h * t, Math.sin(a) * rr + lean[2] * h * t * t];
      addTube(b, [0, 0.35, 0.7, 1].map((t) => ({ p: at(t), r: lerp(0.0042, 0.0015, t) * Math.max(0.6, o.size), wind: [t, 0.1 * t, phase, 0] as Wind, ao: lerp(0.35, 1, t) })), { sides: 3, color: mul(o.color, 1.15), kind: 0 });
      const nodes = detail ? 5 : 8;
      for (let k = 0; k < nodes; k++) {
        const t = lerp(0.16, 1, k / (nodes - 1));
        const l = o.size * 0.24 * Math.sin(Math.PI * (0.25 + t * 0.6)) * big;
        for (const sgn of [0, 1]) {
          const la = k * 1.571 + sgn * Math.PI + phase * 6;
          leafAt(at(t), norm([Math.cos(la), 0.42 + t * 0.5, Math.sin(la)]), l, l * 0.48, [t, 0.15, phase, 0], lerp(0.5, 1, t), PROFILE.lance, 0.95);
        }
      }
    }
  }
}

/** Moss as a colony of small lumpy cushions rather than one smooth disc. */
export function buildMoss(b: MeshBuilder, random: Random, detail: number) {
  const noise = new Noise(Math.floor(random.next() * 1e9));
  const cushions = detail ? 7 : 11;
  const rings = detail ? 2 : 4;
  const sides = detail ? 7 : 11;
  for (let k = 0; k < cushions; k++) {
    const turn = k * 2.399 + random.spread(0.5);
    const reach = k === 0 ? 0 : Math.sqrt(k / cushions) * 0.4;
    const cx = Math.cos(turn) * reach;
    const cz = Math.sin(turn) * reach;
    const radius = random.range(0.07, 0.17) * (1 - reach * 0.6);
    const tone = random.range(0.7, 1.25);
    let previous = -1;
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      const first = b.count;
      for (let s = 0; s <= sides; s++) {
        const a = ((s % sides) / sides) * Math.PI * 2;
        const c = Math.cos(a);
        const z = Math.sin(a);
        const rr = Math.sin(t * 1.571) * radius * (1 + noise.noise3(c * 1.8 + k, z * 1.8, 1) * 0.4);
        const lump = noise.noise3((cx + c * rr) * 38, (cz + z * rr) * 38, 4) * radius * 0.16;
        const y = Math.cos(t * 1.571) * radius * 0.5 + lump - t * t * 0.02;
        const n = norm([c * t * 1.2 + noise.noise3(c * rr * 70, z * rr * 70, 2) * 0.5, 1, z * t * 1.2 + noise.noise3(c * rr * 70, z * rr * 70, 6) * 0.5]);
        const g = tone * (0.85 + (lump / radius) * 1.5) * (1 - t * 0.35);
        b.vertex([cx + c * rr, y, cz + z * rr], n, c * rr * 4, z * rr * 4, STILL, [lerp(1, 0.45, t), 1, 1, random.next()], [0.062 * g, 0.092 * g, 0.018 * g]);
      }
      if (previous >= 0) for (let s = 0; s < sides; s++) b.quad(previous + s, previous + s + 1, first + s + 1, first + s);
      previous = first;
    }
  }
}

export function buildMushrooms(b: MeshBuilder, random: Random, detail: number, o: { cap: V3; stem: V3; size: number; flat: number }) {
  const n = random.int(3, 6);
  const sides = detail ? 6 : 12;
  for (let m = 0; m < n; m++) {
    const a = random.range(0, 6.28);
    const rr = m === 0 ? 0 : random.range(0.04, 0.16);
    const h = o.size * random.range(0.45, 1.1);
    const cap = o.size * random.range(0.35, 0.62);
    const root: V3 = [Math.cos(a) * rr, -0.015, Math.sin(a) * rr];
    const top: V3 = [root[0] + random.spread(0.02), h, root[2] + random.spread(0.02)];
    addTube(b, [{ p: root, r: h * 0.13, wind: STILL, ao: 0.5 }, { p: mix3(root, top, 0.5), r: h * 0.08, wind: STILL, ao: 0.8 }, { p: top, r: h * 0.085, wind: STILL, ao: 0.6 }], { sides: detail ? 4 : 7, color: o.stem, kind: 1 });
    // Lathed cap with a rolled margin and shaded gills.
    const profile: [number, number, number][] = [[0, 1, 1], [0.35, 0.93, 1], [0.68, 0.7, 0.95], [0.92, 0.32, 0.9], [1, 0.02, 0.75], [0.9, -0.06, 0.45], [0.15, 0.12, 0.3]];
    let previous = -1;
    profile.forEach(([pr, py, ao], r) => {
      const first = b.count;
      for (let s = 0; s <= sides; s++) {
        const t = (s / sides) * Math.PI * 2;
        const under = r > 4;
        const g = under ? 1 : 1 - pr * 0.18;
        b.vertex([top[0] + Math.cos(t) * pr * cap, top[1] + py * cap * o.flat, top[2] + Math.sin(t) * pr * cap], under ? [0, -1, 0] : norm([Math.cos(t) * pr, 0.4 + py * 0.8, Math.sin(t) * pr]), s / sides, r, STILL, [ao, 1, 0, 0], under ? mul(o.stem, 0.8) : mul(o.cap, g));
      }
      if (previous >= 0) for (let s = 0; s < sides; s++) b.quad(previous + s, first + s, first + s + 1, previous + s + 1);
      previous = first;
    });
  }
}

/** Curled dry leaves, needles and twig fragments scattered over a square metre. */
export function buildLitter(b: MeshBuilder, random: Random, detail: number, o: { colors: V3[]; leaves: number; twigs: number; size: number }) {
  const count = Math.round(o.leaves * (detail ? 0.5 : 1));
  for (let i = 0; i < count; i++) {
    const a = random.range(0, 6.28);
    const rr = Math.sqrt(random.next()) * 0.72;
    const heading = random.range(0, 6.28);
    const color = mul(random.pick(o.colors), random.range(0.7, 1.2));
    const l = o.size * random.range(0.7, 1.25) * (detail ? 1.3 : 1);
    addLeaf(b, { base: [Math.cos(a) * rr, 0.006 + random.next() * 0.018, Math.sin(a) * rr], dir: norm([Math.cos(heading), random.range(0, 0.35), Math.sin(heading)]), normal: norm([random.spread(0.45), 1, random.spread(0.45)]), length: l, width: l * 0.58, profile: PROFILE.oval, segments: detail ? 2 : 3, curl: random.range(-0.4, 1.1), cup: random.range(0.05, 0.4), color, kind: 0.25, wind: STILL, flutter: 0, ao: 0.8, rand: random.next() });
  }
  for (let i = 0; i < (detail ? Math.ceil(o.twigs / 3) : o.twigs); i++) {
    const a = random.range(0, 6.28);
    const rr = Math.sqrt(random.next()) * 0.7;
    const h = random.range(0, 6.28);
    const l = random.range(0.09, 0.32);
    const p: V3 = [Math.cos(a) * rr, 0.012, Math.sin(a) * rr];
    const m: V3 = add(p, [Math.cos(h) * l * 0.5, 0.012, Math.sin(h) * l * 0.5]);
    addTube(b, [{ p, r: 0.0045, wind: STILL, ao: 0.75 }, { p: m, r: 0.0036, wind: STILL, ao: 0.9 }, { p: add(m, [Math.cos(h + 0.4) * l * 0.5, -0.006, Math.sin(h + 0.4) * l * 0.5]), r: 0.002, wind: STILL, ao: 0.8 }], { sides: 3, color: [0.115, 0.082, 0.055], kind: 0 });
  }
}

/** Pine cones with phyllotactic scales. */
export function buildCones(b: MeshBuilder, random: Random, detail: number) {
  const n = random.int(2, 4);
  for (let c = 0; c < n; c++) {
    const center: V3 = [random.spread(0.28), 0.026, random.spread(0.28)];
    const h = random.range(0, 6.28);
    const axis = norm([Math.cos(h), random.range(0, 0.25), Math.sin(h)]);
    const u = norm(cross(axis, [0, 1, 0]));
    const v = cross(u, axis);
    const scales = detail ? 22 : 56;
    for (let i = 0; i < scales; i++) {
      const t = i / scales;
      const a = i * 2.399;
      const out = add(mul(u, Math.cos(a)), mul(v, Math.sin(a)));
      const r = 0.021 * Math.pow(Math.sin(Math.PI * (0.14 + t * 0.8)), 0.8);
      const g = random.range(0.75, 1.2);
      addLeaf(b, { base: add(center, add(mul(axis, (t - 0.5) * 0.075), mul(out, r * 0.45))), dir: norm(add(out, mul(axis, 0.75))), normal: norm(sub(axis, mul(out, 0.6))), length: 0.02, width: 0.018 * (detail ? 1.6 : 1), profile: PROFILE.petal, segments: 1, curl: -0.4, color: [0.12 * g, 0.075 * g, 0.042 * g], tip: [0.2 * g, 0.135 * g, 0.08 * g], kind: 1, wind: STILL, flutter: 0, ao: 0.55, aoTip: 1 });
    }
  }
}

/** Fallen limb, log or stump. Uses the bark material, so vertices carry bark data. */
export function buildDeadwood(random: Random, detail: number, form: "branch" | "log" | "stump"): GeometryData {
  const b = new MeshBuilder();
  const noise = new Noise(Math.floor(random.next() * 1e9));
  const pt = (p: V3, r: number, ao = 0.8): TubePoint => ({ p, r, wind: STILL, ao });
  if (form === "stump") {
    const r = 0.3;
    const h = random.range(0.3, 0.62);
    const path = [-0.3, 0, 0.1, 0.22, h, h + 0.01].map((y, i) => pt([0, y, 0], i === 5 ? r * 0.15 : r, lerp(0.5, 1, clamp(y / h))));
    const lobes = random.int(4, 6);
    addTube(b, path, { sides: detail ? 9 : 20, texture: 0.7, shape: (a, i) => 1 + 0.85 * Math.exp(-Math.max(0, path[i].p[1]) / 0.13) * Math.pow(0.5 + 0.5 * Math.cos(a * lobes), 1.4) + noise.noise3(Math.cos(a) * 2.5, i * 0.6, Math.sin(a) * 2.5) * 0.14 });
    return b.finish();
  }
  const log = form === "log";
  const length = log ? random.range(3.2, 6) : random.range(1.2, 2.6);
  const r = log ? random.range(0.16, 0.27) : random.range(0.022, 0.042);
  const segs = detail ? 5 : 10;
  const path: TubePoint[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const bend = log ? 0.12 : 0.24;
    path.push(pt([(t - 0.5) * length, r * 0.62 + noise.noise3(t * 3, 2, 1) * bend * 0.35 * (log ? 0.2 : 1), noise.noise3(t * 2.5, 7, 3) * bend * (log ? 1 : 1.6)], r * lerp(1, log ? 0.72 : 0.3, t), 0.85));
  }
  if (log) {
    path.unshift(pt(mad(path[0].p, [1, 0, 0], 0.015), r * 0.1, 0.5));
    path.push(pt(mad(path[path.length - 1].p, [-1, 0, 0], 0.01), r * 0.08, 0.5));
  }
  addTube(b, path, { sides: log ? (detail ? 7 : 14) : detail ? 4 : 7, texture: 0.6, shape: (a, i) => 1 + noise.noise3(Math.cos(a) * 1.8, i * 0.5, Math.sin(a) * 1.8) * 0.13, cap: !log });
  const limbs = log ? random.int(2, 4) : random.int(4, 7);
  for (let i = 0; i < limbs; i++) {
    const t = random.range(0.3, 0.9);
    const at = path[Math.round(t * (path.length - 1))];
    const a = random.range(0.2, 2.9);
    const dir = norm([random.range(0.4, 1), Math.sin(a) * 0.55, Math.cos(a)]);
    const l = log ? random.range(0.2, 0.7) : length * random.range(0.14, 0.38);
    const q = mad(at.p, dir, l * 0.55);
    addTube(b, [pt(at.p, at.r * 0.5), pt(q, at.r * 0.32), pt(add(mad(q, dir, l * 0.45), [0.06, -0.03, random.spread(0.1)]), at.r * (log ? 0.2 : 0.1))], { sides: detail ? 3 : 5, texture: 0.5, cap: true });
  }
  return b.finish();
}

/** Fractured stones: a displaced icosphere clipped by random cleavage planes. */
export function buildRock(random: Random, detail: number, form: "boulder" | "stone" | "pebbles"): GeometryData {
  const b = new MeshBuilder();
  const noise = new Noise(Math.floor(random.next() * 1e9));
  const pieces = form === "pebbles" ? 11 : 1;
  const levels = form === "boulder" ? (detail ? 2 : 4) : form === "stone" ? (detail ? 1 : 3) : detail ? 0 : 1;
  const sphere = icosphere(levels);
  for (let piece = 0; piece < pieces; piece++) {
    const size = form === "pebbles" ? random.range(0.025, 0.085) : 0.5;
    const a = random.range(0, 6.28);
    const rr = form === "pebbles" ? Math.sqrt(random.next()) * 0.55 : 0;
    const center: V3 = [Math.cos(a) * rr, form === "pebbles" ? size * 0.2 : 0.12, Math.sin(a) * rr];
    const scale: V3 = [random.range(0.85, 1.3), random.range(0.5, 0.85), random.range(0.8, 1.2)];
    const planes: [V3, number][] = [];
    const cuts = form === "pebbles" ? 2 : 11;
    for (let i = 0; i < cuts; i++) planes.push([norm([random.spread(1), random.spread(0.8) + 0.1, random.spread(1)]), random.range(0.66, 0.94)]);
    const points: V3[] = sphere.points.map((q) => {
      let p: V3 = q;
      const f = 1 + noise.noise3(q[0] * 1.6 + piece, q[1] * 1.6, q[2] * 1.6) * 0.16;
      p = mul(p, f);
      for (const [n, off] of planes) {
        const h = dot(p, n) - off;
        if (h > 0) p = mad(p, n, -h * 0.94);
      }
      if (form !== "pebbles") p = mul(p, 1 + noise.noise3(q[0] * 5, q[1] * 5, q[2] * 5) * 0.035 + noise.noise3(q[0] * 11, q[1] * 11, q[2] * 11) * 0.014);
      return add(center, [p[0] * scale[0] * size, p[1] * scale[1] * size, p[2] * scale[2] * size]);
    });
    const normals: V3[] = points.map(() => [0, 0, 0]);
    for (const [i, j, k] of sphere.faces) {
      const n = cross(sub(points[j], points[i]), sub(points[k], points[i]));
      for (const v of [i, j, k]) normals[v] = add(normals[v], n);
    }
    const first = b.count;
    const rand = random.next();
    points.forEach((p, i) => b.vertex(p, norm(normals[i]), 0, 0, STILL, [clamp(0.35 + (p[1] / size) * 0.9, 0.3, 1), clamp(p[1] / 4), 0, rand]));
    for (const [i, j, k] of sphere.faces) b.tri(first + i, first + j, first + k);
  }
  return b.finish();
}

function icosphere(levels: number): { points: V3[]; faces: V3[] } {
  const g = (1 + Math.sqrt(5)) / 2;
  const points: V3[] = ([[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]] as V3[]).map(norm);
  let faces: V3[] = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let l = 0; l < levels; l++) {
    const cache = new Map<number, number>();
    const mid = (a: number, b: number) => {
      const key = Math.min(a, b) * 100003 + Math.max(a, b);
      let id = cache.get(key);
      if (id === undefined) {
        id = points.length;
        points.push(norm(add(points[a], points[b])));
        cache.set(key, id);
      }
      return id;
    };
    faces = faces.flatMap(([a, b, c]) => {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]] as V3[];
    });
  }
  return { points, faces };
}
