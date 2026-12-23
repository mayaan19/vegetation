import * as THREE from "three";
import type { LeafAtlas } from "../vegetation/leaves/LeafAtlas";
import type { LeafType } from "../vegetation/leaves/LeafLibrary";
import type { TreeSpec } from "../vegetation/trees/TreeSpecies";
import { INSTANCE_FRAGMENT, INSTANCE_VERTEX, type Uniforms, extendMaterial } from "./MaterialFactory";
import type { SharedUniforms } from "./SharedUniforms";
import type { SurfaceArrays } from "./TextureBaker";

const TREE_POSITION = /* glsl */ `
vData = aData; vInst = aInst;
nfWorld.xyz = nfWindTree( nfWorld.xyz, NF_ORIGIN, aWind, aInst );
`;

const LEAFY = "#define NF_LEAFY 1";
const vec = (c: readonly number[]) => new THREE.Vector3(c[0], c[1], c[2]);

export type FadeUniform = { value: THREE.Vector4 };
export const makeFade = (): FadeUniform => ({ value: new THREE.Vector4(-2, -1, 1e6, 1e6 + 1) });

// ------------------------------------------------------------------------- bark

export const BARK_GLSL = /* glsl */ `
uniform highp sampler2DArray uBarkTex;
uniform highp sampler2DArray uBarkDetail;
uniform float uBarkLayer;
uniform vec3 uBarkColor;
uniform vec3 uBarkTint;
uniform float uMossy;
uniform sampler2D uNoise;

vec4 nfBark( vec2 uv, vec4 data, vec4 inst, vec3 world, vec3 normalW, out vec4 detail, out float moss ) {
  vec2 q = uv + inst.xy * 7.0;
  vec4 t = texture( uBarkTex, vec3( q, uBarkLayer ) );
  detail = texture( uBarkDetail, vec3( q, uBarkLayer ) );
  vec3 c = uBarkColor * uBarkTint * t.rgb * 2.0;
  vec4 n = texture( uNoise, world.xz * 0.21 + world.y * vec2( 0.13, 0.09 ) );
  c *= mix( 0.8, 1.2, n.g ) * mix( 0.86, 1.14, inst.y );
  // Damp soil splash, then moss on the shaded and upward-facing sides.
  float low = 1.0 - smoothstep( 0.0, 0.22, data.y );
  c = mix( c, c * vec3( 0.7, 0.68, 0.62 ), low * 0.7 );
  float face = saturate( normalW.y * 0.8 + normalW.x * 0.3 - normalW.z * 0.5 + 0.15 );
  moss = smoothstep( 0.42, 0.72, n.r * 0.62 + face * 0.32 + low * 0.34 + ( t.a - 0.5 ) * 0.25 - 0.06 ) * uMossy * uLook2.y;
  c = mix( c, vec3( 0.062, 0.09, 0.02 ) * ( 0.55 + t.a * 1.1 ) * mix( 0.8, 1.35, n.b ), saturate( moss ) * 0.88 );
  return vec4( c, t.a );
}
`;

export function barkUniforms(spec: Pick<TreeSpec, "bark" | "barkColor">, arrays: SurfaceArrays, moss: number): Uniforms {
  return {
    uBarkTex: { value: arrays.albedo },
    uBarkDetail: { value: arrays.detail },
    uBarkLayer: { value: spec.bark },
    uBarkColor: { value: vec(spec.barkColor) },
    uMossy: { value: moss },
  };
}

