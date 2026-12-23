import * as THREE from "three";
import { Random, hashString } from "../../core/Random";
import type { BakeStage } from "../../rendering/BakeStage";
import { ATLAS_COLS, ATLAS_ROWS, SPRAY_CELLS } from "../trees/TreeGenerator";
import { type LeafType, leafHalfWidth, palmateRadius } from "./LeafLibrary";

export interface LeafAtlas {
  /** rgb: pigment detail (sqrt encoded), a: coverage */
  color: THREE.Texture;
  /** rg: normal, b: leaf mask, a: thickness */
  normal: THREE.Texture;
  dispose(): void;
}

/** Collects real leaf geometry in card space before it is rasterised into the atlas. */
class SprayGeometry {
  position: number[] = [];
  normal: number[] = [];
  uv: number[] = [];
  info: number[] = [];
  index: number[] = [];
  cellX = 0;
  cellY = 0;

  private vertex(x: number, y: number, z: number, nx: number, ny: number, u: number, v: number, kind: number, rand: number) {
    const cx = Math.max(-0.485, Math.min(0.485, x));
    const cy = Math.max(0.0, Math.min(0.992, y));
    this.position.push(this.cellX + cx + 0.5, this.cellY + cy, z);
    this.normal.push(nx, ny);
    this.uv.push(u, v);
    this.info.push(kind, rand);
    return this.position.length / 3 - 1;
  }

  twig(points: [number, number][], r0: number, r1: number, z: number) {
    let previous = -1;
    for (let i = 0; i < points.length; i++) {
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(points.length - 1, i + 1)];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      const r = r0 + ((r1 - r0) * i) / (points.length - 1);
      const nx = -dy / l;
      const ny = dx / l;
      const id = this.vertex(points[i][0] + nx * r, points[i][1] + ny * r, z, nx * 0.8, ny * 0.8, -1, i, 0, 0.5);
      this.vertex(points[i][0] - nx * r, points[i][1] - ny * r, z, -nx * 0.8, -ny * 0.8, 1, i, 0, 0.5);
      if (previous >= 0) this.index.push(previous, previous + 1, id, previous + 1, id + 1, id);
      previous = id;
    }
  }

  /** Leaf blade with cupping expressed through its normals and foreshortening. */
  leaf(type: LeafType, x: number, y: number, angle: number, length: number, z: number, random: Random, roll = 0.5) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const rand = random.next();
    const squash = 1 - random.next() * roll;
    const tilt = random.spread(0.5);
    const place = (u: number, t: number, nu: number, nv: number, uu: number) => {
      const bend = (t - 0.4) * 0.6;
      const lx = u * squash;
      return this.vertex(x + c * lx + s * t * length, y - s * lx + c * t * length, z + t * 0.01, c * (nu + tilt) + s * (nv + bend), -s * (nu + tilt) + c * (nv + bend), uu, t, 1, rand);
    };
    if (type.shape === "palmate") {
      const steps = 72;
      const reach = length * 0.62;
      const center = this.vertex(x + s * length * 0.3, y + c * length * 0.3, z + 0.004, 0, 0, 0, 0.35, 1, rand);
      let previous = -1;
      for (let i = 0; i <= steps; i++) {
        const a = -Math.PI + (i / steps) * Math.PI * 2;
        const r = palmateRadius(a) * reach;
        const px = Math.sin(a) * r;
        const py = Math.cos(a) * r + length * 0.3;
        const id = this.vertex(x + c * px * squash + s * py, y - s * px * squash + c * py, z, c * Math.sin(a) * 0.4 + tilt * c, -s * Math.sin(a) * 0.4 + Math.cos(a) * 0.3, (px / reach) * 1.2, 0.35 + (py - length * 0.3) / length, 1, rand);
        if (previous >= 0) this.index.push(center, previous, id);
        previous = id;
      }
      this.twig([[x, y], [x + s * length * 0.3, y + c * length * 0.3]], 0.0028, 0.0022, z + 0.002);
      return;
    }
    const segments = type.shape === "needle" || type.shape === "scale" ? 2 : type.shape === "lobed" ? 26 : type.teeth ? 30 : 12;
    const half = (type.aspect * length) / 2;
    const petiole = type.shape === "needle" || type.shape === "scale" || type.arrangement === "frond" ? 0 : 0.1;
    if (petiole) this.twig([[x, y], [x + s * length * petiole, y + c * length * petiole]], 0.0026, 0.002, z);
    let previous = -1;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const w = Math.max(0, leafHalfWidth(type, t)) * half;
      const tt = petiole + t * (1 - petiole);
      const wobble = 1 + random.spread(0.04);
      const id = place(-w * wobble, tt, -0.42, 0, -1);
      place(0, tt, 0, 0, 0);
      place(w * wobble, tt, 0.42, 0, 1);
      if (previous >= 0) {
        for (const o of [0, 1]) this.index.push(previous + o, previous + o + 1, id + o + 1, previous + o, id + o + 1, id + o);
      }
      previous = id;
    }
  }

  blossom(type: LeafType, x: number, y: number, z: number, random: Random) {
    const b = type.blossom!;
    const size = b.size * random.range(0.75, 1.2);
    const rand = random.next();
    const turn = random.range(0, 6.28);
    const squash = random.range(0.65, 1);
    for (let p = 0; p < 5; p++) {
      const a = turn + (p / 5) * 6.283;
      const c = this.vertex(x, y, z, 0, 0, 0, 0, 2, rand);
      let previous = -1;
      for (let i = 0; i <= 6; i++) {
        const t = -0.62 + (i / 6) * 1.24;
        const r = size * (0.86 + 0.16 * Math.cos(t * 3));
        const id = this.vertex(x + Math.cos(a + t) * r, y + Math.sin(a + t) * r * squash, z + 0.002, Math.cos(a + t) * 0.5, Math.sin(a + t) * 0.5, 1, 1, 2, rand);
        if (previous >= 0) this.index.push(c, previous, id);
        previous = id;
      }
    }
    const c = this.vertex(x, y, z + 0.004, 0, 0, 0, 0, 3, rand);
    let previous = -1;
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * 6.283;
      const id = this.vertex(x + Math.cos(a) * size * 0.24, y + Math.sin(a) * size * 0.24, z + 0.004, 0, 0, 1, 1, 3, rand);
      if (previous >= 0) this.index.push(c, previous, id);
      previous = id;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("aNormal", new THREE.Float32BufferAttribute(this.normal, 2));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("aInfo", new THREE.Float32BufferAttribute(this.info, 2));
    g.setIndex(this.index);
    return g;
  }
}

