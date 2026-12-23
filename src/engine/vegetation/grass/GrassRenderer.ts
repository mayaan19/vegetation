import * as THREE from "three";
import type { EngineConfig } from "../../core/Config";
import type { Biome } from "../../ecosystem/BiomeManager";
import { GRASS_TINT_GLSL } from "../../materials/GroundMaterial";
import { extendMaterial } from "../../materials/MaterialFactory";
import type { SharedUniforms } from "../../materials/SharedUniforms";
import type { TerrainSampler } from "../../terrain/TerrainSampler";
import { TILE, buildGrassTile, progressivePoisson } from "./GrassGenerator";
import { GRASSES } from "./GrassSpecies";

interface Level {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
  tiles: THREE.InstancedBufferAttribute;
  blades: number;
  count: number;
}

const BLADES = 3600;
const LEVELS = [
  { blades: BLADES, segments: 5 },
  { blades: 1500, segments: 3 },
  { blades: 380, segments: 2 },
];

const GRASS_VERTEX = /* glsl */ `
attribute vec4 aBlade;
attribute vec4 aTile; // origin x, origin z, quarter turns, density of this level relative to the full tile
uniform sampler2D uHeightTex; uniform sampler2D uSurfaceTex; uniform sampler2D uMaskTex;
uniform vec4 uTerrain; uniform vec4 uGrassRange;
uniform vec4 uGrassShape[ 3 ]; uniform vec4 uGrassHabit[ 3 ]; uniform vec3 uGrassHead[ 3 ];
uniform float uPixel;
varying vec3 vRoot; varying vec3 vTip; varying vec4 vBlade; varying vec4 vHead;
${GRASS_TINT_GLSL}

float nfTexelHeight( ivec2 p ) { return texelFetch( uHeightTex, clamp( p, ivec2( 0 ), ivec2( uTerrain.zw ) - 1 ), 0 ).r; }
// Same triangle split as the terrain mesh, so roots sit exactly on the rendered surface.
float nfHeight( vec2 xz ) {
  vec2 g = clamp( ( xz / uTerrain.xy + 0.5 ) * ( uTerrain.zw - 1.0 ), vec2( 0.0 ), uTerrain.zw - 1.0001 );
  ivec2 i = ivec2( g ); vec2 f = g - vec2( i );
  float b = nfTexelHeight( i + ivec2( 1, 0 ) ), c = nfTexelHeight( i + ivec2( 0, 1 ) );
  if ( f.x + f.y <= 1.0 ) { float a = nfTexelHeight( i ); return a + ( b - a ) * f.x + ( c - a ) * f.y; }
  float d = nfTexelHeight( i + ivec2( 1, 1 ) );
  return d + ( c - d ) * ( 1.0 - f.x ) + ( b - d ) * ( 1.0 - f.y );
}
`;

