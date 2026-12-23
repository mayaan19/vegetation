import * as THREE from "three";
import type { EngineConfig } from "../../core/Config";
import type { Biome } from "../../ecosystem/BiomeManager";
import { GRASS_TINT_GLSL } from "../../materials/GroundMaterial";
import { WIND_GLSL } from "../../animation/WindShader";
import { COMMON_GLSL, extendMaterial } from "../../materials/MaterialFactory";
import { ANYWHERE, gpuOnly } from "../../rendering/gpu";
import type { SharedUniforms } from "../../materials/SharedUniforms";
import type { TerrainSampler } from "../../terrain/TerrainSampler";
import { TILE, buildGrassTile, progressivePoisson } from "./GrassGenerator";
import { GRASSES } from "./GrassSpecies";

/** Tiles that draw the same blade prefix of one detail level. */
interface Batch {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
  tiles: THREE.InstancedBufferAttribute;
  blades: number;
  count: number;
}

interface Level {
  source: THREE.InstancedBufferGeometry;
  blades: number;
  indices: number;
  /** Shortest prefix first. */
  batches: Batch[];
}

const BLADES = 3600;
const LEVELS = [
  { blades: BLADES, segments: 5 },
  { blades: 1500, segments: 3 },
  { blades: 380, segments: 2 },
];
/**
 * Blades are ranked, and a blade grows only where the local cover exceeds its rank. A tile whose best
 * spot wants 40 % therefore never shows the other 60 %: it is drawn with the shortest of these
 * prefixes that still holds every living blade.
 */
const PREFIXES = [0.1, 0.18, 0.28, 0.4, 0.55, 0.74, 1];

/** Blades per row of a tile's block in the blade cache, and blocks per row of the cache. */
const BLOCK = 60;
const COLUMNS = 17;
const CACHE_WIDTH = BLOCK * COLUMNS;
const CACHE_LIMIT = 4096;

/**
 * Everything about a blade that is the same for all its vertices: where it stands, how it grows here,
 * how the wind bends it. `nfGrow` returns false for blades that do not exist at this spot or distance.
 */
