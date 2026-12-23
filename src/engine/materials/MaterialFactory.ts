import * as THREE from "three";
import { WIND_GLSL } from "../animation/WindShader";
import type { SharedUniforms } from "./SharedUniforms";

export type Uniforms = Record<string, { value: unknown }>;

/** Analytic sky radiance. The dome, the haze and water reflections all evaluate this function. */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyGlow;
uniform vec4 uFog;

vec3 nfSky( vec3 d ) {
  float y = max( d.y, 0.0 );
  float mu = max( dot( d, uSunDir ), 0.0 );
  float air = exp( - y * 4.2 );
  vec3 c = mix( uSkyZenith, uSkyHorizon, air );
  c = mix( c, uSkyHorizon * 1.08, exp( - y * 17.0 ) * 0.6 );
  float mu2 = mu * mu;
  float mie = mu2 * mu2;
  c += uSkyGlow * ( mie * 0.22 * ( 0.35 + air * 0.65 ) + pow( mu, 28.0 ) * 0.34 );
  return c;
}

vec3 nfFog( vec3 color, vec3 world ) {
  vec3 v = world - cameraPosition;
  float d = length( v );
  vec3 r = v / max( d, 1e-3 );
  // Exponential height fog integrated along the view ray.
  float k = uFog.y;
  float a = uFog.x * exp( - k * ( cameraPosition.y - uFog.z ) );
  float slope = r.y * k;
  float optical = a * ( abs( slope ) < 1e-4 ? d : ( 1.0 - exp( - slope * d ) ) / slope );
  // Air close to the viewer stays clear; haze gathers with distance.
  float amount = 1.0 - exp( - max( 0.0, optical ) * smoothstep( 4.0, 130.0, d ) );
  vec3 air = nfSky( normalize( vec3( r.x, abs( r.y ) * 0.4 + 0.015, r.z ) ) );
  // Wavelength-dependent extinction: shadows turn blue before highlights fade.
  vec3 t = vec3( pow( 1.0 - amount, 0.86 ), 1.0 - amount, pow( 1.0 - amount, 1.2 ) );
  return color * t + air * ( 1.0 - t );
}
`;

export const COMMON_GLSL = /* glsl */ `
uniform vec4 uLook;
uniform vec4 uLook2;
varying vec3 vNFWorld;

float nfDither( vec2 p ) {
  return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}
float nfHash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
vec3 nfGrade( vec3 c ) {
  return max( vec3( 0.0 ), mix( vec3( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ), c, uLook.y ) );
}
`;

/** Diffuse wrap, transmitted light and a soft cuticle highlight for thin vegetation. */
export const FOLIAGE_LIGHT_GLSL = /* glsl */ `
float nfTrans = 1.0;
float nfGloss = 0.3;
float nfAO = 1.0;
vec3 nfFace = vec3( 0.0, 0.0, 1.0 );

