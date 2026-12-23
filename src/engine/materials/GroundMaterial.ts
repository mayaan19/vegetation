import * as THREE from "three";
import { type Uniforms, extendMaterial } from "./MaterialFactory";
import type { SharedUniforms } from "./SharedUniforms";
import type { SurfaceArrays } from "./TextureBaker";

/** Large-scale grass tint shared by blades and by the ground that stands in for them at distance. */
export const GRASS_TINT_GLSL = /* glsl */ `
uniform vec3 uGrassRoot[ 3 ];
uniform vec3 uGrassTip[ 3 ];
uniform vec3 uGrassDry[ 3 ];
uniform vec3 uGrassTint;

// x: accent species share, y: dryness, z: brightness
vec3 nfGrassMacro( vec4 broad, vec4 fine, float moisture ) {
  float accent = smoothstep( 0.52, 0.62, broad.g + ( fine.a - 0.5 ) * 0.22 );
  float dry = saturate( uLook2.z * 1.15 + ( broad.b - 0.5 ) * 1.1 * uLook.z + ( fine.r - 0.5 ) * 0.7 * uLook.z - ( moisture - 0.4 ) * 0.55 + smoothstep( 0.5, 0.95, uLook.x ) * 0.42 );
  return vec3( accent, dry, 1.0 + ( ( fine.g - 0.5 ) * 0.7 + ( broad.r - 0.5 ) * 0.5 ) * uLook.z );
}
`;