const BLADE_GLSL = /* glsl */ `
uniform sampler2D uHeightTex; uniform sampler2D uSurfaceTex; uniform sampler2D uMaskTex;
uniform vec4 uTerrain; uniform vec4 uGrassRange;
uniform vec4 uGrassShape[ 3 ]; uniform vec4 uGrassHabit[ 3 ];
uniform float uPixel;
${GRASS_TINT_GLSL}

struct NfBlade {
  vec3 root; float height;
  vec2 bend; vec2 facing;
  vec2 slope; float width; float shade;
  float look; float dry; float bright; float cover; // look: species, plus 4 for a seed head
};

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
// Tussock cells ordered by how likely they hold the nearest centre.
const vec2 NF_RING[ 9 ] = vec2[ 9 ]( vec2( 0.0 ), vec2( -1.0, 0.0 ), vec2( 1.0, 0.0 ), vec2( 0.0, -1.0 ), vec2( 0.0, 1.0 ), vec2( -1.0 ), vec2( 1.0, -1.0 ), vec2( -1.0, 1.0 ), vec2( 1.0 ) );

// blade: rank, two random values, 0.25 + 0.75 * a third. tile: origin x, origin z, quarter turns.
bool nfGrow( vec4 blade, vec2 spot, vec3 tile, out NfBlade b ) {
  float rnd = ( blade.w - 0.25 ) / 0.75;
  vec2 local = spot - ${(TILE / 2).toFixed(1)};
  vec2 cs = tile.z < 0.5 ? vec2( 1.0, 0.0 ) : tile.z < 1.5 ? vec2( 0.0, 1.0 ) : tile.z < 2.5 ? vec2( -1.0, 0.0 ) : vec2( 0.0, -1.0 );
  vec2 xz = tile.xy + vec2( local.x * cs.x - local.y * cs.y, local.x * cs.y + local.y * cs.x );

  // Tussocks: every blade leans toward the centre of its nearest clump and shares its vigour.
  float freq = uGrassHabit[ 0 ].w;
  vec2 cell = floor( xz * freq );
  vec2 within = xz * freq - cell;
  vec2 clump = vec2( 0.0 ), home = cell; float best = 1e6;
  for ( int i = 0; i < 9; i ++ ) {
    vec2 o = NF_RING[ i ];
    // Centres stay 0.15 clear of their cell border; a cell that cannot beat the best is skipped.
    vec2 gap = max( vec2( 0.0 ), max( o + 0.15 - within, within - o - 0.85 ) );
    if ( dot( gap, gap ) >= best ) continue;
    vec2 c = cell + o;
    vec2 q = c + 0.15 + 0.7 * vec2( nfHash( c ), nfHash( c + 71.3 ) );
    vec2 e = q - xz * freq;
    float dd = dot( e, e );
    if ( dd < best ) { best = dd; clump = q; home = c; }
  }
  clump /= freq;
  float clumpId = nfHash( home + 19.7 );
  xz = mix( xz, clump, 0.2 * uGrassRange.w * ( 1.0 - blade.y * 0.6 ) );

  vec2 muv = ( xz / uTerrain.xy + 0.5 ) * ( ( uTerrain.zw - 1.0 ) / uTerrain.zw ) + 0.5 / uTerrain.zw;
  vec4 mask = textureLod( uMaskTex, muv, 0.0 );
  vec4 fine = textureLod( uNoise, xz * 0.041 + 0.17, 0.0 );
  float inside = step( abs( xz.x ), uTerrain.x * 0.5 - 0.5 ) * step( abs( xz.y ), uTerrain.y * 0.5 - 0.5 );
  float scatter = mix( 1.0, 0.45 + fine.a * 1.1, saturate( uGrassRange.w * 0.75 ) );
  // Upper bound of the cover here: blades ranked beyond it cannot exist at any distance.
  float most = mask.r * uGrassRange.z * scatter * inside;
  if ( most * max( uGrassHabit[ 0 ].x, max( uGrassHabit[ 1 ].x, uGrassHabit[ 2 ].x ) ) <= blade.x ) return false;
  vec4 surf = textureLod( uSurfaceTex, muv, 0.0 );
  vec4 broad = textureLod( uNoise, xz * 0.0062, 0.0 );
  vec3 macro = nfGrassMacro( broad, fine, surf.a );

  float pick = fract( blade.z * 7.31 + rnd );
  int kind = mask.g > 0.32 + pick * 0.3 ? 2 : ( macro.x > pick ? 1 : 0 );
  vec4 shape = uGrassShape[ kind ]; vec4 habit = uGrassHabit[ kind ];

  float rootY = nfHeight( xz );
  float dist = distance( cameraPosition, vec3( xz.x, rootY, xz.y ) );
  // Continuous thinning with distance; survivors widen to conserve coverage.
  float keep = 1.0 / ( 1.0 + pow( max( 0.0, dist - 5.0 ) / 13.0, 1.55 ) );
  float want = mask.r * habit.x * uGrassRange.z * scatter * inside * keep;
  float alive = smoothstep( 0.0, 0.12 * keep + 0.004, want - blade.x );
  float fadeOut = 1.0 - smoothstep( uGrassRange.y, uGrassRange.x, dist + pick * 9.0 );
  alive *= fadeOut;
  if ( alive <= 0.001 ) return false;

  float vigour = mix( 1.0, 0.5 + clumpId * 1.0, habit.z ) * mix( 0.78, 1.2, fine.r );
  float h = shape.x * mix( 0.55, 1.15, blade.y ) * vigour * mix( 0.5, 1.0, smoothstep( 0.0, 0.5, mask.r ) ) * alive;
  bool head = fract( blade.z * 13.7 + blade.y * 3.1 ) < habit.y;
  if ( head ) h *= 1.15;
  // Blades right against the lens would slash across the whole frame; let them duck.
  h *= mix( 0.3, 1.0, smoothstep( 0.25, 1.4, distance( cameraPosition, vec3( xz.x, rootY + h * 0.6, xz.y ) ) ) );

  float around = mix( blade.z * 6.2832, clumpId * 6.2832 + ( blade.z - 0.5 ) * 2.6, 0.55 );
  vec2 facing = vec2( cos( around ), sin( around ) );
  vec2 outward = normalize( xz - clump + facing * 0.02 );
  vec2 lean = normalize( facing + outward * 0.8 ) * shape.z * mix( 0.35, 1.35, rnd ) * ( head ? 0.35 : 1.0 );

  // Wind bends the blade as a cantilever: root fixed, tip free, short blades stiffer.
  vec3 wind = nfWindAt( xz );
  float phase = blade.y * 6.2832 + clumpId * 4.0;
  float soft = uFlex.y / shape.w * smoothstep( 0.02, 0.5, h + 0.08 );
  float beat = sin( uWindPhase * ( 3.1 + rnd * 1.4 ) + phase + dot( xz, uWindDir ) * 0.7 );
  vec2 push = wind.xy * soft * ( 1.15 + 0.4 * beat * ( 0.4 + uWind.w ) );
  push += vec2( - wind.y, wind.x ) * soft * 0.28 * sin( uWindPhase * 2.3 + phase * 1.7 );
  vec2 bend = lean + push;
  bend *= min( 1.0, 1.25 / max( 1e-3, length( bend ) ) );

  float vary = uLook.z * uLook2.w;
  float w = shape.y * mix( 0.7, 1.2, rnd ) * inversesqrt( max( 0.03, keep ) );
  b.root = vec3( xz.x, rootY, xz.y ); b.height = h;
  b.bend = bend; b.facing = facing;
  b.slope = surf.xy * 2.0 - 1.0; b.width = max( w, dist * uPixel * 0.62 ); b.shade = mix( 1.0, 0.68, mask.g );
  b.look = float( kind ) + ( head ? 4.0 : 0.0 );
  b.dry = saturate( macro.y + ( rnd - 0.5 ) * 0.55 * vary );
  b.bright = macro.z * mix( 0.82, 1.2, mix( 0.5, blade.y, saturate( vary ) ) );
  b.cover = smoothstep( 0.1, 0.8, want / max( 0.01, keep ) );
  return true;
}
`;

