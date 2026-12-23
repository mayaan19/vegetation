import * as THREE from "three";
import type { EngineConfig } from "../core/Config";

const VERTEX = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }";

/** HDR multisampled scene target followed by bloom, light shafts and a filmic grade. */
export class PostPipeline {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private target: THREE.WebGLRenderTarget;
  private mips: THREE.WebGLRenderTarget[] = [];
  private shafts: THREE.WebGLRenderTarget;
  private down: THREE.ShaderMaterial;
  private up: THREE.ShaderMaterial;
  private rays: THREE.ShaderMaterial;
  private grade: THREE.ShaderMaterial;
  private bloom = 0.5;
  private shaftStrength = 0.5;
  private width = 1;
  private height = 1;
  private samples = 4;
  private packed = false;
  private sunPoint = new THREE.Vector3();
  private heading = new THREE.Vector3();
  /** The shaft buffer already holds black, so an off-screen sun needs no pass at all. */
  private shaftsDark = false;
  private exposure = 1;
  /** Multiplier supplied by the engine's eye adaptation. */
  adaptation = 1;

  constructor(private renderer: THREE.WebGLRenderer) {
    this.target = this.sceneTarget(4);
    this.shafts = this.half();
    for (let i = 0; i < 5; i++) this.mips.push(this.half());
    const make = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.NoBlending) =>
      new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending, transparent: blending !== THREE.NoBlending });
    this.down = make(
      `varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uFirst;
      vec3 s( float x, float y ) { return min( texture2D( tMap, vUv + vec2( x, y ) * uTexel ).rgb, vec3( 24.0 ) ); }
      void main() {
        vec3 c = s( 0.0, 0.0 ) * 0.125 + ( s( -1.0, -1.0 ) + s( 1.0, -1.0 ) + s( -1.0, 1.0 ) + s( 1.0, 1.0 ) ) * 0.125
          + ( s( -2.0, 0.0 ) + s( 2.0, 0.0 ) + s( 0.0, -2.0 ) + s( 0.0, 2.0 ) ) * 0.0625 + ( s( -2.0, -2.0 ) + s( 2.0, -2.0 ) + s( -2.0, 2.0 ) + s( 2.0, 2.0 ) ) * 0.03125;
        gl_FragColor = vec4( c, 1.0 );
      }`,
      { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } },
    );
    this.up = make(
      `varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uMix;
      vec3 s( float x, float y ) { return texture2D( tMap, vUv + vec2( x, y ) * uTexel ).rgb; }
      void main() { gl_FragColor = vec4( ( s( 0.0, 0.0 ) * 4.0 + ( s( 1.0, 0.0 ) + s( -1.0, 0.0 ) + s( 0.0, 1.0 ) + s( 0.0, -1.0 ) ) * 2.0 + s( 1.0, 1.0 ) + s( -1.0, 1.0 ) + s( 1.0, -1.0 ) + s( -1.0, -1.0 ) ) / 16.0, uMix ); }`,
      { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uMix: { value: 0.6 } },
      THREE.NormalBlending,
    );
    this.rays = make(
      `varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uSun; uniform float uAmount;
      float hash( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
      void main() {
        vec2 d = ( uSun - vUv ) * 0.86 / 28.0; vec2 p = vUv + d * hash( gl_FragCoord.xy ); vec3 c = vec3( 0.0 ); float w = 1.0, t = 0.0;
        for ( int i = 0; i < 28; i ++ ) { vec3 s = texture2D( tMap, clamp( p, 0.001, 0.999 ) ).rgb; float l = dot( s, vec2( 0.4, 0.3 ).xxy ); c += min( s, vec3( 6.0 ) ) * smoothstep( 0.75, 1.7, l ) * w; t += w; w *= 0.955; p += d; }
        float fall = exp( - length( ( vUv - uSun ) * vec2( 1.5, 1.0 ) ) * 1.7 );
        gl_FragColor = vec4( c / t * fall * uAmount, 1.0 );
      }`,
      { tMap: { value: null }, uSun: { value: new THREE.Vector2() }, uAmount: { value: 0 } },
    );
    this.grade = make(
      `varying vec2 vUv; uniform sampler2D tMap; uniform sampler2D tBloom; uniform sampler2D tRays; uniform vec2 uTexel;
      uniform float uBloom; uniform float uExposure; uniform float uContrast; uniform float uWarmth; uniform float uFrame;
      // Hill's fit of the ACES reference rendering transform.
      vec3 aces( vec3 c ) {
        const mat3 A = mat3( 0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 );
        const mat3 B = mat3( 1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602 );
        c = A * c; c = ( c * ( c + 0.0245786 ) - 0.000090537 ) / ( c * ( 0.983729 * c + 0.4329510 ) + 0.238081 ); return clamp( B * c, 0.0, 1.0 );
      }
      float hash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
      void main() {
        vec3 c = texture2D( tMap, vUv ).rgb;
        // Gentle unsharp mask restores fine leaf contrast lost to resolve filtering.
        vec3 n = texture2D( tMap, vUv + vec2( uTexel.x, 0.0 ) ).rgb + texture2D( tMap, vUv - vec2( uTexel.x, 0.0 ) ).rgb + texture2D( tMap, vUv + vec2( 0.0, uTexel.y ) ).rgb + texture2D( tMap, vUv - vec2( 0.0, uTexel.y ) ).rgb;
        c = max( vec3( 0.0 ), c + clamp( c - n * 0.25, -0.12, 0.12 ) * 0.42 );
        c = mix( c, texture2D( tBloom, vUv ).rgb, uBloom * 0.13 );
        c += texture2D( tRays, vUv ).rgb;
        c *= uExposure;
        vec2 q = vUv - 0.5; c *= 1.0 - dot( q, q ) * 0.42;
        c = aces( c * 1.32 );
        float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
        // Split tone: cool shadows, warm highlights.
        c *= mix( vec3( 0.955, 0.99, 1.045 ), mix( vec3( 1.0 ), vec3( 1.035, 1.0, 0.945 ), uWarmth ), smoothstep( 0.02, 0.6, l ) );
        c = pow( max( c, 0.0 ), vec3( 1.0 / 2.2 ) );
        c = mix( vec3( 0.44 ), c, uContrast );
        c += ( hash( gl_FragCoord.xy + uFrame ) - 0.5 ) * 0.014;
        gl_FragColor = vec4( c, 1.0 );
      }`,
      { tMap: { value: null }, tBloom: { value: null }, tRays: { value: null }, uTexel: { value: new THREE.Vector2() }, uBloom: { value: 0.5 }, uExposure: { value: 1 }, uContrast: { value: 1 }, uWarmth: { value: 0.5 }, uFrame: { value: 0 } },
    );
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.grade);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private sceneTarget(samples: number) {
    // Nothing samples scene depth after the resolve, so only colour is resolved.
    return new THREE.WebGLRenderTarget(this.width, this.height, { ...this.hdr(), samples, resolveDepthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  }

  /** 64-bit colour by default; the performance profile packs the same range into 32 bits. */
  private hdr() {
    return this.packed ? { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type } : { type: THREE.HalfFloatType };
  }

  private half() {
    return new THREE.WebGLRenderTarget(1, 1, { ...this.hdr(), depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  }

  configure(config: EngineConfig) {
    const l = config.lighting;
    this.bloom = l.bloom;
    this.shaftStrength = l.rays;
    this.grade.uniforms.uBloom.value = l.bloom;
    this.exposure = l.exposure;
    this.grade.uniforms.uContrast.value = l.contrast;
    this.grade.uniforms.uWarmth.value = l.warmth;
    const samples = config.performance.antialias ? 4 : 0;
    const packed = config.performance.profile === "performance";
    if (packed !== this.packed) {
      this.packed = packed;
      this.samples = -1;
      for (const t of [...this.mips, this.shafts]) t.dispose();
      this.mips = this.mips.map(() => this.half());
      this.shafts = this.half();
      this.shaftsDark = false;
      this.fit();
    }
    if (samples !== this.samples) {
      this.samples = samples;
      this.target.dispose();
      this.target = this.sceneTarget(samples);
    }
  }

  setSize(width: number, height: number) {
    this.width = Math.max(2, Math.floor(width));
    this.height = Math.max(2, Math.floor(height));
    this.target.setSize(this.width, this.height);
    this.fit();
  }

  private fit() {
    this.mips.forEach((m, i) => m.setSize(Math.max(1, this.width >> (i + 1)), Math.max(1, this.height >> (i + 1))));
    const w = Math.max(1, this.width >> 2);
    const h = Math.max(1, this.height >> 2);
    if (this.shafts.width !== w || this.shafts.height !== h) this.shaftsDark = false;
    this.shafts.setSize(w, h);
  }

  get pixelHeight() {
    return this.height;
  }

  private pass(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, sun: THREE.Vector3) {
    const r = this.renderer;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, camera);
    const shadows = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;

    // Shafts read the second mip; the rest of the chain exists only for bloom.
    const p = this.sunPoint.copy(sun).multiplyScalar(1000).add(camera.position).project(camera);
    const facing = sun.dot(camera.getWorldDirection(this.heading));
    const reach = Math.max(0, 1 - Math.max(0, Math.max(Math.abs(p.x), Math.abs(p.y)) - 0.9) / 1.3);
    const amount = facing > 0 && p.z < 1 ? this.shaftStrength * 0.62 * reach * Math.min(1, facing * 1.6) : 0;
    const depth = this.bloom > 0 ? this.mips.length : amount > 0 ? 2 : 0;
    let source: THREE.WebGLRenderTarget = this.target;
    for (let i = 0; i < depth; i++) {
      const m = this.mips[i];
      this.down.uniforms.tMap.value = source.texture;
      this.down.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      this.pass(this.down, m);
      source = m;
    }
    // Shafts are extracted before the mip chain is blurred back together.
    if (amount > 0 || !this.shaftsDark) {
      this.rays.uniforms.uAmount.value = amount;
      this.rays.uniforms.tMap.value = this.mips[1].texture;
      this.rays.uniforms.uSun.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
      this.pass(this.rays, this.shafts);
      this.shaftsDark = amount <= 0;
    }

    if (this.bloom > 0) {
      const auto = r.autoClear;
      r.autoClear = false;
      for (let i = this.mips.length - 1; i > 0; i--) {
        this.up.uniforms.tMap.value = this.mips[i].texture;
        this.up.uniforms.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
        this.pass(this.up, this.mips[i - 1]);
      }
      r.autoClear = auto;
    }
    const u = this.grade.uniforms;
    u.tMap.value = this.target.texture;
    u.uExposure.value = this.exposure * this.adaptation;
    u.tBloom.value = this.mips[0].texture;
    u.tRays.value = this.shafts.texture;
    u.uTexel.value.set(1 / this.width, 1 / this.height);
    u.uFrame.value = (u.uFrame.value + 1) % 61;
    this.pass(this.grade, null);
    r.shadowMap.autoUpdate = shadows;
  }

  dispose() {
    this.target.dispose();
    this.shafts.dispose();
    for (const m of this.mips) m.dispose();
    for (const m of [this.down, this.up, this.rays, this.grade]) m.dispose();
    this.quad.geometry.dispose();
  }
}