type P2 = [number, number];

function composeSpray(g: SprayGeometry, type: LeafType, random: Random) {
  const sway = random.spread(0.09);
  const stem = (t: number): P2 => [Math.sin(t * 2.4) * sway, t * 0.86];
  const path = (from: P2, angle: number, length: number, curl: number, n = 5): P2[] => {
    const out: P2[] = [from];
    let a = angle;
    let p = from;
    for (let i = 0; i < n; i++) {
      p = [p[0] + (Math.sin(a) * length) / n, p[1] + (Math.cos(a) * length) / n];
      a += curl / n;
      out.push(p);
    }
    return out;
  };
  const at = (line: P2[], t: number): [P2, number] => {
    const f = Math.min(line.length - 1.001, t * (line.length - 1));
    const i = Math.floor(f);
    const u = f - i;
    const a = line[i];
    const b = line[i + 1];
    return [[a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], Math.atan2(b[0] - a[0], b[1] - a[1])];
  };
  const main: P2[] = Array.from({ length: 9 }, (_, i) => stem(i / 8));
  g.twig(main, 0.0085, 0.003, 0.02);

  if (type.arrangement === "frond") {
    for (let i = 0; i < type.count; i++) {
      const t = 0.1 + (i / type.count) * 0.89;
      const [p, a] = at(main, t);
      const l = type.size * Math.pow(Math.sin(Math.PI * (0.14 + t * 0.78)), 0.7);
      const s = i % 2 ? 1 : -1;
      g.leaf(type, p[0], p[1], a + s * (1.02 - t * 0.6) + random.spread(0.06), l, 0.03 + random.next() * 0.05, random, 0.25);
    }
    return;
  }

  const sides: P2[][] = [main];
  const needled = type.arrangement === "needles" || type.arrangement === "flat" || type.arrangement === "scale" || type.arrangement === "tuft";
  const laterals = needled ? (type.arrangement === "scale" ? 20 : 11) : 6;
  for (let i = 0; i < laterals; i++) {
    const t = 0.1 + (i / laterals) * 0.76;
    const [p, a] = at(main, t);
    const s = i % 2 ? 1 : -1;
    const l = (needled ? 0.44 : 0.36) * (1 - t * 0.62) * random.range(0.82, 1.15);
    const line = path(p, a + s * random.range(0.72, 1.02), l, -s * random.range(0.15, 0.5));
    g.twig(line, 0.005, 0.002, 0.018);
    sides.push(line);
    if (type.arrangement === "scale" || type.arrangement === "needles" || type.arrangement === "tuft") {
      for (let k = 0; k < 4; k++) {
        const [q, b] = at(line, 0.25 + k * 0.19);
        const sub = path(q, b + (k % 2 ? 1 : -1) * 0.72, l * 0.36 * (1.1 - k * 0.15), 0, 3);
        g.twig(sub, 0.003, 0.0016, 0.018);
        sides.push(sub);
      }
    }
  }
  const lengths = sides.map((line) => line.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0), 0));
  const total = lengths.reduce((a, b) => a + b, 0);

  if (type.arrangement === "compound") {
    // Pinnate leaves: each side twig acts as a rachis carrying paired leaflets.
    sides.forEach((line, k) => {
      const pairs = Math.round(type.count * (k ? 0.72 : 0.6));
      const start = k ? 0.22 : 0.62;
      for (let i = 0; i < pairs; i++) {
        const t = start + (i / Math.max(1, pairs - 1)) * (0.97 - start);
        const [p, a] = at(line, t);
        for (const s of [-1, 1]) g.leaf(type, p[0], p[1], a + s * random.range(0.85, 1.15), type.size * random.range(0.8, 1.05) * (1.1 - Math.abs(t - 0.6) * 0.5), 0.03 + random.next() * 0.14, random);
      }
      const [tip, ta] = at(line, 1);
      g.leaf(type, tip[0], tip[1], ta, type.size, 0.1, random);
    });
    return;
  }

  sides.forEach((line, k) => {
    const share = Math.max(needled ? 8 : 3, Math.round((type.count * lengths[k]) / total));
    for (let i = 0; i < share; i++) {
      const s = i % 2 ? 1 : -1;
      let t = (i + 0.5) / share;
      if (type.arrangement === "opposite") t = (Math.floor(i / 2) + 0.7) / (share / 2);
      if (type.arrangement === "tuft") t = 0.42 + 0.58 * Math.pow(t, 0.7);
      if (!needled && k === 0) t = 0.2 + t * 0.8;
      const [p, a] = at(line, Math.min(1, t));
      let spread = random.range(0.6, 1.2);
      if (type.arrangement === "needles") spread = random.range(0.25, 1.15);
      if (type.arrangement === "flat") spread = random.range(0.95, 1.3);
      if (type.arrangement === "tuft") spread = random.range(0.05, 0.95) * (type.id === "cedar" ? 1.6 : 1);
      if (type.arrangement === "scale") spread = random.range(0.12, 0.55);
      if (!needled && i >= share - 1) spread = random.spread(0.25);
      const l = type.size * random.range(0.72, 1.1) * (needled ? 1 : 1.08 - t * 0.2);
      g.leaf(type, p[0], p[1], a + s * spread, l, 0.03 + random.next() * 0.16, random, needled ? 0.2 : 0.5);
    }
    if (needled && type.arrangement !== "tuft") {
      const [tip, ta] = at(line, 1);
      for (const s of [-0.3, 0, 0.3]) g.leaf(type, tip[0], tip[1], ta + s, type.size * 0.8, 0.1, random, 0.1);
    }
  });

  if (type.blossom) {
    for (let i = 0; i < type.blossom.count; i++) {
      const line = random.pick(sides);
      const [p] = at(line, random.range(0.35, 1));
      g.blossom(type, p[0] + random.spread(0.05), p[1] + random.spread(0.05), 0.2 + random.next() * 0.1, random);
    }
  }
}