/**
 * The blade pass: one fragment per blade evaluates nfGrow into a small texture, so the eleven vertices
 * of a blade no longer repeat it. Each tile owns a block of the texture, addressed by blade rank.
 */
const CACHE_VERTEX = /* glsl */ `
attribute vec4 aTile; // origin x, origin z, quarter turns, block address
attribute float aCount;
uniform vec2 uCacheSize;
flat varying vec3 vTile; flat varying ivec3 vBlock;
void main() {
  float column = mod( aTile.w, 32.0 );
  vec2 origin = vec2( column * ${BLOCK}.0, floor( aTile.w / 32.0 ) );
  vTile = aTile.xyz; vBlock = ivec3( ivec2( origin ), int( aCount ) );
  vec2 at = origin + ( position.xy * 0.5 + 0.5 ) * vec2( ${BLOCK}.0, ceil( aCount / ${BLOCK}.0 ) );
  gl_Position = vec4( at / uCacheSize * 2.0 - 1.0, 0.0, 1.0 );
}`;
const CACHE_FRAGMENT = /* glsl */ `
layout( location = 1 ) out highp vec4 nfOut1;
layout( location = 2 ) out highp vec4 nfOut2;
layout( location = 3 ) out highp vec4 nfOut3;
#include <common>
${COMMON_GLSL}
${WIND_GLSL}
${BLADE_GLSL}
uniform highp sampler2D uBlades;
flat varying vec3 vTile; flat varying ivec3 vBlock;
void main() {
  ivec2 local = ivec2( gl_FragCoord.xy ) - vBlock.xy;
  int rank = local.y * ${BLOCK} + local.x;
  if ( rank >= vBlock.z ) discard;
  vec4 spot = texelFetch( uBlades, ivec2( local.x * 2, local.y ), 0 );
  vec4 blade = texelFetch( uBlades, ivec2( local.x * 2 + 1, local.y ), 0 );
  NfBlade b;
  if ( nfGrow( blade, spot.xy, vTile, b ) ) {
    gl_FragColor = vec4( b.root, b.height );
    nfOut1 = vec4( b.bend, b.facing ); nfOut2 = vec4( b.slope, b.width, b.shade ); nfOut3 = vec4( b.look, b.dry, b.bright, b.cover );
  } else {
    gl_FragColor = vec4( 0.0, 0.0, 0.0, -1.0 );
    nfOut1 = nfOut2 = nfOut3 = vec4( 0.0 );
  }
}`;

const GRASS_VERTEX = /* glsl */ `
attribute vec4 aBlade;
attribute vec4 aTile; // origin x, origin z, quarter turns, block address
uniform vec3 uGrassHead[ 3 ];
varying vec3 vRoot; varying vec3 vTip; varying vec4 vBlade; varying vec4 vHead;
${BLADE_GLSL}
#ifdef NF_CACHED
uniform highp sampler2D uCache0; uniform highp sampler2D uCache1; uniform highp sampler2D uCache2; uniform highp sampler2D uCache3;
#endif
// Every vertex of a dead blade takes the same exit, so the whole blade leaves the pipeline here.
#define NF_DEAD { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
`;

