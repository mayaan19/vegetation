import * as THREE from "three";
import { gpuOnlyTexture } from "../rendering/gpu";

/** Tileable noise primitives shared by every procedural surface. */
const TILE_NOISE = /* glsl */ `
float h21( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
vec2 h22( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.xx + q.yz ) * q.zy ); }
float gn( vec2 p, vec2 per, float s ) {
  vec2 i = floor( p ), f = fract( p );
  vec2 u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
  float r[ 4 ];
  for ( int k = 0; k < 4; k ++ ) {
    vec2 o = vec2( float( k & 1 ), float( k >> 1 ) );
    float a = h21( mod( i + o, per ) + s * 17.13 ) * 6.2831;
    r[ k ] = dot( vec2( cos( a ), sin( a ) ), f - o );
  }
  return mix( mix( r[ 0 ], r[ 1 ], u.x ), mix( r[ 2 ], r[ 3 ], u.x ), u.y ) * 1.42;
}
float fbm( vec2 uv, vec2 f, float s, int n ) {
  float a = 0.5, v = 0.0;
  for ( int i = 0; i < n; i ++ ) { v += a * gn( uv * f, f, s + float( i ) ); f *= 2.0; a *= 0.5; }
  return v;
}
// F1, F2, cell id
vec3 voro( vec2 p, vec2 per, float s ) {
  vec2 i = floor( p ), f = fract( p );
  vec3 r = vec3( 9.0, 9.0, 0.0 );
  for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) {
    vec2 g = vec2( float( x ), float( y ) );
    vec2 c = mod( i + g, per ) + s * 7.7;
    float d = length( g + h22( c ) - f );
    if ( d < r.x ) { r.y = r.x; r.x = d; r.z = h21( c + 3.1 ); } else if ( d < r.y ) r.y = d;
  }
  return r;
}
`;