void RE_Direct_Foliage( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
  float ndl = dot( geometryNormal, directLight.direction );
  float wrap = saturate( ( ndl + 0.28 ) / 1.28 );
  float shade = mix( 0.5, 1.0, nfAO );
  reflectedLight.directDiffuse += directLight.color * wrap * wrap * shade * BRDF_Lambert( material.diffuseColor );

  // Light that enters the far side of the leaf leaves it warmer and greener.
  float through = saturate( dot( - geometryViewDir, directLight.direction ) );
  float lobe = 0.24 + 0.95 * through * through * through;
  float back = saturate( 0.55 - ndl * 0.6 );
  vec3 pigment = material.diffuseColor * vec3( 1.5, 1.42, 0.52 ) + material.diffuseColor * material.diffuseColor * vec3( 1.6, 1.4, 0.3 );
  reflectedLight.directDiffuse += directLight.color * pigment * lobe * back * nfTrans * uLook.w * shade * RECIPROCAL_PI;

  vec3 h = normalize( directLight.direction + geometryViewDir );
  float ndh = saturate( dot( geometryNormal, h ) );
  float fresnel = 0.035 + 0.5 * pow( 1.0 - saturate( dot( h, geometryViewDir ) ), 5.0 );
  float gloss = mix( 9.0, 46.0, nfGloss ) / max( 0.4, uLook2.x );
  reflectedLight.directDiffuse += directLight.color * pow( ndh, gloss ) * fresnel * nfGloss * ( gloss + 8.0 ) * 0.02 * saturate( ndl * 3.0 + 0.2 ) * nfAO;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Foliage
`;

export interface Hooks {
  /** Preprocessor lines that must precede the shared wind code. */
  defines?: string;
  uniforms?: Uniforms;
  vertexPars?: string;
  /** Runs after `objectNormal` is declared. */
  normal?: string;
  /** Runs after `nfWorld` (vec4 world position) is computed and may displace it. */
  position?: string;
  fragmentPars?: string;
  /** Replaces map_fragment; edits `diffuseColor`. */
  color?: string;
  /** Runs after `normal` (view space) is computed. */
  fragmentNormal?: string;
  /** Runs after `roughnessFactor` is computed (standard materials only). */
  roughness?: string;
  /** Replaces the default two-sided normal flip. */
  keepNormal?: boolean;
  /** Runs before the lighting loop. */
  light?: string;
  /** Runs once lighting has been accumulated. */
  afterLight?: string;
  foliage?: boolean;
  /** Dithered distance fade driven by the uniform `uFade`, or by a value each instance looks up itself. */
  fade?: boolean | "instance";
  key: string;
}

const FADE_VERTEX = /* glsl */ `
{
  float nfD = distance( cameraPosition, NF_ORIGIN );
  vNFFade = vec2( smoothstep( uFade.x, uFade.y, nfD ), 1.0 - smoothstep( uFade.z, uFade.w, nfD ) );
  if ( vNFFade.x <= 0.0 || vNFFade.y <= 0.0 ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );
}`;

const replace = (source: string, chunk: string, code: string) => source.replace(`#include <${chunk}>`, code);

/** Injects engine hooks into a stock Three.js material while keeping its lighting and shadows. */
export function extendMaterial<T extends THREE.Material>(material: T, shared: SharedUniforms, hooks: Hooks): T {
  const isDepth = (material as unknown as THREE.MeshDepthMaterial).isMeshDepthMaterial === true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, hooks.uniforms);
    const fade = !isDepth && hooks.fade;
    let v = shader.vertexShader;
    v = replace(
      v,
      "common",
      `#include <common>\n${hooks.defines ?? ""}\n${COMMON_GLSL}\n${WIND_GLSL}\n${fade ? `${fade === "instance" ? "" : "uniform "}vec4 uFade;\nvarying vec2 vNFFade;` : ""}\n#ifdef USE_INSTANCING\n#define NF_ORIGIN instanceMatrix[ 3 ].xyz\n#else\n#define NF_ORIGIN vec3( 0.0 )\n#endif\n${hooks.vertexPars ?? ""}`,
    );
    if (hooks.normal) v = replace(v, "beginnormal_vertex", `#include <beginnormal_vertex>\n${hooks.normal}`);
    v = replace(
      v,
      "project_vertex",
      // Every engine mesh sits at the origin, so the model matrix is never applied. The fourth row of
      // the instance matrix carries aInst, hence the explicit w.
      `#ifdef USE_INSTANCING
vec4 nfWorld = vec4( ( instanceMatrix * vec4( transformed, 1.0 ) ).xyz, 1.0 );
#else
vec4 nfWorld = vec4( transformed, 1.0 );
#endif
${hooks.position ?? ""}
vNFWorld = nfWorld.xyz;
vec4 mvPosition = viewMatrix * nfWorld;
gl_Position = projectionMatrix * mvPosition;
${fade ? FADE_VERTEX : ""}`,
    );
    v = replace(v, "worldpos_vertex", "vec4 worldPosition = nfWorld;");
    shader.vertexShader = v;

    let f = shader.fragmentShader;
    f = replace(f, "common", `#include <common>\n${COMMON_GLSL}\n${isDepth ? "" : SKY_GLSL}\n${fade ? "varying vec2 vNFFade;" : ""}\n${hooks.fragmentPars ?? ""}`);
    if (fade) f = replace(f, "clipping_planes_fragment", "{ float n = nfDither( gl_FragCoord.xy ); if ( n >= vNFFade.y || n < 1.0 - vNFFade.x ) discard; }");
    if (hooks.color) f = replace(f, "map_fragment", hooks.color);
    if (!isDepth) {
      if (hooks.foliage) f = replace(f, "lights_lambert_pars_fragment", `#include <lights_lambert_pars_fragment>\n${FOLIAGE_LIGHT_GLSL}`);
      if (hooks.keepNormal) f = replace(f, "normal_fragment_begin", "float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;\nvec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;");
      if (hooks.fragmentNormal) f = replace(f, "normal_fragment_maps", hooks.fragmentNormal);
      if (hooks.roughness) f = replace(f, "roughnessmap_fragment", `#include <roughnessmap_fragment>\n${hooks.roughness}`);
      if (hooks.light) f = replace(f, "lights_fragment_begin", `${hooks.light}\n#include <lights_fragment_begin>`);
      f = replace(f, "lights_fragment_end", `#include <lights_fragment_end>\n${hooks.afterLight ?? ""}`);
      f = replace(f, "fog_fragment", "gl_FragColor.rgb = nfFog( gl_FragColor.rgb, vNFWorld );");
    }
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => `nf-${hooks.key}-${hooks.fade ? 1 : 0}-${isDepth ? "d" : "c"}`;
  return material;
}

/**
 * Per-instance traits (random, tint, wind response, age) travel in the fourth row of the instance
 * matrix, which an affine transform leaves unused. One 64-byte record replaces two streams of 80.
 */
export const INSTANCE_TRAITS = "#define aInst vec4( instanceMatrix[ 0 ].w, instanceMatrix[ 1 ].w, instanceMatrix[ 2 ].w, instanceMatrix[ 3 ].w )";

/** Shared per-instance plumbing for everything drawn through an InstancePool. */
export const INSTANCE_VERTEX = /* glsl */ `
attribute vec4 aWind;
attribute vec4 aData;
${INSTANCE_TRAITS}
varying vec4 vData;
varying vec4 vInst;
`;
export const INSTANCE_FRAGMENT = /* glsl */ `
varying vec4 vData;
varying vec4 vInst;
`;