const GRASS_POSITION = /* glsl */ `
{
  float t = position.y;
  float side = t > 0.999 ? 0.0 : sign( aBlade.w );
  float rnd = ( abs( aBlade.w ) - 0.25 ) / 0.75;
  NfBlade b;
  #ifdef NF_CACHED
    int rank = int( aBlade.x * ${BLADES}.0 + 0.5 );
    ivec2 at = ivec2( int( mod( aTile.w, 32.0 ) ) * ${BLOCK} + rank % ${BLOCK}, int( floor( aTile.w / 32.0 ) ) + rank / ${BLOCK} );
    vec4 s0 = texelFetch( uCache0, at, 0 );
    if ( s0.w < 0.0 ) NF_DEAD
    vec4 s1 = texelFetch( uCache1, at, 0 ), s2 = texelFetch( uCache2, at, 0 ), s3 = texelFetch( uCache3, at, 0 );
    b = NfBlade( s0.xyz, s0.w, s1.xy, s1.zw, s2.xy, s2.z, s2.w, s3.x, s3.y, s3.z, s3.w );
  #else
    if ( ! nfGrow( vec4( aBlade.xyz, abs( aBlade.w ) ), position.xz, aTile.xyz, b ) ) NF_DEAD
  #endif
  bool head = b.look > 3.5;
  int kind = int( b.look + 0.5 ) - ( head ? 4 : 0 );
  vec3 root = b.root;
  vec2 bend = b.bend;
  float h = b.height, m = length( bend ), dist = distance( cameraPosition, root );
  vec3 gn = normalize( vec3( b.slope.x, 0.0, b.slope.y ) + vec3( 0.0, sqrt( max( 0.05, 1.0 - dot( b.slope, b.slope ) ) ), 0.0 ) );

  float tt = t * t;
  float arc = 1.0 / sqrt( 1.0 + m * m * 0.62 );
  vec3 p = root + vec3( bend.x * tt * h * arc, ( t - tt * m * m * 0.16 ) * h * arc, bend.y * tt * h * arc );
  p.xz += gn.xz * h * t * 0.35;
  vec3 tangent = normalize( vec3( bend.x * 2.0 * t, 1.0 - 0.32 * t * m * m, bend.y * 2.0 * t ) );

  vec3 toCam = normalize( cameraPosition - p );
  vec3 across = normalize( vec3( - b.facing.y, 0.0, b.facing.x ) );
  vec3 screen = normalize( cross( toCam, tangent ) );
  screen *= dot( screen, across ) < 0.0 ? - 1.0 : 1.0;
  // Blades never turn fully edge-on, which preserves density from every angle.
  across = normalize( mix( across, screen, 0.42 + 0.4 * smoothstep( 12.0, 45.0, dist ) ) );

  float taper = head ? ( t > 0.7 ? 0.45 : 0.16 ) : ( 1.0 - pow( t, 2.4 ) ) * mix( 0.72, 1.0, smoothstep( 0.0, 0.3, t ) );
  p += across * side * b.width * taper * 0.5;
  nfWorld = vec4( p, 1.0 );

  vec3 n = normalize( cross( across, tangent ) );
  n *= dot( n, toCam ) < 0.0 ? - 1.0 : 1.0;
  n = normalize( n * 0.75 + across * side * 0.42 );
  float flatten = mix( 0.52, 0.9, smoothstep( 8.0, 60.0, dist ) );
  n = normalize( mix( n, normalize( gn + vec3( bend.x, 0.0, bend.y ) * 0.3 ), flatten ) );
  vNormal = normalize( mat3( viewMatrix ) * n );

  vRoot = mix( uGrassRoot[ kind ], uGrassDry[ kind ] * 0.34, b.dry * 0.62 ) * b.bright * uGrassTint;
  vTip = mix( uGrassTip[ kind ], uGrassDry[ kind ], b.dry * 0.72 ) * b.bright * uGrassTint;
  vHead = vec4( uGrassHead[ kind ] * mix( 0.8, 1.2, rnd ), head ? 1.0 : 0.0 );
  vBlade = vec4( t, side, b.shade, b.cover );
}
`;

/** Texture holding the blade states of the current view, refilled every frame by one instanced draw. */
class BladeCache {
  readonly uniforms: Record<string, { value: THREE.Texture | null }> = { uCache0: { value: null }, uCache1: { value: null }, uCache2: { value: null }, uCache3: { value: null } };
  /** Full floats: half precision shifted blade edges by fractions of a pixel. */
  private target: THREE.WebGLRenderTarget | null = null;
  private scene = new THREE.Scene();
  private mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private tiles = new THREE.InstancedInterleavedBuffer(new Float32Array(256 * 5), 5);
  private size = { value: new THREE.Vector2(CACHE_WIDTH, 1) };
  private count = 0;