export function createBarkMaterial(shared: SharedUniforms, uniforms: Uniforms, fade: FadeUniform): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  return extendMaterial(m, shared, {
    key: "bark",
    fade: true,
    uniforms: { ...uniforms, uFade: fade },
    vertexPars: `${INSTANCE_VERTEX}\nvarying vec2 vBarkUv;`,
    position: `${TREE_POSITION}\nvBarkUv = uv;`,
    fragmentPars: `${INSTANCE_FRAGMENT}\nvarying vec2 vBarkUv;\n${BARK_GLSL}`,
    color: /* glsl */ `
      vec4 nfDetail; float nfMoss;
      vec3 nfWN = normalize( cross( dFdx( vNFWorld ), dFdy( vNFWorld ) ) );
      vec4 nfB = nfBark( vBarkUv, vData, vInst, vNFWorld, nfWN, nfDetail, nfMoss );
      diffuseColor.rgb = nfGrade( nfB.rgb );`,
    fragmentNormal: /* glsl */ `
      {
        vec3 q0 = dFdx( - vViewPosition ), q1 = dFdy( - vViewPosition );
        vec2 s0 = dFdx( vBarkUv ), s1 = dFdy( vBarkUv );
        vec3 q1p = cross( q1, normal ), q0p = cross( normal, q0 );
        vec3 T = q1p * s0.x + q0p * s1.x, B = q1p * s0.y + q0p * s1.y;
        float inv = inversesqrt( max( max( dot( T, T ), dot( B, B ) ), 1e-12 ) );
        vec2 d = nfDetail.xy * 2.0 - 1.0;
        float far = 1.0 - smoothstep( 14.0, 60.0, length( vViewPosition ) ) * 0.7;
        normal = normalize( normal + ( T * d.x + B * d.y ) * inv * 1.5 * far * ( 1.0 - nfMoss * 0.5 ) );
      }`,
    roughness: "roughnessFactor = clamp( ( 0.98 - nfB.a * 0.2 ) * uLook2.x, 0.3, 1.0 );",
    afterLight: /* glsl */ `
      float nfA = vData.x * mix( 0.42, 1.0, nfDetail.a );
      reflectedLight.indirectDiffuse *= nfA;
      reflectedLight.directDiffuse *= mix( 0.6, 1.0, nfDetail.a );
      reflectedLight.directSpecular *= 0.5 * nfA;
      reflectedLight.indirectSpecular *= 0.0;`,
  });
}

export function createWoodDepthMaterial(shared: SharedUniforms): THREE.MeshDepthMaterial {
  return extendMaterial(new THREE.MeshDepthMaterial({ shadowSide: THREE.FrontSide, colorWrite: false }), shared, {
    key: "wood-depth",
    vertexPars: `${INSTANCE_VERTEX}`,
    position: TREE_POSITION,
  });
}

// ---------------------------------------------------------------------- foliage

/** Seasonal pigment model shared by sprays, impostors and their bakes. */
export const LEAF_GLSL = /* glsl */ `
uniform sampler2D uLeafTex;
uniform sampler2D uLeafNormal;
uniform vec3 uSpring;
uniform vec3 uSummer;
uniform vec3 uAutumn;
uniform vec4 uLeafTraits; // evergreen, gloss, translucency, hue offset
uniform vec3 uLeafTint;

vec3 nfPigment( float tint, float local ) {
  float s = uLook.x + ( tint - 0.5 ) * 0.24 * uLook.z + ( local - 0.5 ) * 0.16 * uLook.z + uLeafTraits.w;
  vec3 summer = uSummer * mix( vec3( 0.86, 0.92, 0.88 ), vec3( 1.2, 1.08, 1.0 ), local );
  vec3 c = mix( uSpring, summer, smoothstep( 0.02, 0.27, s ) );
  if ( uLeafTraits.x > 0.5 ) return c * mix( vec3( 1.0 ), vec3( 0.95, 0.92, 0.94 ), smoothstep( 0.6, 1.0, s ) );
  vec3 gold = mix( uAutumn, vec3( 0.5, 0.36, 0.05 ), local * 0.6 );
  c = mix( c, mix( summer * vec3( 1.7, 1.25, 0.8 ), gold, smoothstep( 0.55, 0.76, s ) ), smoothstep( 0.46, 0.66, s ) );
  return mix( c, vec3( 0.2, 0.115, 0.05 ), smoothstep( 0.86, 1.08, s ) * 0.8 );
}
// Late in the year deciduous crowns thin out spray by spray.
bool nfShed( float local ) {
  return uLeafTraits.x < 0.5 && fract( local * 13.7 + 0.21 ) < smoothstep( 0.76, 1.0, uLook.x ) * 0.86;
}
float nfCoverage( vec2 uv, float a ) {
  vec2 size = vec2( textureSize( uLeafTex, 0 ) );
  vec2 dx = dFdx( uv * size ), dy = dFdy( uv * size );
  float mip = max( 0.0, 0.5 * log2( max( dot( dx, dx ), dot( dy, dy ) ) ) );
  return a * ( 1.0 + mip * 0.24 );
}
`;

export function leafUniforms(type: LeafType, atlas: LeafAtlas, hue: { value: THREE.Vector4 }): Uniforms {
  return {
    uLeafTex: { value: atlas.color },
    uLeafNormal: { value: atlas.normal },
    uSpring: { value: vec(type.spring) },
    uSummer: { value: vec(type.summer) },
    uAutumn: { value: vec(type.autumn) },
    uLeafTraits: hue,
  };
}

