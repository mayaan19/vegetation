import * as THREE from "three";
import { SKY_GLSL } from "../materials/MaterialFactory";
import type { SharedUniforms } from "../materials/SharedUniforms";

/** Still water with depth-tinted transparency, wind ripples and analytic sky reflection. */
export class Water {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(shared: SharedUniforms) {
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: { ...shared } as Record<string, THREE.IUniform>,
        vertexShader: "varying vec3 vW; void main() { vec4 p = modelMatrix * vec4( position, 1.0 ); vW = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }",
        fragmentShader: `varying vec3 vW; uniform sampler2D uNoise; uniform sampler2D uHeightTex; uniform vec4 uTerrain; uniform float uTime; uniform vec2 uWindDir; uniform vec4 uWind; ${SKY_GLSL}
          float ground( vec2 xz ) {
            vec2 g = clamp( ( xz / uTerrain.xy + 0.5 ) * ( uTerrain.zw - 1.0 ), vec2( 0.0 ), uTerrain.zw - 1.001 );
            ivec2 i = ivec2( g ); vec2 f = g - vec2( i );
            return mix( mix( texelFetch( uHeightTex, i, 0 ).r, texelFetch( uHeightTex, i + ivec2( 1, 0 ), 0 ).r, f.x ), mix( texelFetch( uHeightTex, i + ivec2( 0, 1 ), 0 ).r, texelFetch( uHeightTex, i + ivec2( 1, 1 ), 0 ).r, f.x ), f.y );
          }
          vec2 ripple( vec2 p, float s, float v ) {
            vec2 q = p * s - uWindDir * uTime * v; float e = 1.0 / 128.0;
            float h = texture2D( uNoise, q ).a; return vec2( h - texture2D( uNoise, q + vec2( e, 0.0 ) ).a, h - texture2D( uNoise, q + vec2( 0.0, e ) ).a );
          }
          void main() {
            float depth = max( 0.0, vW.y - ground( vW.xz ) );
            vec3 v = normalize( cameraPosition - vW ); float dist = length( cameraPosition - vW );
            vec2 r = ripple( vW.xz, 0.11, 0.014 ) + ripple( vW.zx + 4.0, 0.29, 0.03 ) * 0.7 + ripple( vW.xz, 0.7, 0.06 ) * 0.35;
            r *= ( 0.35 + uWind.x * 1.7 ) * 0.55 / ( 1.0 + dist * 0.03 );
            vec3 n = normalize( vec3( r.x, 1.0, r.y ) );
            vec3 l = reflect( - v, n ); l.y = abs( l.y );
            float f = 0.02 + 0.98 * pow( 1.0 - max( dot( n, v ), 0.0 ), 5.0 );
            vec3 sky = nfSky( l );
            // Low reflected rays meet the far bank before they reach the sky.
            float bank = smoothstep( 0.3, 0.06, l.y + ( texture2D( uNoise, l.xz * 0.6 ).r - 0.5 ) * 0.3 );
            sky = mix( sky, vec3( 0.03, 0.042, 0.018 ) + sky * 0.14, bank * 0.86 );
            vec3 deep = mix( vec3( 0.05, 0.048, 0.02 ), vec3( 0.012, 0.018, 0.012 ), smoothstep( 0.0, 1.6, depth ) ) * ( 0.4 + uSunColor * 0.2 );
            vec3 c = mix( deep, sky, f );
            vec3 h = normalize( v + uSunDir );
            c += uSunColor * pow( max( dot( n, h ), 0.0 ), 420.0 ) * 2.2;
            float a = smoothstep( 0.0, 0.1, depth ) * mix( 0.5, 0.97, max( f, smoothstep( 0.0, 0.8, depth ) ) );
            gl_FragColor = vec4( nfFog( c, vW ), a );
          }`,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.mesh.renderOrder = 60;
    this.mesh.visible = false;
  }

  setLevel(level: number, width: number, depth: number, visible: boolean) {
    this.mesh.visible = visible;
    this.mesh.scale.set(width, 1, depth);
    this.mesh.position.y = level;
    this.mesh.updateMatrixWorld();
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