  constructor(shared: SharedUniforms, pixel: { value: number }, source: THREE.InstancedBufferGeometry) {
    // Static traits by rank: two texels per blade, taken from the very attributes the direct path reads.
    const perBlade = LEVELS[0].segments * 2 + 1;
    const position = source.getAttribute("position").array;
    const blade = source.getAttribute("aBlade").array;
    const data = new Float32Array(BLOCK * 2 * BLOCK * 4);
    for (let b = 0; b < BLADES; b++) {
      const v = b * perBlade;
      data.set([position[v * 3], position[v * 3 + 2], 0, 0, blade[v * 4], blade[v * 4 + 1], blade[v * 4 + 2], Math.abs(blade[v * 4 + 3])], b * 8);
    }
    const blades = new THREE.DataTexture(data, BLOCK * 2, BLOCK, THREE.RGBAFormat, THREE.FloatType);
    blades.needsUpdate = true;
    this.mesh = new THREE.Mesh(
      this.geometry(),
      new THREE.ShaderMaterial({
        uniforms: { ...shared, uPixel: pixel, uBlades: { value: blades }, uCacheSize: this.size } as Record<string, THREE.IUniform>,
        vertexShader: CACHE_VERTEX,
        fragmentShader: CACHE_FRAGMENT,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
      }),
    );
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  private geometry() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.tiles.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("aTile", new THREE.InterleavedBufferAttribute(this.tiles, 4, 0));
    g.setAttribute("aCount", new THREE.InterleavedBufferAttribute(this.tiles, 1, 4));
    g.boundingSphere = ANYWHERE;
    return g;
  }

  begin(tiles: number) {
    this.count = 0;
    if (this.tiles.count >= tiles) return;
    this.tiles = new THREE.InstancedInterleavedBuffer(new Float32Array(Math.ceil(tiles * 1.5) * 5), 5);
    const old = this.mesh.geometry;
    this.mesh.geometry = this.geometry();
    old.dispose();
  }

  add(x: number, z: number, turn: number, address: number, blades: number) {
    const out = this.tiles.array as Float32Array;
    const o = this.count++ * 5;
    out[o] = x;
    out[o + 1] = z;
    out[o + 2] = turn;
    out[o + 3] = address;
    out[o + 4] = blades;
  }

  end(rows: number) {
    this.mesh.geometry.instanceCount = this.count;
    if (this.count) {
      this.tiles.clearUpdateRanges();
      this.tiles.addUpdateRange(0, this.count * 5);
      this.tiles.needsUpdate = true;
    }
    if (this.target && this.target.height >= rows) return;
    this.target?.dispose();
    const height = Math.min(CACHE_LIMIT, Math.ceil((rows * 1.15) / 32) * 32);
    const t = new THREE.WebGLRenderTarget(CACHE_WIDTH, height, { count: 4, depthBuffer: false, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    t.textures.forEach((texture, i) => (this.uniforms[`uCache${i}`].value = texture));
    this.size.value.set(CACHE_WIDTH, height);
    this.target = t;
  }

  render(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    if (!this.count || !this.target) return;
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(previous);
    renderer.autoClear = autoClear;
  }

  dispose() {
    this.target?.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material.uniforms.uBlades.value as THREE.Texture).dispose();
    this.mesh.material.dispose();
  }
}

/** Per-tile facts that depend only on the terrain, computed when a tile is first seen. */
class TileField {
  private columns: number;
  private low: Float32Array;
  private high: Float32Array;
  private centre: Float32Array;
  private cover: Float32Array;
  readonly i0: number;
  readonly i1: number;
  readonly j0: number;
  readonly j1: number;

  constructor(
    private sampler: TerrainSampler,
    private mask: Uint8Array,
    private noise: Uint8Array,
    private noiseSize: number,
    /** How far tussocks may drag a root out of its tile. */
    private drag: number,
    private scatter: number,
  ) {
    this.i0 = Math.floor((-sampler.halfW + TILE / 2) / TILE);
    this.i1 = Math.ceil((sampler.halfW + TILE / 2) / TILE);
    this.j0 = Math.floor((-sampler.halfD + TILE / 2) / TILE);
    this.j1 = Math.ceil((sampler.halfD + TILE / 2) / TILE);
    this.columns = this.i1 - this.i0 + 1;
    const n = this.columns * (this.j1 - this.j0 + 1);
    this.low = new Float32Array(n);
    this.high = new Float32Array(n);
    this.centre = new Float32Array(n);
    this.cover = new Float32Array(n).fill(-1);
  }