export function createFoliageMaterial(shared: SharedUniforms, uniforms: Uniforms, fade: FadeUniform): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: 0.42, alphaToCoverage: true });
  return extendMaterial(m, shared, {
    key: "foliage",
    fade: true,
    foliage: true,
    keepNormal: true,
    uniforms: { ...uniforms, uFade: fade },
    defines: LEAFY,
    vertexPars: `${INSTANCE_VERTEX}\nvarying vec2 vLeafUv;`,
    position: `${TREE_POSITION}\nvLeafUv = uv;`,
    fragmentPars: `${INSTANCE_FRAGMENT}\nvarying vec2 vLeafUv;\n${LEAF_GLSL}`,
    color: /* glsl */ `
      if ( nfShed( vData.y ) ) discard;
      vec4 nfT = texture2D( uLeafTex, vLeafUv );
      vec4 nfN = texture2D( uLeafNormal, vLeafUv );
      vec3 nfDetail = nfT.rgb * nfT.rgb;
      vec3 nfLeaf = nfPigment( vInst.y, vData.y ) * uLeafTint * nfDetail * 2.0;
      diffuseColor.rgb = nfGrade( mix( nfDetail, nfLeaf, nfN.b ) );
      // Cards seen edge-on dissolve instead of showing as thin slivers.
      vec3 nfPlane = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
      float nfEdge = smoothstep( 0.05, 0.3, abs( dot( nfPlane, normalize( vViewPosition ) ) ) );
      diffuseColor.a = nfCoverage( vLeafUv, nfT.a ) * mix( nfEdge, 1.0, step( 0.5, vData.z ) );`,
    fragmentNormal: /* glsl */ `
      {
        vec3 q0 = dFdx( - vViewPosition ), q1 = dFdy( - vViewPosition );
        vec2 s0 = dFdx( vLeafUv ), s1 = dFdy( vLeafUv );
        vec3 q1p = cross( q1, nfPlane ), q0p = cross( nfPlane, q0 );
        vec3 T = q1p * s0.x + q0p * s1.x, B = q1p * s0.y + q0p * s1.y;
        float inv = inversesqrt( max( max( dot( T, T ), dot( B, B ) ), 1e-12 ) );
        vec2 d = nfN.xy * 2.0 - 1.0;
        vec3 blade = nfPlane * ( dot( nfPlane, normal ) < 0.0 ? - 1.0 : 1.0 );
        normal = normalize( normal * 0.78 + blade * 0.34 + ( T * d.x + B * d.y ) * inv * 0.62 );
      }`,
    light: "nfTrans = uLeafTraits.z * nfN.a; nfGloss = uLeafTraits.y; nfAO = vData.x;",
    afterLight: "reflectedLight.indirectDiffuse *= vData.x;",
  });
}

export function createFoliageDepthMaterial(shared: SharedUniforms, uniforms: Uniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, shadowSide: THREE.DoubleSide, colorWrite: false });
  return extendMaterial(m, shared, {
    key: "foliage-depth",
    uniforms,
    defines: LEAFY,
    vertexPars: `${INSTANCE_VERTEX}\nvarying vec2 vLeafUv;`,
    position: `${TREE_POSITION}\nvLeafUv = uv;`,
    fragmentPars: `${INSTANCE_FRAGMENT}\nvarying vec2 vLeafUv;\n${LEAF_GLSL}`,
    color: "if ( nfShed( vData.y ) || nfCoverage( vLeafUv, texture2D( uLeafTex, vLeafUv ).a ) < 0.45 ) discard;",
  });
}

// ----------------------------------------------------------------- small plants

const PLANT_PARS = /* glsl */ `
attribute vec3 aColor;
varying vec3 vPlantColor;
varying vec2 vPlantUv;
`;
const PLANT_POSITION = /* glsl */ `
vData = aData; vInst = aInst; vPlantColor = aColor * aColor; vPlantUv = uv;
nfWorld.xyz = nfWindPlant( nfWorld.xyz, NF_ORIGIN, aWind, aInst );
`;
/** Serrated pinnae are cut from their geometry so each frond keeps a crisp, lobed margin. */
const PINNA_CUT = /* glsl */ `
if ( abs( vData.y - 0.75 ) < 0.1 ) {
  float u = abs( vPlantUv.x - 0.5 ) * 2.0;
  float lobe = 0.5 + 0.5 * cos( ( vPlantUv.y * 9.0 - u * 1.2 ) * 6.2832 );
  if ( u > 0.42 + 0.58 * lobe && u > 0.3 ) discard;
}`;

