/**
 * Unified wind. A travelling gust field is sampled from a noise texture, so neighbouring plants
 * feel the same gust front at slightly different times and nothing moves in lockstep.
 */
export const WIND_GLSL = /* glsl */ `
#ifndef NF_LEAFY
#define NF_LEAFY 0
#endif
uniform float uTime;
uniform vec2 uWindDir;
uniform vec2 uWindTravel;
uniform float uWindPhase;
uniform vec4 uWind;
uniform vec4 uFlex;
uniform vec4 uWindZones[4];
uniform int uWindZoneCount;
uniform sampler2D uNoise;

// x: wind speed, y: gust intensity, z: veer noise. Callers that never use the direction stop here.
vec3 nfGustAt( vec2 p ) {
  float f = 0.0075 * uWind.z;
  vec2 q = ( p - uWindTravel ) * f;
  float a = textureLod( uNoise, q, 0.0 ).r;
  vec4 b = textureLod( uNoise, q * 3.3 + vec2( 0.37, 0.11 ), 0.0 );
  float gust = smoothstep( 0.36, 0.72, a * 0.68 + b.g * 0.32 );
  float s = uWind.x * ( 0.34 + gust * uWind.y * 1.7 );
  for ( int i = 0; i < uWindZoneCount; i ++ ) {
    vec4 z = uWindZones[ i ];
    if ( z.z > 0.0 ) s *= mix( z.w, 1.0, smoothstep( 0.4, 1.0, distance( p, z.xy ) / z.z ) );
  }
  return vec3( s, gust, b.b );
}
// Unit direction of the veering wind.
vec2 nfVeer( float noise ) {
  float turn = ( noise - 0.5 ) * uWind.w * 2.4;
  float c = cos( turn ), n = sin( turn );
  return vec2( uWindDir.x * c - uWindDir.y * n, uWindDir.x * n + uWindDir.y * c );
}
// xy: wind vector, z: gust intensity at this location.
vec3 nfWindAt( vec2 p ) {
  vec3 g = nfGustAt( p );
  return vec3( nfVeer( g.z ) * g.x, g.y );
}

// Hierarchical tree motion. w = ( height, distance from trunk, branch phase, flutter ).
// NF_LEAFY is a compile-time switch, so wood never pays for flutter.
vec3 nfWindTree( vec3 wp, vec3 origin, vec4 w, vec4 inst ) {
  vec3 wind = nfGustAt( origin.xz );
  float s = wind.x;
  vec2 dir = nfVeer( wind.z );
  float flex = uFlex.x * inst.z;
  float h = max( 0.0, wp.y - origin.y );
  float seed = inst.x * 6.2832;

  // Trunk: slow lean into the wind with a decaying spring-back.
  float slow = uWindPhase * ( 0.62 + inst.x * 0.3 ) + seed;
  float sway = 0.55 + 0.32 * sin( slow ) + 0.13 * sin( slow * 2.17 + 1.3 );
  float bend = s * flex * ( h * h * 0.0021 + h * 0.011 ) * sway;
  vec2 across = vec2( - dir.y, dir.x ) * sin( slow * 1.31 + 2.0 ) * 0.22;
  vec3 offset = vec3( 0.0 );
  offset.xz += ( dir + across ) * bend;
  offset.y -= bend * bend / max( 1.0, h ) * 0.5;

  // Limbs: each primary branch oscillates with its own phase and lag.
  vec2 local = nfGustAt( wp.xz ).xy;
  float ls = local.x;
  float bp = w.z * 6.2832 + seed;
  float t = uWindPhase * ( 1.25 + w.z * 0.9 );
  float reach = w.y * ( 0.6 + w.y * 0.6 );
  float limb = ( sin( t + bp ) * 0.6 + sin( t * 1.9 + bp * 1.7 ) * 0.28 + local.y * 0.7 ) * reach * ls * flex;
  offset += vec3( dir.x * limb * 0.36, sin( t * 0.83 + bp * 2.1 ) * reach * ls * flex * 0.3, dir.y * limb * 0.36 );

#if NF_LEAFY
  // Leaves: fast shallow flutter that travels through the crown.
  float lp = dot( wp, vec3( 2.3, 3.1, 2.7 ) ) + bp * 3.0;
  float ft = uTime * ( 5.2 + 3.0 * w.z );
  float flutter = w.w * uFlex.z * ( 0.012 + ls * 0.075 );
  offset += vec3( sin( ft + lp ), sin( ft * 1.27 + lp * 1.3 ), cos( ft * 0.91 + lp * 0.8 ) ) * flutter;
#endif
  return wp + offset;
}

// Small plants: rooted at the origin, stems bend progressively toward the tip.
vec3 nfWindPlant( vec3 wp, vec3 origin, vec4 w, vec4 inst ) {
  vec3 wind = nfGustAt( wp.xz );
  float s = wind.x;
  vec2 dir = nfVeer( wind.z );
  float h = max( 0.0, wp.y - origin.y );
  float phase = ( inst.x + w.z ) * 6.2832;
  float t = uWindPhase * ( 2.1 + w.z * 1.2 ) + phase;
  float sway = 0.55 + 0.45 * sin( t ) * ( 0.5 + uWind.w * 0.5 );
  float bend = h * w.x * w.x * s * uFlex.y * 0.62 * sway * inst.z;
  bend = min( bend, h * 0.75 );
  vec2 side = vec2( - dir.y, dir.x ) * s * sin( t * 1.37 + 1.0 ) * 0.25 * h * w.x;
  vec3 offset = vec3( dir.x * bend + side.x, - bend * bend / max( 0.05, h ) * 0.45, dir.y * bend + side.y );
  float ft = uTime * ( 6.0 + w.z * 3.0 ) + phase * 2.0 + dot( wp.xz, vec2( 9.0, 7.0 ) );
  offset += vec3( sin( ft ), sin( ft * 1.3 + 1.0 ), cos( ft * 0.9 ) ) * w.w * uFlex.z * ( 0.0015 + s * 0.013 );
  return wp + offset;
}
`;