  /** Index of a tile whose facts are ready to read. */
  at(i: number, j: number): number {
    const k = (j - this.j0) * this.columns + (i - this.i0);
    if (this.cover[k] < 0) this.describe(k, i * TILE, j * TILE);
    return k;
  }
  minimum(k: number) {
    return this.low[k];
  }
  maximum(k: number) {
    return this.high[k];
  }
  middle(k: number) {
    return this.centre[k];
  }
  /** Highest value of grass mask times local scatter that any blade in the tile can sample. */
  peak(k: number) {
    return this.cover[k];
  }

  private describe(k: number, x: number, z: number) {
    const { nx, nz, heights, width, depth } = this.sampler.data;
    const half = TILE / 2 + this.drag;
    const span = (v: number, size: number, n: number): [number, number] => {
      const at = (q: number) => Math.max(0, Math.min(n - 1, (q / size + 0.5) * (n - 1)));
      return [Math.floor(at(v - half)), Math.ceil(at(v + half))];
    };
    const [a0, a1] = span(x, width, nx);
    const [b0, b1] = span(z, depth, nz);
    let low = Infinity;
    let high = -Infinity;
    let mask = 0;
    for (let b = b0; b <= b1; b++) {
      for (let a = a0; a <= a1; a++) {
        const h = heights[b * nx + a];
        if (h < low) low = h;
        if (h > high) high = h;
        const m = this.mask[(b * nx + a) * 4];
        if (m > mask) mask = m;
      }
    }
    // The scatter term reads the noise texture; its highest texel under the tile bounds it.
    let peak = 0;
    if (mask > 0) {
      const n = this.noiseSize;
      const texel = (v: number) => (v * 0.041 + 0.17) * n - 0.5;
      const u1 = Math.ceil(texel(x + half));
      const v1 = Math.ceil(texel(z + half));
      for (let v = Math.floor(texel(z - half)); v <= v1; v++) {
        for (let u = Math.floor(texel(x - half)); u <= u1; u++) {
          const w = this.noise[(((v % n) + n) % n) * n * 4 + (((u % n) + n) % n) * 4 + 3];
          if (w > peak) peak = w;
        }
      }
    }
    this.low[k] = low;
    this.high[k] = high;
    this.centre[k] = this.sampler.height(x, z);
    this.cover[k] = (mask / 255) * (1 + (0.45 + (peak / 255) * 1.1 - 1) * this.scatter);
  }
}

/** Streams tile instances around the camera and renders three merged-geometry detail levels. */
export class GrassRenderer {
  readonly group = new THREE.Group();
  private levels: Level[] = [];
  /** All batches, largest blocks first. */
  private shelves: Batch[] = [];
  private pixel = { value: 0.001 };
  private frustum = new THREE.Frustum();
  private box = new THREE.Box3();
  private matrix = new THREE.Matrix4();
  private field: TileField | null = null;
  private ground: { sampler: TerrainSampler; mask: Uint8Array } | null = null;
  private keys = new Float64Array(1024);
  /** Camera and culling state of the last update; an unchanged view keeps its tiles. */
  private seen = new Float64Array(34);
  private dirty = true;
  /** Trims blades that have shrunk to an invisible stub instead of only those of zero height. */
  thrifty = false;
  bladesDrawn = 0;
  /** Blades the whole terrain would hold at full density. */
  virtualBlades = 0;

  private cache: BladeCache | null = null;

  constructor(
    private shared: SharedUniforms,
    private renderer: THREE.WebGLRenderer | null = null,
  ) {
    const roots = progressivePoisson(BLADES, 91);
    // Without float render targets (some mobile GPUs) every vertex evaluates its blade directly.
    const cached = !!renderer?.extensions.has("EXT_color_buffer_float");
    let material: THREE.Material | null = null;
    LEVELS.forEach((l, i) => {
      const source = buildGrassTile(roots, l.blades, BLADES, l.segments, 7);
      const perBlade = (l.segments * 2 - 1) * 3;
      if (cached && i === 0) this.cache = new BladeCache(shared, this.pixel, source);
      const grass = (material ??= this.createMaterial());
      for (const a of [...Object.values(source.attributes), source.index!]) gpuOnly(a as THREE.BufferAttribute);
      const batches = PREFIXES.map((share, b) => {
        const blades = Math.ceil(l.blades * share);
        const tiles = this.tileBuffer(32);
        const mesh = new THREE.Mesh(this.batchGeometry(source, blades * perBlade, tiles), grass);
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.visible = false;
        // Near tiles first: grass is opaque, so what it covers is rejected before shading.
        mesh.renderOrder = [0.1, 0.5, 1.2][i] + (PREFIXES.length - b) * 0.01;
        this.group.add(mesh);
        return { mesh, tiles, blades, count: 0 };
      });
      this.levels.push({ source, blades: l.blades, indices: perBlade, batches });
    });
    this.shelves = this.levels.flatMap((l) => l.batches).sort((a, b) => b.blades - a.blades);
  }