/** Ground layers: thatch, dirt, rock, mud, sand, moss, litter, gravel. Colour is stored around 0.5. */
const GROUND_LAYERS = /* glsl */ `
// Scatter of oriented leaves or blades; returns ( coverage, id, height, along ).
vec4 scatter( vec2 uv, float f, float s, float len, float wid ) {
  vec2 p = uv * f, i = floor( p );
  vec4 best = vec4( 0.0 );
  for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) {
    vec2 g = i + vec2( float( x ), float( y ) );
    vec2 c = mod( g, vec2( f ) ) + s * 13.7;
    vec2 o = h22( c );
    float a = h21( c + 5.0 ) * 6.2831;
    vec2 d = p - g - o;
    d = mat2( cos( a ), - sin( a ), sin( a ), cos( a ) ) * d;
    d.y += d.x * d.x * ( h21( c + 9.0 ) - 0.5 ) * 0.9;
    float t = d.x / len;
    float w = wid * sqrt( max( 0.0, 1.0 - t * t ) ) * ( 1.0 - 0.35 * t );
    float m = smoothstep( 0.0, 0.05, w - abs( d.y ) );
    float z = h21( c + 21.0 );
    if ( m > 0.3 && z > best.z ) best = vec4( m, h21( c + 31.0 ), z, 1.0 - abs( d.y ) / max( w, 1e-3 ) );
  }
  return best;
}
vec4 layer( vec2 uv, int id ) {
  float macro = fbm( uv, vec2( 3.0 ), 1.0, 4 );
  float fine = fbm( uv, vec2( 32.0 ), 2.0, 4 );
  if ( id == 0 ) {
    vec3 c = vec3( 0.34 + macro * 0.14 + fine * 0.12 ); float h = 0.15 + fine * 0.2;
    for ( int k = 0; k < 6; k ++ ) {
      vec4 b = scatter( uv, 11.0 + float( k ) * 3.0, float( k ), 1.35, 0.055 );
      if ( b.x > 0.0 ) { vec3 t = mix( vec3( 0.42, 0.5, 0.4 ), vec3( 0.86, 0.72, 0.52 ), b.y * b.y ); c = mix( c, t * ( 0.5 + b.w * 0.45 ), b.x ); h = mix( h, 0.35 + b.z * 0.5, b.x ); }
    }
    return vec4( c, h );
  }
  if ( id == 1 ) {
    vec3 v = voro( uv * 26.0, vec2( 26.0 ), 1.0 ); vec3 v2 = voro( uv * 70.0, vec2( 70.0 ), 2.0 );
    float crumb = ( 1.0 - v.x ) * 0.4 + ( 1.0 - v2.x ) * 0.25;
    float h = 0.35 + macro * 0.4 + fine * 0.35 + crumb * 0.32;
    float c = 0.4 + macro * 0.3 + fine * 0.35 + ( crumb - 0.35 ) * 0.4;
    vec3 col = c * mix( vec3( 1.04, 1.0, 0.94 ), vec3( 0.92, 0.98, 1.06 ), v.z );
    if ( v2.z > 0.9 && v2.x < 0.36 ) { col = vec3( 0.78, 0.75, 0.7 ) * ( 0.7 + v2.z * 0.3 - v2.x ); h += 0.24; }
    return vec4( col, h );
  }
  if ( id == 2 ) {
    vec2 w = uv + 0.03 * vec2( fbm( uv, vec2( 5.0 ), 3.0, 3 ), fbm( uv, vec2( 5.0 ), 4.0, 3 ) );
    vec3 v = voro( w * 5.0, vec2( 5.0 ), 3.0 ); vec3 v2 = voro( w * 17.0, vec2( 17.0 ), 4.0 );
    float crack = smoothstep( 0.0, 0.055, v.y - v.x ); float hair = smoothstep( 0.0, 0.06, v2.y - v2.x );
    float strata = fbm( w, vec2( 3.0, 22.0 ), 5.0, 4 );
    float h = 0.5 + v.z * 0.16 + strata * 0.34 + fine * 0.2 - ( 1.0 - crack ) * 0.2 - ( 1.0 - hair ) * 0.06;
    float lichen = smoothstep( 0.16, 0.34, fbm( uv, vec2( 9.0 ), 8.0, 5 ) );
    vec3 c = vec3( 0.5 + strata * 0.32 + fine * 0.26 + macro * 0.16 ) * mix( 0.62, 1.0, crack ) * mix( 0.86, 1.0, hair );
    c = mix( c, c * vec3( 1.12, 1.16, 0.98 ) + 0.09, lichen * 0.6 );
    return vec4( c, h );
  }
  if ( id == 3 ) {
    float r = fbm( uv, vec2( 6.0 ), 6.0, 5 ); float pits = smoothstep( 0.3, 0.0, voro( uv * 14.0, vec2( 14.0 ), 6.0 ).x );
    return vec4( vec3( 0.44 + r * 0.32 + fine * 0.13 - pits * 0.1 ), 0.4 + r * 0.55 + fine * 0.12 - pits * 0.22 );
  }
  if ( id == 4 ) {
    float rip = sin( ( uv.y * 14.0 + fbm( uv, vec2( 4.0 ), 7.0, 3 ) * 2.4 ) * 6.2831 ) * 0.5 + 0.5; float grain = h21( floor( uv * 512.0 ) );
    return vec4( vec3( 0.47 + macro * 0.16 + rip * 0.06 + grain * 0.1 ), 0.4 + rip * 0.26 + macro * 0.3 + grain * 0.08 );
  }
  if ( id == 5 ) {
    vec3 v = voro( uv * 40.0, vec2( 40.0 ), 9.0 ); float t = 1.0 - v.x; float lump = fbm( uv, vec2( 7.0 ), 10.0, 4 );
    float h = 0.35 + lump * 0.6 + t * 0.24 + fine * 0.2;
    return vec4( ( 0.3 + t * 0.26 + lump * 0.3 + fine * 0.2 ) * mix( vec3( 0.9, 1.0, 0.8 ), vec3( 1.25, 1.12, 0.7 ), v.z * t ), h );
  }
  if ( id == 6 ) {
    vec3 c = vec3( 0.2 + fine * 0.14 ); float h = 0.08 + fine * 0.1;
    for ( int k = 0; k < 7; k ++ ) {
      vec4 b = scatter( uv, 7.0 + float( k ), float( k ) + 40.0, 0.5, 0.24 );
      if ( b.x > 0.0 ) {
        vec3 t = mix( vec3( 0.36, 0.3, 0.27 ), mix( vec3( 0.72, 0.56, 0.42 ), vec3( 0.95, 0.72, 0.5 ), b.y ), smoothstep( 0.2, 0.8, h21( vec2( b.y * 91.0, 3.0 ) ) ) );
        float rib = smoothstep( 0.86, 0.98, b.w ) * 0.16;
        c = mix( c, t * ( 0.52 + 0.34 * b.w + fine * 0.3 ) + rib, b.x ); h = mix( h, 0.22 + b.z * 0.55 + b.w * 0.14, b.x );
      }
    }
    for ( int k = 0; k < 2; k ++ ) { vec4 b = scatter( uv, 9.0 + float( k ) * 4.0, float( k ) + 60.0, 1.2, 0.035 ); if ( b.x > 0.0 && b.y > 0.45 ) { c = mix( c, vec3( 0.42, 0.34, 0.28 ) * ( 0.5 + b.w * 0.6 ), b.x ); h = mix( h, 0.9, b.x ); } }
    return vec4( c, h );
  }
  vec3 a = voro( uv * 11.0, vec2( 11.0 ), 12.0 ); vec3 b = voro( uv * 27.0, vec2( 27.0 ), 13.0 );
  float d1 = smoothstep( 0.02, 0.3, a.y - a.x ); float d2 = smoothstep( 0.02, 0.3, b.y - b.x );
  float pick = step( 0.42, a.z ); float dome = mix( d2, d1, pick ); float id2 = mix( b.z, a.z, pick );
  return vec4( ( 0.24 + 0.44 * id2 ) * mix( 0.45, 1.0, dome ) * mix( vec3( 1.06, 1.0, 0.92 ), vec3( 0.95, 1.0, 1.05 ), fract( id2 * 7.0 ) ) + fine * 0.1, 0.14 + dome * 0.55 + fine * 0.12 );
}
`;