const GRASS_POSITION = /* glsl */ `
{
  float t = position.y;
  float side = t > 0.999 ? 0.0 : sign( aBlade.w );
  float rnd = ( abs( aBlade.w ) - 0.25 ) / 0.75;
  vec2 local = position.xz - ${(TILE / 2).toFixed(1)};
  float turn = aTile.z * 1.5707963;
  vec2 cs = vec2( cos( turn ), sin( turn ) );
  vec2 xz = aTile.xy + vec2( local.x * cs.x - local.y * cs.y, local.x * cs.y + local.y * cs.x );

  // Tussocks: every blade leans toward the centre of its nearest clump and shares its vigour.
  float freq = uGrassHabit[ 0 ].w;
  vec2 cell = floor( xz * freq );
  vec2 clump = vec2( 0.0 ); float best = 9.0; float clumpId = 0.0;
  for ( int j = -1; j <= 1; j ++ ) for ( int i = -1; i <= 1; i ++ ) {
    vec2 c = cell + vec2( float( i ), float( j ) );
    vec2 q = ( c + 0.15 + 0.7 * vec2( nfHash( c ), nfHash( c + 71.3 ) ) ) / freq;
    float dd = distance( q, xz );
    if ( dd < best ) { best = dd; clump = q; clumpId = nfHash( c + 19.7 ); }
  }
  xz = mix( xz, clump, 0.2 * uGrassRange.w * ( 1.0 - aBlade.y * 0.6 ) );

  vec2 muv = ( xz / uTerrain.xy + 0.5 ) * ( ( uTerrain.zw - 1.0 ) / uTerrain.zw ) + 0.5 / uTerrain.zw;
  vec4 mask = textureLod( uMaskTex, muv, 0.0 );
  vec4 surf = textureLod( uSurfaceTex, muv, 0.0 );
  vec4 broad = textureLod( uNoise, xz * 0.0062, 0.0 );
  vec4 fine = textureLod( uNoise, xz * 0.041 + 0.17, 0.0 );
  vec3 macro = nfGrassMacro( broad, fine, surf.a );

  float pick = fract( aBlade.z * 7.31 + rnd );
  int kind = mask.g > 0.32 + pick * 0.3 ? 2 : ( macro.x > pick ? 1 : 0 );
  vec4 shape = uGrassShape[ kind ]; vec4 habit = uGrassHabit[ kind ];

  float rootY = nfHeight( xz );
  float dist = distance( cameraPosition, vec3( xz.x, rootY, xz.y ) );
  // Continuous thinning with distance; survivors widen to conserve coverage.
  float keep = 1.0 / ( 1.0 + pow( max( 0.0, dist - 5.0 ) / 13.0, 1.55 ) );
  float inside = step( abs( xz.x ), uTerrain.x * 0.5 - 0.5 ) * step( abs( xz.y ), uTerrain.y * 0.5 - 0.5 );
  float scatter = mix( 1.0, 0.45 + fine.a * 1.1, saturate( uGrassRange.w * 0.75 ) );
  float want = mask.r * habit.x * uGrassRange.z * scatter * inside * keep;
  float alive = smoothstep( 0.0, 0.12 * keep + 0.004, want - aBlade.x );
  float fadeOut = 1.0 - smoothstep( uGrassRange.y, uGrassRange.x, dist + pick * 9.0 );
  alive *= fadeOut;

  float vigour = mix( 1.0, 0.5 + clumpId * 1.0, habit.z ) * mix( 0.78, 1.2, fine.r );
  float h = shape.x * mix( 0.55, 1.15, aBlade.y ) * vigour * mix( 0.5, 1.0, smoothstep( 0.0, 0.5, mask.r ) ) * alive;
  bool head = fract( aBlade.z * 13.7 + aBlade.y * 3.1 ) < habit.y;
  if ( head ) h *= 1.15;
  // Blades right against the lens would slash across the whole frame; let them duck.
  h *= mix( 0.3, 1.0, smoothstep( 0.25, 1.4, distance( cameraPosition, vec3( xz.x, rootY + h * 0.6, xz.y ) ) ) );

  float around = mix( aBlade.z * 6.2832, clumpId * 6.2832 + ( aBlade.z - 0.5 ) * 2.6, 0.55 );
  vec2 facing = vec2( cos( around ), sin( around ) );
  vec2 outward = normalize( xz - clump + facing * 0.02 );
  vec2 lean = normalize( facing + outward * 0.8 ) * shape.z * mix( 0.35, 1.35, rnd ) * ( head ? 0.35 : 1.0 );

  vec3 root = vec3( xz.x, rootY, xz.y );
  vec3 gn = normalize( vec3( surf.x * 2.0 - 1.0, 0.0, surf.y * 2.0 - 1.0 ) + vec3( 0.0, sqrt( max( 0.05, 1.0 - dot( surf.xy * 2.0 - 1.0, surf.xy * 2.0 - 1.0 ) ) ), 0.0 ) );

  // Wind bends the blade as a cantilever: root fixed, tip free, short blades stiffer.
  vec3 wind = nfWindAt( xz );
  float ws = length( wind.xy );
  float phase = aBlade.y * 6.2832 + clumpId * 4.0;
  float soft = uFlex.y / shape.w * smoothstep( 0.02, 0.5, h + 0.08 );
  float beat = sin( uWindPhase * ( 3.1 + rnd * 1.4 ) + phase + dot( xz, uWindDir ) * 0.7 );
  vec2 push = wind.xy * soft * ( 1.15 + 0.4 * beat * ( 0.4 + uWind.w ) );
  push += vec2( - wind.y, wind.x ) * soft * 0.28 * sin( uWindPhase * 2.3 + phase * 1.7 );
  vec2 bend = lean + push;
  float m = length( bend );
  bend *= min( 1.0, 1.25 / max( 1e-3, m ) ); m = min( m, 1.25 );
  float tt = t * t;
  float arc = 1.0 / sqrt( 1.0 + m * m * 0.62 );
  vec3 p = root + vec3( bend.x * tt * h * arc, ( t - tt * m * m * 0.16 ) * h * arc, bend.y * tt * h * arc );
  p.xz += gn.xz * h * t * 0.35;
  vec3 tangent = normalize( vec3( bend.x * 2.0 * t, 1.0 - 0.32 * t * m * m, bend.y * 2.0 * t ) );

  vec3 toCam = normalize( cameraPosition - p );
  vec3 across = normalize( vec3( - facing.y, 0.0, facing.x ) );
  vec3 screen = normalize( cross( toCam, tangent ) );
  screen *= dot( screen, across ) < 0.0 ? - 1.0 : 1.0;
  // Blades never turn fully edge-on, which preserves density from every angle.
  across = normalize( mix( across, screen, 0.42 + 0.4 * smoothstep( 12.0, 45.0, dist ) ) );

  float w = shape.y * mix( 0.7, 1.2, rnd ) * inversesqrt( max( 0.03, keep ) );
  float taper = head ? ( t > 0.7 ? 0.45 : 0.16 ) : ( 1.0 - pow( t, 2.4 ) ) * mix( 0.72, 1.0, smoothstep( 0.0, 0.3, t ) );
  float minW = dist * uPixel * 0.62;
  w = max( w, minW ) * taper * step( 0.001, alive );
  p += across * side * w * 0.5;
  nfWorld = vec4( p, 1.0 );
  if ( alive <= 0.001 ) nfWorld = vec4( root - vec3( 0.0, 5.0, 0.0 ), 1.0 );

  vec3 n = normalize( cross( across, tangent ) );
  n *= dot( n, toCam ) < 0.0 ? - 1.0 : 1.0;
  n = normalize( n * 0.75 + across * side * 0.42 );
  float flatten = mix( 0.52, 0.9, smoothstep( 8.0, 60.0, dist ) );
  n = normalize( mix( n, normalize( gn + vec3( bend.x, 0.0, bend.y ) * 0.3 ), flatten ) );
  vNormal = normalize( mat3( viewMatrix ) * n );

  float vary = uLook.z * uLook2.w;
  float dry = saturate( macro.y + ( rnd - 0.5 ) * 0.55 * vary );
  float bright = macro.z * mix( 0.82, 1.2, mix( 0.5, aBlade.y, saturate( vary ) ) );
  vRoot = mix( uGrassRoot[ kind ], uGrassDry[ kind ] * 0.34, dry * 0.62 ) * bright * uGrassTint;
  vTip = mix( uGrassTip[ kind ], uGrassDry[ kind ], dry * 0.72 ) * bright * uGrassTint;
  vHead = vec4( uGrassHead[ kind ] * mix( 0.8, 1.2, rnd ), head ? 1.0 : 0.0 );
  vBlade = vec4( t, side, mix( 1.0, 0.68, mask.g ), smoothstep( 0.1, 0.8, want / max( 0.01, keep ) ) );
}
`;