  private tileBuffer(capacity: number) {
    const tiles = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    tiles.setUsage(THREE.DynamicDrawUsage);
    return tiles;
  }

  /** Every batch draws a prefix of the same vertex and index buffers. */
  private batchGeometry(source: THREE.InstancedBufferGeometry, indices: number, tiles: THREE.InstancedBufferAttribute) {
    const g = new THREE.InstancedBufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes)) g.setAttribute(name, attribute);
    g.setIndex(source.index);
    g.setAttribute("aTile", tiles);
    g.setDrawRange(0, indices);
    g.boundingSphere = ANYWHERE;
    g.instanceCount = 0;
    return g;
  }

  /** Releases a batch geometry without touching the blade buffers it shares. */
  private retire(g: THREE.InstancedBufferGeometry) {
    for (const name of Object.keys(g.attributes)) if (name !== "aTile") g.deleteAttribute(name);
    g.setIndex(null);
    g.dispose();
  }

  /** Terrain and grass mask the tiles stand on. */
  setGround(sampler: TerrainSampler, mask: Uint8Array) {
    this.ground = { sampler, mask };
    this.field = null;
    this.dirty = true;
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
    this.field = null;
    this.dirty = true;
    this.virtualBlades = Math.round((config.terrain.width * config.terrain.depth * BLADES * g.density) / (TILE * TILE));
  }

  /** Evaluates the blades of the current view. Runs once per frame, before the scene. */
  prepare(camera: THREE.Camera) {
    if (this.group.visible && this.renderer) this.cache?.render(this.renderer, camera);
  }

  /** True when nothing that decides the tile set has changed since the last call. */
  private settled(camera: THREE.PerspectiveCamera, culling: boolean): boolean {
    const now = this.seen;
    let same = !this.dirty;
    const put = (i: number, v: number) => {
      if (now[i] !== v) {
        now[i] = v;
        same = false;
      }
    };
    for (let i = 0; i < 16; i++) put(i, camera.matrixWorld.elements[i]);
    for (let i = 0; i < 16; i++) put(16 + i, camera.projectionMatrix.elements[i]);
    put(32, culling ? 1 : 0);
    put(33, this.thrifty ? 1 : 0);
    this.dirty = false;
    return same;
  }

  update(camera: THREE.PerspectiveCamera, pixelHeight: number, culling: boolean) {
    this.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / pixelHeight;
    if (!this.ground || this.settled(camera, culling)) return;
    const { sampler, mask } = this.ground;
    const u = this.shared;
    const range = u.uGrassRange.value;
    const habit = u.uGrassHabit.value;
    const drag = (0.2 * range.w * 1.6) / Math.max(0.2, habit[0].w) + 0.02;
    if (!this.field) {
      const noise = u.uNoise.value.image as { data: Uint8Array; width: number };
      this.field = new TileField(sampler, mask, noise.data, noise.width, drag, Math.min(1, range.w * 0.75));
    }
    const field = this.field;
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const end = range.x + 6;
    const density = range.z;
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    // Tallest blade any species in play can grow, and how far it may lean out of its tile.
    const tall = 2.4 * Math.max(...u.uGrassShape.value.map((v) => v.x));
    const lean = TILE / 2 + drag + tall * 0.9;
    const thickest = Math.max(habit[0].x, habit[1].x, habit[2].x) * density;
    for (const l of this.levels) for (const b of l.batches) b.count = 0;

    let n = 0;
    if (density > 0) {
      const i0 = Math.max(field.i0, Math.floor((cx - end + TILE / 2) / TILE));
      const i1 = Math.min(field.i1, Math.ceil((cx + end + TILE / 2) / TILE));
      const j0 = Math.max(field.j0, Math.floor((cz - end + TILE / 2) / TILE));
      const j1 = Math.min(field.j1, Math.ceil((cz + end + TILE / 2) / TILE));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = i * TILE;
          const z = j * TILE;
          const k = field.at(i, j);
          if (field.peak(k) <= 0) continue;
          const d = Math.hypot(x - cx, field.middle(k) - cy, z - cz);
          if (d > end + TILE) continue;
          if (culling) {
            this.box.min.set(x - lean, field.minimum(k) - 0.1, z - lean);
            this.box.max.set(x + lean, field.maximum(k) + tall, z + lean);
            if (!this.frustum.intersectsBox(this.box)) continue;
          }
          if (n === this.keys.length) {
            const grown = new Float64Array(n * 2);
            grown.set(this.keys);
            this.keys = grown;
          }
          // Distance in the high digits, tile in the low ones: a numeric sort walks front to back.
          this.keys[n++] = Math.floor(d * 32) * 2 ** 24 + (j - field.j0) * 4096 + (i - field.i0);
        }
      }
      this.keys.subarray(0, n).sort();
    }

    for (let q = 0; q < n; q++) {
      const code = this.keys[q] % 2 ** 24;
      const i = (code % 4096) + field.i0;
      const j = Math.floor(code / 4096) + field.j0;
      const x = i * TILE;
      const z = j * TILE;
      const t = field.at(i, j);
      const d = Math.hypot(x - cx, field.middle(t) - cy, z - cz);
      // Pick the coarsest level whose blade prefix still covers the thinning curve in this tile.
      const near = Math.max(0, d - TILE * 0.75 - 5);
      const keep = Math.min(1, density * 1.3) / (1 + Math.pow(near / 13, 1.55));
      let k = keep * BLADES <= LEVELS[2].blades && d > 34 ? 2 : keep * BLADES <= LEVELS[1].blades && d > 15 ? 1 : 0;
      if (d > 26 && k === 0) k = 1;
      if (d > 58) k = 2;
      const l = this.levels[k];

      // Closest any root of the tile can be, hence the densest the thinning curve can get here.
      const dx = Math.max(0, Math.abs(x - cx) - TILE / 2 - drag);
      const dz = Math.max(0, Math.abs(z - cz) - TILE / 2 - drag);
      const dy = Math.max(0, cy - field.maximum(t), field.minimum(t) - cy);
      const closest = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (closest >= range.x) continue;
      const most = 1 / (1 + Math.pow(Math.max(0, closest - 5) / 13, 1.55));
      let want = field.peak(t) * thickest * most;
      if (this.thrifty) want -= 0.02 * most;
      const blades = Math.min(l.blades, Math.ceil((want * 1.004 + 0.0005) * BLADES));
      if (blades <= 0) continue;
      let b = 0;
      while (l.batches[b].blades < blades) b++;
      const batch = l.batches[b];
      if (batch.count === batch.tiles.count) this.grow(l, batch);
      const out = batch.tiles.array as Float32Array;
      const o = batch.count++ * 4;
      out[o] = x;
      out[o + 1] = z;
      out[o + 2] = (((i * 7 + j * 13) % 4) + 4) % 4;
    }
    if (this.cache) this.address(this.cache, n);

    this.bladesDrawn = 0;
    for (const l of this.levels) {
      for (const b of l.batches) {
        b.mesh.geometry.instanceCount = b.count;
        b.mesh.visible = b.count > 0;
        this.bladesDrawn += b.count * b.blades;
        if (!b.count) continue;
        b.tiles.clearUpdateRanges();
        b.tiles.addUpdateRange(0, b.count * 4);
        b.tiles.needsUpdate = true;
      }
    }
  }

  /** Gives every tile a block of the blade cache: tallest blocks first, shelves filled left to right. */
  private address(cache: BladeCache, tiles: number) {
    cache.begin(tiles);
    let column = 0;
    let top = 0;
    let shelf = 0;
    for (const b of this.shelves) {
      const height = Math.ceil(b.blades / BLOCK);
      const out = b.tiles.array as Float32Array;
      for (let q = 0; q < b.count; q++) {
        if (column === COLUMNS || !shelf) {
          top += shelf;
          shelf = height;
          column = 0;
        }
        if (top + height > CACHE_LIMIT) {
          b.count = q;
          break;
        }
        const o = q * 4;
        out[o + 3] = top * 32 + column++;
        cache.add(out[o], out[o + 1], out[o + 2], out[o + 3], b.blades);
      }
    }
    cache.end(top + shelf);
  }

  private grow(l: Level, b: Batch) {
    const tiles = this.tileBuffer(b.tiles.count * 2);
    (tiles.array as Float32Array).set(b.tiles.array as Float32Array);
    const old = b.mesh.geometry;
    b.mesh.geometry = this.batchGeometry(l.source, b.blades * l.indices, tiles);
    b.tiles = tiles;
    this.retire(old);
  }

  private createMaterial(): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    return extendMaterial(m, this.shared, {
      key: "grass",
      foliage: true,
      keepNormal: true,
      defines: this.cache ? "#define NF_CACHED" : "",
      uniforms: { uPixel: this.pixel, ...this.cache?.uniforms },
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
    this.cache?.dispose();
    this.levels[0]?.batches[0].mesh.material.dispose();
    for (const l of this.levels) for (const b of l.batches) b.mesh.geometry.dispose();
  }
}