/** Bark layers: furrowed, plated, papery, smooth, scaly, ringed, fibrous, weathered. */
const BARK_LAYERS = /* glsl */ `
vec4 layer( vec2 uv, int id ) {
  float fine = fbm( uv, vec2( 26.0, 14.0 ), 2.0, 5 );
  float macro = fbm( uv, vec2( 3.0, 2.0 ), 1.0, 4 );
  float wav = fbm( uv, vec2( 4.0, 3.0 ), 9.0, 3 );
  if ( id == 0 ) {
    // Interlacing vertical fissures: zero crossings of stretched noise, broken by short cross-cracks.
    vec2 p = vec2( uv.x + wav * 0.05, uv.y );
    float a = abs( gn( p * vec2( 9.0, 2.0 ) + vec2( 0.0, fine * 0.12 ), vec2( 9.0, 2.0 ), 1.0 ) + fine * 0.16 );
    float b = abs( gn( p * vec2( 17.0, 3.0 ), vec2( 17.0, 3.0 ), 2.0 ) + fine * 0.2 );
    vec3 v = voro( p * vec2( 12.0, 7.0 ), vec2( 12.0, 7.0 ), 1.0 );
    float ridge = smoothstep( 0.02, 0.26, a ) * mix( 0.62, 1.0, smoothstep( 0.0, 0.2, b ) );
    float split = smoothstep( 0.0, 0.07, v.y - v.x );
    float h = ridge * 0.62 + split * 0.13 + fine * 0.24 + 0.08;
    float c = mix( 0.2, 0.54, ridge ) + fine * 0.3 + macro * 0.12 - ( 1.0 - split ) * 0.07;
    return vec4( c * mix( vec3( 1.0 ), vec3( 1.06, 1.0, 0.92 ), v.z ), h );
  }
  if ( id == 1 ) {
    vec2 p = vec2( uv.x + wav * 0.05, uv.y + wav * 0.03 );
    vec3 v = voro( p * vec2( 6.0, 4.0 ), vec2( 6.0, 4.0 ), 3.0 ); float gap = smoothstep( 0.0, 0.13, v.y - v.x );
    float flake = fbm( uv + v.z, vec2( 9.0, 22.0 ), 4.0, 4 );
    float layers = floor( ( flake * 0.5 + 0.5 ) * 5.0 ) / 5.0;
    float h = gap * ( 0.5 + layers * 0.35 + v.z * 0.08 ) + fine * 0.1;
    vec3 c = mix( vec3( 0.17, 0.15, 0.14 ), mix( vec3( 0.6, 0.48, 0.4 ), vec3( 0.7, 0.62, 0.56 ), layers ), gap ) * ( 0.8 + v.z * 0.35 + fine * 0.35 );
    return vec4( c, h );
  }
  if ( id == 2 ) {
    float band = fbm( uv, vec2( 2.0, 26.0 ), 5.0, 4 );
    vec2 q = uv * vec2( 5.0, 26.0 ); vec2 ci = floor( q ); vec2 cf = fract( q ); vec2 r = h22( mod( ci, vec2( 5.0, 26.0 ) ) + 7.0 );
    float len = 0.12 + r.x * 0.36;
    float lent = smoothstep( 0.0, 0.1, len - abs( cf.x - 0.5 ) ) * smoothstep( 0.24, 0.06, abs( cf.y - 0.5 ) ) * step( 0.55, r.y );
    float scar = smoothstep( 0.2, 0.42, fbm( uv, vec2( 3.0, 2.0 ), 6.0, 5 ) );
    float cr = voro( uv * vec2( 12.0, 8.0 ), vec2( 12.0, 8.0 ), 8.0 ).x;
    vec3 c = vec3( 0.56 + band * 0.1 + fine * 0.06 ); c = mix( c, vec3( 0.62, 0.52, 0.42 ), smoothstep( 0.1, 0.4, band ) * 0.35 );
    c = mix( c, vec3( 0.13, 0.115, 0.1 ), lent * 0.8 ); c = mix( c, vec3( 0.1, 0.095, 0.09 ) + cr * 0.12, scar * 0.92 );
    return vec4( c, 0.5 + band * 0.08 - lent * 0.14 + scar * ( cr * 0.4 - 0.1 ) + fine * 0.05 );
  }
  if ( id == 3 ) {
    float ring = fbm( uv, vec2( 2.0, 14.0 ), 7.0, 4 ); float lichen = smoothstep( 0.1, 0.3, fbm( uv, vec2( 5.0, 4.0 ), 8.0, 5 ) );
    float grit = fbm( uv, vec2( 64.0, 90.0 ), 31.0, 3 ); float pock = smoothstep( 0.24, 0.1, voro( uv * vec2( 22.0, 30.0 ), vec2( 22.0, 30.0 ), 33.0 ).x );
    float fold = smoothstep( 0.05, 0.0, abs( fbm( uv, vec2( 1.0, 9.0 ), 35.0, 4 ) ) );
    vec3 c = vec3( 0.52 + ring * 0.07 + fine * 0.1 + macro * 0.22 + grit * 0.07 - pock * 0.08 - fold * 0.07 ); c = mix( c, c * vec3( 0.95, 1.0, 0.8 ) + 0.06, lichen * 0.7 );
    return vec4( c, 0.5 + ring * 0.07 + fine * 0.08 + grit * 0.05 + lichen * 0.06 - pock * 0.12 - fold * 0.12 );
  }
  if ( id == 4 ) {
    vec3 v = voro( ( uv + wav * 0.02 ) * vec2( 14.0, 13.0 ), vec2( 14.0, 13.0 ), 11.0 ); float s = smoothstep( 0.0, 0.2, v.y - v.x );
    float h = s * ( 0.45 + v.z * 0.34 ) + fine * 0.16; return vec4( vec3( mix( 0.27, 0.54, s ) + ( v.z - 0.5 ) * 0.22 + fine * 0.26 + macro * 0.1 ) * mix( vec3( 1.0 ), vec3( 1.1, 0.97, 0.88 ), v.z ), h );
  }
  if ( id == 5 ) {
    float y = uv.y * 8.0 + wav * 0.12; float r = fract( y ); float lip = smoothstep( 0.0, 0.16, r ) * smoothstep( 1.0, 0.8, r );
    float fib = fbm( uv, vec2( 40.0, 6.0 ), 12.0, 3 );
    return vec4( vec3( mix( 0.24, 0.52, lip ) + fib * 0.24 + macro * 0.14 ), lip * 0.55 + r * 0.16 + fib * 0.18 );
  }
  if ( id == 6 ) {
    vec2 p = vec2( uv.x + wav * 0.06, uv.y ); float s = fbm( p, vec2( 20.0, 2.0 ), 13.0, 5 ); vec3 v = voro( p * vec2( 17.0, 2.0 ), vec2( 17.0, 2.0 ), 14.0 );
    float g = smoothstep( 0.0, 0.28, v.y - v.x );
    return vec4( vec3( mix( 0.26, 0.52, g ) + s * 0.36 + fine * 0.12 ) * mix( vec3( 1.0 ), vec3( 1.12, 0.98, 0.88 ), v.z ), g * 0.5 + s * 0.34 + 0.12 );
  }
  float s = fbm( vec2( uv.x + wav * 0.05, uv.y ), vec2( 26.0, 2.0 ), 15.0, 5 ); float crack = smoothstep( 0.05, 0.14, abs( fbm( uv, vec2( 7.0, 1.0 ), 16.0, 3 ) ) );
  return vec4( vec3( 0.52 + s * 0.4 + macro * 0.16 ) * mix( 0.34, 1.0, crack ), 0.34 + s * 0.34 + crack * 0.24 );
}
`;