export function createGroundMaterial(shared: SharedUniforms, arrays: SurfaceArrays, uniforms: Uniforms, backdrop: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  return extendMaterial(m, shared, {
    key: backdrop ? "ground-far" : "ground",
    uniforms: { ...uniforms, uGroundTex: { value: arrays.albedo }, uGroundDetail: { value: arrays.detail } },
    vertexPars: `varying vec3 vGroundN; ${backdrop ? "attribute float aForest; varying float vForest;" : ""}`,
    position: `vGroundN = objectNormal; ${backdrop ? "vForest = aForest;" : ""}`,
    fragmentPars: /* glsl */ `
      varying vec3 vGroundN; ${backdrop ? "varying float vForest;" : ""}
      uniform highp sampler2DArray uGroundTex; uniform highp sampler2DArray uGroundDetail;
      uniform sampler2D uSurfaceTex; uniform sampler2D uMaskTex; uniform sampler2D uNoise;
      uniform vec4 uTerrain; uniform vec4 uGrassRange; uniform float uWaterLevel;
      uniform vec3 uSoil; uniform vec3 uLitter; uniform vec3 uRock; uniform vec4 uGroundTraits; // sand, moss, needles, forest tone
      uniform vec3 uSoilTint; uniform vec3 uForestColor;
      ${GRASS_TINT_GLSL}
      vec4 nfAlb; vec4 nfDet; float nfTop;

      // Height-aware blend keeps stones and leaves crisp where layers meet.
      void nfLayer( vec2 uv, vec2 dx, vec2 dy, float id, vec3 color, float weight ) {
        // Relief adds at most 0.55, so a layer that starts this far below the current top is buried.
        if ( weight < 0.004 || weight + 0.55 <= nfTop - 0.13 ) return;
        vec4 a = textureGrad( uGroundTex, vec3( uv, id ), dx, dy );
        vec4 d = textureGrad( uGroundDetail, vec3( uv, id ), dx, dy );
        float h = a.a * 0.55 + weight;
        float k = smoothstep( -0.13, 0.13, h - nfTop ) ;
        nfAlb = mix( nfAlb, vec4( color * a.rgb * 2.0, a.a ), k );
        nfDet = mix( nfDet, d, k );
        nfTop = mix( nfTop, h, k );
      }`,
    color: /* glsl */ `
      vec2 nfXZ = vNFWorld.xz;
      float nfDist = length( cameraPosition - vNFWorld );
      vec3 nfGN = normalize( vGroundN );
      vec4 nfBroad = texture2D( uNoise, nfXZ * 0.0062 );
      vec4 nfFine = texture2D( uNoise, nfXZ * 0.041 + 0.17 );
      vec4 nfTiny = texture2D( uNoise, nfXZ * 0.23 + 0.61 );
      ${
        backdrop
          ? /* glsl */ `
      float nfSteep = 1.0 - nfGN.y;
      vec4 nfSurf = vec4( 0.5, 0.5, smoothstep( 0.16, 0.36, nfSteep + ( nfFine.r - 0.5 ) * 0.12 ), 0.4 + ( nfBroad.r - 0.5 ) * 0.4 );
      vec4 nfMask = vec4( ( 1.0 - nfSurf.b ), vForest, vForest * 0.6, 0.0 );`
          : /* glsl */ `
      vec2 nfMuv = ( nfXZ / uTerrain.xy + 0.5 ) * ( ( uTerrain.zw - 1.0 ) / uTerrain.zw ) + 0.5 / uTerrain.zw;
      vec4 nfSurf = texture2D( uSurfaceTex, nfMuv );
      vec4 nfMask = texture2D( uMaskTex, nfMuv );`
      }
      vec2 nfUv = nfXZ * 0.44;
      // Two rotated scales break up tiling.
      vec2 nfUv2 = mat2( 0.8, -0.6, 0.6, 0.8 ) * nfXZ * 0.17 + 0.3;
      float nfPick = smoothstep( 0.42, 0.58, nfFine.b );
      vec2 nfU = nfPick > 0.5 ? nfUv : nfUv2 * 2.2;
      vec2 nfDx = dFdx( nfUv ), nfDy = dFdy( nfUv );

      vec3 nfMacro = nfGrassMacro( nfBroad, nfFine, nfSurf.a );
      float nfShade = smoothstep( 0.3, 0.7, nfMask.g );
      vec3 nfRoot = mix( mix( uGrassRoot[ 0 ], uGrassRoot[ 1 ], nfMacro.x ), uGrassRoot[ 2 ], nfShade );
      vec3 nfTip = mix( mix( uGrassTip[ 0 ], uGrassTip[ 1 ], nfMacro.x ), uGrassTip[ 2 ], nfShade );
      vec3 nfDryC = mix( mix( uGrassDry[ 0 ], uGrassDry[ 1 ], nfMacro.x ), uGrassDry[ 2 ], nfShade );
      vec3 nfSward = mix( mix( nfRoot, nfTip, 0.62 ), nfDryC * 0.72, nfMacro.y * 0.66 ) * nfMacro.z * uGrassTint;

      nfAlb = vec4( uSoil, 0.0 ); nfDet = vec4( 0.5, 0.5, 0.5, 0.9 ); nfTop = -1.0;
      vec3 nfSoilC = uSoil * uSoilTint * mix( 0.78, 1.2, nfFine.r );
      float nfRockW = nfSurf.b;
      nfLayer( nfU, nfDx, nfDy, 1.0, nfSoilC, 0.42 );
      nfLayer( nfUv2 * 2.0, nfDx, nfDy, 7.0, mix( uRock, nfSoilC, 0.4 ) * 1.05, smoothstep( 0.5, 0.75, nfFine.g ) * 0.42 * ( 1.0 - nfMask.b ) );
      nfLayer( nfU, nfDx, nfDy, 4.0, nfSoilC * 1.3, uGroundTraits.x * smoothstep( 0.4, 0.66, nfBroad.b ) * 0.7 );
      nfLayer( nfU * 1.35, nfDx * 1.35, nfDy * 1.35, 6.0, uLitter * mix( 0.78, 1.2, nfTiny.r ), nfMask.b * 0.98 );
      nfLayer( nfU, nfDx, nfDy, 0.0, mix( nfSward, nfDryC * 0.55, 0.36 ) * 0.7, nfMask.r * uGrassRange.z * 0.9 );
      nfLayer( nfU * 1.2, nfDx * 1.2, nfDy * 1.2, 5.0, vec3( 0.078, 0.108, 0.022 ) * mix( 0.8, 1.3, nfTiny.g ), smoothstep( 0.5, 0.74, nfFine.a * 0.5 + nfSurf.a * 0.42 + nfMask.g * 0.24 ) * uGroundTraits.y * uLook2.y * 0.86 );
      nfLayer( nfU, nfDx, nfDy, 3.0, nfSoilC * 0.56, nfMask.a * 0.95 );
      if ( nfRockW > 0.02 ) {
        // Cliffs are projected from the side so strata do not smear.
        vec2 side = abs( nfGN.x ) > abs( nfGN.z ) ? vNFWorld.zy : vNFWorld.xy;
        float cliff = smoothstep( 0.24, 0.42, 1.0 - nfGN.y );
        vec2 ru = mix( nfXZ, side, step( 0.5, cliff ) ) * 0.23;
        nfLayer( ru, dFdx( nfXZ ) * 0.23, dFdy( nfXZ ) * 0.23, 2.0, uRock * mix( 0.8, 1.18, nfBroad.r ), nfRockW * 1.12 );
      }

      // Beyond the blades, the ground itself takes on the averaged colour of the sward.
      float nfFar = smoothstep( uGrassRange.y * 0.55, uGrassRange.x, nfDist );
      float nfCover = saturate( nfMask.r * 1.25 * uGrassRange.z );
      vec3 nfFarGrass = nfSward * mix( 0.8, 1.12, nfTiny.r );
      nfAlb.rgb = mix( nfAlb.rgb, nfFarGrass, nfCover * nfFar * ( 1.0 - nfRockW ) );
      ${backdrop ? "nfAlb.rgb = mix( nfAlb.rgb, uForestColor * mix( 0.7, 1.35, nfTiny.r * 0.5 + nfFine.g * 0.5 ), vForest * ( 1.0 - nfRockW * 0.8 ) * 0.92 );" : ""}
      float nfWet = max( nfMask.a, 1.0 - smoothstep( 0.0, 0.5, vNFWorld.y - uWaterLevel ) );
      nfAlb.rgb *= mix( 1.0, 0.55, nfWet );
      float nfUnder = nfCover * ( 1.0 - nfFar );
      nfAlb.rgb = mix( nfAlb.rgb, nfSward * 0.55, nfUnder * 0.6 * ( 1.0 - nfRockW ) );
      ${backdrop ? "nfAlb.rgb = mix( nfAlb.rgb, vec3( 0.62, 0.66, 0.72 ), smoothstep( 150.0, 235.0, vNFWorld.y + ( nfBroad.g - 0.5 ) * 140.0 + ( nfFine.r - 0.5 ) * 60.0 ) * smoothstep( 0.45, 0.75, nfGN.y ) );" : ""}
      diffuseColor.rgb = nfGrade( nfAlb.rgb );`,
    fragmentNormal: /* glsl */ `
      {
        // Under a sward the thatch relief is mostly hidden; at full strength it read as a woven zig-zag.
        vec2 d = ( nfDet.xy * 2.0 - 1.0 ) * ( 1.0 - smoothstep( 25.0, 110.0, nfDist ) * 0.85 ) * ( 1.0 - nfMask.r * 0.75 );
        normal = normalize( normal + mat3( viewMatrix ) * vec3( d.x, 0.0, d.y ) * 1.35 );
      }`,
    roughness: "roughnessFactor = clamp( mix( 1.0, 0.34, nfWet * 0.85 ) * uLook2.x, 0.12, 1.0 );",
    afterLight: /* glsl */ `
      float nfOcc = nfDet.a * mix( 1.0, 0.5, nfUnder ) * mix( 1.0, 0.72, nfMask.g );
      reflectedLight.indirectDiffuse *= nfOcc;
      reflectedLight.directDiffuse *= mix( 1.0, 0.62, nfUnder ) * mix( 0.7, 1.0, nfDet.a );
      // Outside the shadow map the canopy mask stands in for cast shade.
      reflectedLight.directDiffuse *= mix( 1.0, 1.0 - nfMask.g * 0.72, smoothstep( 60.0, 130.0, nfDist ) );
      reflectedLight.indirectSpecular *= 0.0;
      reflectedLight.directSpecular *= mix( 0.12, 1.0, nfWet );`,
  });
}