export interface PlantLook {
  gloss: number;
  translucency: number;
}

export function createPlantMaterial(shared: SharedUniforms, fade: FadeUniform, look: PlantLook, vine = false): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  return extendMaterial(m, shared, {
    key: vine ? "vine" : "plant",
    fade: true,
    foliage: true,
    keepNormal: true,
    uniforms: { uFade: fade, uPlantLook: { value: new THREE.Vector2(look.gloss, look.translucency) } },
    defines: LEAFY,
    vertexPars: `${INSTANCE_VERTEX}\n${PLANT_PARS}`,
    position: vine ? `${TREE_POSITION} vPlantColor = aColor * aColor; vPlantUv = uv;` : PLANT_POSITION,
    fragmentPars: `${INSTANCE_FRAGMENT}
      varying vec3 vPlantColor; varying vec2 vPlantUv;
      uniform vec2 uPlantLook; uniform vec3 uLeafTint;`,
    color: /* glsl */ `
      ${PINNA_CUT}
      vec3 nfC = vPlantColor;
      float nfKind = vData.y;
      float nfLeafy = step( 0.12, nfKind ) * step( nfKind, 0.9 );
      float nfPetal = step( abs( nfKind - 0.5 ), 0.1 );
      float nfU = abs( vPlantUv.x - 0.5 ) * 2.0;
      if ( nfKind > 0.12 && nfKind < 0.4 ) {
        float rib = smoothstep( 0.16, 0.0, nfU );
        float vein = smoothstep( 0.22, 0.0, abs( fract( vPlantUv.y * 7.0 - nfU * 1.7 ) - 0.5 ) ) * ( 1.0 - nfU );
        nfC *= 0.93 + rib * 0.3 + vein * 0.14;
      }
      // Petals carry fine radial nectar guides.
      nfC *= mix( 1.0, 0.94 + 0.1 * sin( nfU * 21.0 ), nfPetal );
      float nfVary = ( vInst.y - 0.5 ) * uLook.z;
      nfC *= mix( vec3( 1.0 ), vec3( 1.0 + nfVary * 0.4, 1.0 + nfVary * 0.16, 1.0 - nfVary * 0.25 ), 1.0 - nfPetal * 0.6 );
      float nfAutumn = smoothstep( 0.52, 0.92, uLook.x + ( vInst.x - 0.5 ) * 0.3 ) * ( 1.0 - nfPetal ) * step( nfKind, 0.9 );
      nfC = mix( nfC, vec3( dot( nfC, vec3( 0.5, 0.9, 0.3 ) ) ) * vec3( 1.7, 1.05, 0.42 ), nfAutumn * 0.75 );
      diffuseColor.rgb = nfGrade( nfC * mix( vec3( 1.0 ), uLeafTint, ( 1.0 - nfPetal ) * nfLeafy ) );`,
    fragmentNormal: "if ( gl_FrontFacing == false && nfLeafy > 0.5 ) normal = normalize( normal * 0.6 - normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) ) * -0.4 );",
    light: "nfTrans = nfLeafy * uPlantLook.y * mix( 1.0, 0.55, nfPetal ); nfGloss = uPlantLook.x * nfLeafy; nfAO = vData.x;",
    afterLight: "reflectedLight.indirectDiffuse *= vData.x * mix( 0.78, 1.0, vData.x );",
  });
}

export function createPlantDepthMaterial(shared: SharedUniforms): THREE.MeshDepthMaterial {
  return extendMaterial(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, shadowSide: THREE.DoubleSide, colorWrite: false }), shared, {
    key: "plant-depth",
    defines: LEAFY,
    vertexPars: `${INSTANCE_VERTEX}\n${PLANT_PARS}`,
    position: PLANT_POSITION,
    fragmentPars: `${INSTANCE_FRAGMENT} varying vec3 vPlantColor; varying vec2 vPlantUv;`,
    color: PINNA_CUT,
  });
}

// ------------------------------------------------------------------------- rock