export interface SurfaceArrays {
  /** rgb detail around 0.5, height in alpha. */
  albedo: THREE.DataArrayTexture;
  /** normal.xy, height, cavity. */
  detail: THREE.DataArrayTexture;
}

/** Evaluates procedural surfaces on the GPU once, then keeps them as mipmapped texture arrays. */
export class TextureBaker {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));

  constructor(private renderer: THREE.WebGLRenderer) {
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private render(size: number, body: string, layers: number): Uint8Array[] {
    const target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
    const material = new THREE.ShaderMaterial({
      uniforms: { uLayer: { value: 0 } },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
      fragmentShader: `varying vec2 vUv; uniform int uLayer;\n${TILE_NOISE}\n${body}\nvoid main() { gl_FragColor = clamp( layer( vUv, uLayer ), 0.0, 1.0 ); }`,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.quad.material = material;
    const previous = this.renderer.getRenderTarget();
    const out: Uint8Array[] = [];
    for (let i = 0; i < layers; i++) {
      material.uniforms.uLayer.value = i;
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.scene, this.camera);
      const pixels = new Uint8Array(size * size * 4);
      this.renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
      out.push(pixels);
    }
    this.renderer.setRenderTarget(previous);
    target.dispose();
    material.dispose();
    return out;
  }

  private array(size: number, body: string, layers: number, relief: number): SurfaceArrays {
    const pages = this.render(size, body, layers);
    const albedo = new Uint8Array(size * size * 4 * layers);
    const detail = new Uint8Array(size * size * 4 * layers);
    const m = size - 1;
    pages.forEach((page, l) => {
      const offset = l * size * size * 4;
      albedo.set(page, offset);
      const h = (x: number, y: number) => page[((y & m) * size + (x & m)) * 4 + 3];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = (h(x - 1, y) - h(x + 1, y)) * relief;
          const dy = (h(x, y - 1) - h(x, y + 1)) * relief;
          const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
          const around = (h(x - 5, y) + h(x + 5, y) + h(x, y - 5) + h(x, y + 5)) / 4;
          const k = offset + (y * size + x) * 4;
          detail[k] = (dx * inv * 0.5 + 0.5) * 255;
          detail[k + 1] = (dy * inv * 0.5 + 0.5) * 255;
          detail[k + 2] = h(x, y);
          detail[k + 3] = Math.max(0, Math.min(255, 215 + (h(x, y) - around) * 1.8));
        }
      }
    });
    const make = (data: Uint8Array) => {
      const t = new THREE.DataArrayTexture(data as Uint8Array<ArrayBuffer>, size, size, layers);
      t.format = THREE.RGBAFormat;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      t.needsUpdate = true;
      return gpuOnlyTexture(t);
    };
    return { albedo: make(albedo), detail: make(detail) };
  }

  ground(size = 512): SurfaceArrays {
    return this.array(size, GROUND_LAYERS, 8, 0.02);
  }

  bark(size = 512): SurfaceArrays {
    return this.array(size, BARK_LAYERS, 8, 0.026);
  }

  /** Four independent tileable fractal fields used for wind, tinting and masks. */
  noise(size = 256): THREE.DataTexture {
    const [pixels] = this.render(
      size,
      `vec4 layer( vec2 uv, int id ) {
        return vec4( fbm( uv, vec2( 4.0 ), 1.0, 5 ), fbm( uv, vec2( 5.0 ), 21.0, 5 ), fbm( uv, vec2( 6.0 ), 41.0, 4 ), fbm( uv, vec2( 16.0 ), 61.0, 4 ) ) * 0.72 + 0.5;
      }`,
      1,
    );
    const t = new THREE.DataTexture(pixels as Uint8Array<ArrayBuffer>, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }

  dispose() {
    this.quad.geometry.dispose();
  }
}