/** Streams tile instances around the camera and renders three merged-geometry detail levels. */
export class GrassRenderer {
  readonly group = new THREE.Group();
  private levels: Level[] = [];
  private pixel = { value: 0.001 };
  private frustum = new THREE.Frustum();
  private box = new THREE.Box3();
  private matrix = new THREE.Matrix4();
  bladesDrawn = 0;
  /** Blades the whole terrain would hold at full density. */
  virtualBlades = 0;

  constructor(private shared: SharedUniforms) {
    const roots = progressivePoisson(BLADES, 91);
    const material = this.createMaterial();
    LEVELS.forEach((l, i) => {
      const geometry = buildGrassTile(roots, l.blades, BLADES, l.segments, 7);
      const capacity = i === 0 ? 220 : i === 1 ? 1400 : 5200;
      const tiles = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      tiles.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute("aTile", tiles);
      geometry.instanceCount = 0;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = 1 - i * 0.1;
      this.group.add(mesh);
      this.levels.push({ mesh, tiles, blades: l.blades, count: 0 });
    });
  }

  configure(config: EngineConfig, biome: Biome) {
    const g = config.grass;
    const picks = g.species === "biome" ? [biome.grass.open, biome.grass.accent, biome.grass.shade] : [g.species, g.species, g.species];
    const u = this.shared;
    picks.forEach((id, i) => {
      const s = GRASSES[id];
      u.uGrassRoot.value[i].setRGB(...s.root);
      u.uGrassTip.value[i].setRGB(...s.tip);
      u.uGrassDry.value[i].setRGB(...s.dry);
      u.uGrassHead.value[i].setRGB(...s.headColor);
      u.uGrassShape.value[i].set(s.height * g.height, s.width * g.width, s.curvature * g.curvature, s.stiffness);
      u.uGrassHabit.value[i].set(s.density, s.heads, s.clump * Math.min(1.4, g.randomness), 2.6 / g.clusterSize);
    });
    const end = 105 * config.performance.grassDistance;
    u.uGrassRange.value.set(end, end * 0.68, g.density * config.distribution.density, g.randomness);
    u.uLook2.value.z = g.dryness;
    u.uLook2.value.w = g.colorVariation;
    this.virtualBlades = Math.round((config.terrain.width * config.terrain.depth * BLADES * g.density) / (TILE * TILE));
  }