export function createRockMaterial(shared: SharedUniforms, ground: SurfaceArrays, color: { value: THREE.Color }, moss: { value: number }, fade: FadeUniform): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  return extendMaterial(m, shared, {
    key: "rock",
    fade: true,
    uniforms: { uFade: fade, uGroundTex: { value: ground.albedo }, uGroundDetail: { value: ground.detail }, uRockColor: color, uRockMoss: moss },
    vertexPars: `${INSTANCE_VERTEX}\nvarying vec3 vRockN;`,
    position: "vData = aData; vInst = aInst; vRockN = normalize( mat3( instanceMatrix ) * objectNormal );",
    fragmentPars: `${INSTANCE_FRAGMENT} varying vec3 vRockN;
      uniform highp sampler2DArray uGroundTex; uniform highp sampler2DArray uGroundDetail;
      uniform vec3 uRockColor; uniform float uRockMoss; uniform sampler2D uNoise;`,
    color: /* glsl */ `
      vec3 nfW = pow( abs( normalize( vRockN ) ), vec3( 5.0 ) ); nfW /= nfW.x + nfW.y + nfW.z;
      vec3 nfP = vNFWorld * 0.42 + vInst.xyx * 5.0;
      vec4 nfTx = texture( uGroundTex, vec3( nfP.zy, 2.0 ) ), nfTy = texture( uGroundTex, vec3( nfP.xz, 2.0 ) ), nfTz = texture( uGroundTex, vec3( nfP.xy, 2.0 ) );
      vec4 nfT = nfTx * nfW.x + nfTy * nfW.y + nfTz * nfW.z;
      vec4 nfDx = texture( uGroundDetail, vec3( nfP.zy, 2.0 ) ), nfDy = texture( uGroundDetail, vec3( nfP.xz, 2.0 ) ), nfDz = texture( uGroundDetail, vec3( nfP.xy, 2.0 ) );
      vec4 nfNo = texture( uNoise, vNFWorld.xz * 0.17 + vNFWorld.y * 0.11 );
      vec3 nfC = uRockColor * nfT.rgb * 2.2 * mix( 0.78, 1.22, vInst.y ) * mix( vec3( 1.05, 1.0, 0.93 ), vec3( 0.95, 1.0, 1.04 ), vInst.x );
      // Grain, dark weathering streaks and pale lichen rosettes break up the smooth faces.
      vec4 nfGrain = texture( uNoise, nfP.xz * 0.9 + nfP.y * 0.7 );
      nfC *= 0.45 + nfGrain.a * 1.1;
      nfC *= mix( 1.0, 0.6, smoothstep( 0.55, 0.72, texture( uNoise, vec2( nfP.x + nfP.z, nfP.y * 0.25 ) * 0.7 ).g ) );
      nfC = mix( nfC, vec3( 0.2, 0.22, 0.15 ) * ( 0.6 + nfGrain.r ), smoothstep( 0.6, 0.66, texture( uNoise, nfP.xy * 0.55 + nfP.z * 0.4 ).r ) * 0.7 );
      float nfMoss = smoothstep( 0.55, 0.8, vRockN.y * 0.45 + nfNo.r * 0.62 + ( nfT.a - 0.5 ) * 0.3 - 0.14 ) * uRockMoss * uLook2.y;
      vec4 nfM = texture( uGroundTex, vec3( nfP.xz * 1.7, 5.0 ) );
      nfC = mix( nfC, vec3( 0.075, 0.105, 0.021 ) * nfM.rgb * 2.4, saturate( nfMoss ) );
      nfC *= mix( 0.62, 1.0, smoothstep( 0.0, 0.5, vData.x ) );
      diffuseColor.rgb = nfGrade( nfC );`,
    fragmentNormal: /* glsl */ `
      {
        vec3 d = vec3( 0.0 );
        d.zy += ( nfDx.xy * 2.0 - 1.0 ) * nfW.x; d.xz += ( nfDy.xy * 2.0 - 1.0 ) * nfW.y; d.xy += ( nfDz.xy * 2.0 - 1.0 ) * nfW.z;
        normal = normalize( normal + mat3( viewMatrix ) * d * 1.9 );
      }`,
    roughness: "roughnessFactor = clamp( ( 0.95 - nfT.a * 0.22 ) * uLook2.x, 0.3, 1.0 );",
    afterLight: "reflectedLight.indirectDiffuse *= vData.x; reflectedLight.indirectSpecular *= 0.0; reflectedLight.directSpecular *= 0.6;",
  });
}