const HEAD = "layout( location = 1 ) out highp vec4 nfNormal;";

/** Renders sprays and single leaves from true leaf meshes into mipmapped colour and normal atlases. */
export class LeafAtlasBaker {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(0, ATLAS_COLS, ATLAS_ROWS, 0, -1, 1);
  private material: THREE.ShaderMaterial;
  private backdrop: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private stage: BakeStage,
  ) {
    this.material = new THREE.ShaderMaterial({
      uniforms: { uTwig: { value: new THREE.Vector3() }, uBlossom: { value: new THREE.Vector3() }, uCenter: { value: new THREE.Vector3() }, uVeins: { value: 0 } },
      vertexShader: `attribute vec2 aNormal; attribute vec2 aInfo; varying vec2 vUv; varying vec2 vN; varying vec2 vInfo; varying float vZ;
        void main() { vUv = uv; vN = aNormal; vInfo = aInfo; vZ = position.z; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
      fragmentShader: `${HEAD}
        varying vec2 vUv; varying vec2 vN; varying vec2 vInfo; varying float vZ;
        uniform vec3 uTwig; uniform vec3 uBlossom; uniform vec3 uCenter; uniform float uVeins;
        float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
        void main() {
          float occ = mix( 0.62, 1.0, smoothstep( 0.02, 0.2, vZ ) );
          vec3 c; vec2 n = vN; float mask = 1.0; float thick = 1.0;
          if ( vInfo.x < 0.5 ) { c = uTwig * ( 0.75 + 0.4 * ( 1.0 - abs( vUv.x ) ) ) * occ; mask = 0.0; thick = 0.0; }
          else if ( vInfo.x < 1.5 ) {
            float u = abs( vUv.x );
            float rib = smoothstep( 0.1, 0.02, u ) * ( 1.0 - vUv.y * 0.6 );
            float phase = vUv.y * 8.5 - u * 1.9;
            float vein = smoothstep( 0.11, 0.02, abs( fract( phase ) - 0.5 ) ) * ( 1.0 - u * 0.6 );
            float cell = hash( floor( vec2( vUv.x * 14.0, vUv.y * 26.0 ) ) );
            float tone = mix( 0.8, 1.22, vInfo.y ) * ( 0.95 + cell * 0.08 );
            c = vec3( 0.5 ) * tone * occ;
            c *= mix( vec3( 1.0 ), vec3( 1.16, 1.06, 0.82 ), smoothstep( 0.55, 1.0, fract( vInfo.y * 7.3 ) ) );
            c += vec3( 0.13, 0.12, 0.06 ) * ( rib * 0.9 + vein * 0.3 ) * uVeins;
            c = mix( c, c * vec3( 1.2, 1.04, 0.72 ), smoothstep( 0.8, 1.0, u ) * 0.45 * uVeins );
            n += vec2( ( fract( phase ) - 0.5 ) * 0.45 * sign( vUv.x ), 0.0 ) * uVeins * step( 0.08, u );
            thick = 1.0 - rib * 0.6 * uVeins;
          } else if ( vInfo.x < 2.5 ) { c = uBlossom * mix( 0.62, 1.0, vUv.x ) * mix( 0.86, 1.06, vInfo.y ) * occ; mask = 0.0; thick = 0.7; }
          else { c = uCenter * mix( 0.7, 1.1, vUv.x ); mask = 0.0; thick = 0.0; }
          gl_FragColor = vec4( sqrt( clamp( c, 0.0, 1.0 ) ), 1.0 );
          nfNormal = vec4( clamp( n, -0.95, 0.95 ) * 0.5 + 0.5, mask, thick );
        }`,
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
    });
    this.backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: "void main() { gl_Position = vec4( position.xy, 0.9999, 1.0 ); }",
        fragmentShader: `${HEAD} void main() { gl_FragColor = vec4( vec3( 0.68 ), 0.0 ); nfNormal = vec4( 0.5, 0.5, 1.0, 1.0 ); }`,
        depthWrite: false,
        depthTest: false,
        blending: THREE.NoBlending,
      }),
    );
    this.backdrop.frustumCulled = false;
    this.backdrop.renderOrder = -1;
  }

  bake(type: LeafType, cell: number): LeafAtlas {
    const g = new SprayGeometry();
    const random = new Random(hashString(type.id));
    for (let i = 0; i < ATLAS_COLS * ATLAS_ROWS; i++) {
      g.cellX = i % ATLAS_COLS;
      g.cellY = Math.floor(i / ATLAS_COLS);
      if (i < SPRAY_CELLS) composeSpray(g, type, random);
      else if (type.arrangement === "frond") g.leaf({ ...type, aspect: 0.9 }, 0, 0.005, 0, 0.98, 0.1, random, 0);
      else g.leaf({ ...type, aspect: type.shape === "palmate" ? type.aspect : Math.min(0.92, type.aspect) }, 0, 0.01, random.spread(0.04), 0.95, 0.1, random, 0.05);
    }
    const u = this.material.uniforms;
    u.uTwig.value.set(...type.twig);
    u.uBlossom.value.set(...(type.blossom?.color ?? [1, 1, 1]));
    u.uCenter.value.set(...(type.blossom?.center ?? [1, 1, 1]));
    u.uVeins.value = type.shape === "needle" || type.shape === "scale" ? 0 : type.arrangement === "frond" ? 0.3 : 1;
    this.material.uniformsNeedUpdate = true;

    const mesh = new THREE.Mesh(g.build(), this.material);
    mesh.frustumCulled = false;
    this.scene.add(this.backdrop, mesh);
    const width = cell * ATLAS_COLS;
    const height = cell * ATLAS_ROWS;
    const previous = this.renderer.getRenderTarget();
    const target = this.stage.begin(width, height);
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
    const sheet = this.stage.resolve(width, height, Math.min(4, this.renderer.capabilities.getMaxAnisotropy()));
    this.renderer.setRenderTarget(previous);
    this.scene.clear();
    mesh.geometry.dispose();
    return { color: sheet.textures[0], normal: sheet.textures[1], dispose: () => sheet.dispose() };
  }

  dispose() {
    this.material.dispose();
    this.backdrop.geometry.dispose();
    this.backdrop.material.dispose();
  }
}