  update(camera: THREE.PerspectiveCamera, sampler: TerrainSampler, pixelHeight: number, culling: boolean) {
    this.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / pixelHeight;
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const end = this.shared.uGrassRange.value.x + 6;
    const density = this.shared.uGrassRange.value.z;
    const cx = camera.position.x;
    const cz = camera.position.z;
    for (const l of this.levels) l.count = 0;
    if (density > 0) {
      const i0 = Math.floor((Math.max(-sampler.halfW, cx - end) + TILE / 2) / TILE);
      const i1 = Math.ceil((Math.min(sampler.halfW, cx + end) + TILE / 2) / TILE);
      const j0 = Math.floor((Math.max(-sampler.halfD, cz - end) + TILE / 2) / TILE);
      const j1 = Math.ceil((Math.min(sampler.halfD, cz + end) + TILE / 2) / TILE);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = i * TILE;
          const z = j * TILE;
          const y = sampler.height(x, z);
          const d = Math.hypot(x - cx, y - camera.position.y, z - cz);
          if (d > end + TILE) continue;
          if (culling) {
            this.box.min.set(x - TILE * 0.75, y - 1.8, z - TILE * 0.75);
            this.box.max.set(x + TILE * 0.75, y + 2.8, z + TILE * 0.75);
            if (!this.frustum.intersectsBox(this.box)) continue;
          }
          // Pick the coarsest level whose blade prefix still covers the thinning curve in this tile.
          const near = Math.max(0, d - TILE * 0.75 - 5);
          const keep = Math.min(1, density * 1.3) / (1 + Math.pow(near / 13, 1.55));
          let k = keep * BLADES <= LEVELS[2].blades && d > 34 ? 2 : keep * BLADES <= LEVELS[1].blades && d > 15 ? 1 : 0;
          if (d > 26 && k === 0) k = 1;
          if (d > 58) k = 2;
          const l = this.levels[k];
          if (l.count >= l.tiles.count) continue;
          const turn = ((i * 7 + j * 13) % 4 + 4) % 4;
          (l.tiles.array as Float32Array).set([x, z, turn, l.blades / BLADES], l.count * 4);
          l.count++;
        }
      }
    }
    this.bladesDrawn = 0;
    for (const l of this.levels) {
      l.mesh.geometry.instanceCount = l.count;
      l.mesh.visible = l.count > 0;
      l.tiles.clearUpdateRanges();
      l.tiles.addUpdateRange(0, l.count * 4);
      l.tiles.needsUpdate = true;
      this.bladesDrawn += l.count * l.blades;
    }
  }

  private createMaterial(): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    return extendMaterial(m, this.shared, {
      key: "grass",
      foliage: true,
      keepNormal: true,
      uniforms: { uPixel: this.pixel },
      vertexPars: GRASS_VERTEX,
      normal: "objectNormal = vec3( 0.0, 1.0, 0.0 );",
      position: GRASS_POSITION,
      fragmentPars: "varying vec3 vRoot; varying vec3 vTip; varying vec4 vBlade; varying vec4 vHead;",
      color: /* glsl */ `
        float nfT = vBlade.x;
        vec3 nfC = mix( vRoot, vTip, smoothstep( 0.0, 0.95, nfT ) );
        // A pale midrib keeps blades close to the camera from reading as flat ribbons.
        nfC *= 0.9 + 0.1 * abs( vBlade.y ) + 0.2 * ( 1.0 - smoothstep( 0.0, 0.3, abs( vBlade.y ) ) );
        nfC = mix( nfC, vHead.rgb, vHead.a * smoothstep( 0.62, 0.76, nfT ) );
        diffuseColor.rgb = nfGrade( nfC );`,
      light: "nfAO = mix( 1.0, mix( 0.36, 1.0, smoothstep( 0.0, 0.72, vBlade.x ) ), vBlade.w ) * vBlade.z; nfTrans = 0.9 * smoothstep( 0.0, 0.5, vBlade.x ); nfGloss = 0.32;",
      afterLight: "reflectedLight.indirectDiffuse *= nfAO; reflectedLight.directDiffuse *= mix( 0.5, 1.0, nfAO );",
    });
  }

  dispose() {
    for (const l of this.levels) l.mesh.geometry.dispose();
    this.levels[0]?.mesh.material.dispose();
  }
}
