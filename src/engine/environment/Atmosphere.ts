import * as THREE from "three";
import { SunLight } from "three/addons/lights/SunLight.js";
import type { EngineConfig } from "../core/Config";
import { SKY_GLSL } from "../materials/MaterialFactory";
import type { SharedUniforms } from "../materials/SharedUniforms";

const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t) as [number, number, number];
const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Sun, sky, haze and ambient light derived from one physical sun position. */
export class Atmosphere {
  readonly group = new THREE.Group();
  readonly sun: SunLight;
  private ambient = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  private dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private clouds = { value: 0.4 };
  readonly direction = new THREE.Vector3(0, 1, 0);

  constructor(private shared: SharedUniforms) {
    this.sun = new SunLight(0xffffff, 4);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 1.6;
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: { ...shared, uClouds: this.clouds } as Record<string, THREE.IUniform>,
        vertexShader: "varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4( mat3( viewMatrix ) ) * vec4( position, 1.0 ); gl_Position = p.xyww; }",
        fragmentShader: `varying vec3 vDir; uniform float uClouds; uniform sampler2D uNoise; uniform vec2 uWindTravel; ${SKY_GLSL}
          float cloud( vec2 p ) {
            vec4 a = texture2D( uNoise, p * 0.052 ); vec4 b = texture2D( uNoise, p * 0.17 + a.rg * 0.12 ); vec4 c = texture2D( uNoise, p * 0.61 );
            return a.r * 0.52 + b.g * 0.31 + c.b * 0.17;
          }
          void main() {
            vec3 d = normalize( vDir );
            vec3 c = nfSky( d );
            float mu = max( dot( d, uSunDir ), 0.0 );
            c += uSunColor * ( smoothstep( 0.99985, 0.99995, mu ) * 14.0 + pow( mu, 900.0 ) * 0.9 );
            if ( d.y > 0.005 && uClouds > 0.001 ) {
              vec2 p = d.xz / ( d.y + 0.16 ) * 2.4 + uWindTravel * 0.0016;
              float cover = mix( 0.66, 0.4, uClouds );
              float n = cloud( p );
              float k = smoothstep( cover, cover + 0.17, n );
              vec2 toSun = normalize( uSunDir.xz + 1e-4 ) * 0.34;
              float lit = clamp( 1.0 - ( cloud( p + toSun ) - n ) * 5.0 - k * 0.3, 0.25, 1.3 );
              vec3 shade = mix( uSkyZenith * 0.9 + uSkyHorizon * 0.32, uSkyHorizon * 0.72 + uSunColor * 0.125, lit );
              shade += uSkyGlow * pow( mu, 7.0 ) * ( 1.0 - k * 0.7 ) * 1.1;
              c = mix( c, shade, k * smoothstep( 0.02, 0.22, d.y ) * 0.9 );
            }
            gl_FragColor = vec4( c, 1.0 );
          }`,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 50;
    this.group.add(this.sun, this.ambient, this.dome);

    // Each cascade has its own caster list; three.js asks for the frustum right before drawing one.
    this.casters.matrixWorldAutoUpdate = false;
    this.casters.add(...this.cascades);
    const shadow = this.sun.shadow;
    const frustum = shadow.getFrustum.bind(shadow);
    shadow.getFrustum = (index = 0) => {
      this.cascades.forEach((g, i) => (g.visible = i === index && !(this.nearOnly && i > 0)));
      return frustum(index);
    };
  }

  /** Shadow proxies live outside the visible scene, so the colour pass never walks or sorts them. */
  readonly casters = new THREE.Scene();
  readonly cascades = [new THREE.Group(), new THREE.Group()];

  private nearOnly = false;

  /**
   * Limits the next shadow pass to the near half of the atlas; the far half keeps its last content.
   * Only valid while camera and sun stand still, because the far cascade is fitted to the view.
   */
  refreshNearOnly(only: boolean) {
    const map = this.sun.shadow.map;
    if (!map) return;
    this.nearOnly = only;
    map.scissor.set(0, 0, map.width / 2, map.height);
    map.scissorTest = only;
  }

  /** Makes the shadow pass draw the caster scene in place of the visible one. */
  attach(renderer: THREE.WebGLRenderer) {
    const pass = renderer.shadowMap as unknown as { render(lights: THREE.Light[], scene: THREE.Object3D, camera: THREE.Camera): void };
    const render = pass.render;
    pass.render = (lights, _scene, camera) => render.call(pass, lights, this.casters, camera);
  }

  /** View depths at which the near cascade ends and the far one starts to blend in. */
  splits(camera: THREE.PerspectiveCamera, distance: number): { nearEnd: number; farStart: number } {
    const near = camera.near;
    const far = Math.max(near + 1e-6, Math.min(distance, camera.far));
    const end = ((near + far) / 2 + near * Math.sqrt(far / near)) / 2;
    return { nearEnd: end, farStart: end - 0.1 * (end - near) };
  }

  configure(config: EngineConfig, minHeight: number) {
    const l = config.lighting;
    const az = (l.azimuth * Math.PI) / 180;
    const el = (l.elevation * Math.PI) / 180;
    this.direction.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    this.sun.position.copy(this.direction);
    const day = smooth(2, 46, l.elevation);
    const low = 1 - smooth(4, 30, l.elevation);
    const warm = l.warmth;

    // Longer optical path through the air at low sun removes blue, then green.
    const beam = mix([1, 0.5, 0.2], mix([1, 0.955, 0.89], [1, 0.87, 0.68], warm), smooth(0, 34, l.elevation));
    const power = (2.2 + 3.1 * smooth(0, 30, l.elevation)) * l.intensity;
    this.sun.color.setRGB(...beam);
    this.sun.intensity = power;
    this.shared.uSunColor.value.setRGB(beam[0] * power, beam[1] * power, beam[2] * power);
    this.shared.uSunDir.value.copy(this.direction);

    const zenith = mix([0.12, 0.2, 0.42], [0.125, 0.27, 0.62], day);
    const horizon = mix(mix([0.6, 0.66, 0.76], [0.82, 0.64, 0.47], low * (0.45 + warm * 0.55)), [0.57, 0.68, 0.79], day * 0.75);
    const glow = mix([1.0, 0.8, 0.56], [1.25, 0.72, 0.34], low * (0.4 + warm * 0.6));
    const k = 0.35 + 0.65 * Math.min(1.3, l.intensity);
    this.shared.uSkyZenith.value.setRGB(zenith[0] * k, zenith[1] * k, zenith[2] * k);
    this.shared.uSkyHorizon.value.setRGB(horizon[0] * k, horizon[1] * k, horizon[2] * k);
    this.shared.uSkyGlow.value.setRGB(glow[0] * k, glow[1] * k, glow[2] * k);

    // Multiple bounces between canopy and ground warm the skylight that reaches vegetation.
    const sky = mix(mix(zenith, horizon, 0.6), [0.5, 0.5, 0.4], 0.42);
    this.ambient.color.setRGB(sky[0], sky[1], sky[2]);
    this.ambient.groundColor.setRGB(0.2 + 0.05 * warm, 0.215, 0.12);
    this.ambient.intensity = 3.1 * l.ambient * (0.6 + 0.4 * k);

    this.shared.uFog.value.set(0.0021 * l.haze, 0.021, minHeight, 0);
    this.clouds.value = l.clouds;
  }

  configureShadows(quality: number, distance: number) {
    const s = this.sun.shadow;
    this.sun.castShadow = quality > 0;
    const size = [512, 1024, 2048, 3072][quality] ?? 2048;
    if (s.mapSize.x !== size || !s.map) {
      s.mapSize.set(size, size);
      s.map?.dispose();
      // three.js would pair the depth texture with an RGBA8 colour texture of equal size that nothing
      // ever samples. A single-channel attachment keeps the framebuffer complete for a quarter of it.
      const [w, h] = [size * 2, size];
      const map = new THREE.WebGLRenderTarget(w, h, { format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      depth.format = THREE.DepthFormat;
      depth.compareFunction = THREE.LessEqualCompare;
      depth.minFilter = depth.magFilter = THREE.LinearFilter;
      map.depthTexture = depth;
      s.map = map;
    }
    s.camera.far = distance;
    s.needsUpdate = true;
  }

  dispose() {
    this.dome.geometry.dispose();
    this.dome.material.dispose();
    this.sun.dispose();
  }
}
