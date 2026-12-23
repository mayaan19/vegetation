import * as THREE from "three";

const v4 = () => new THREE.Vector4();
const blank = () => {
  const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1);
  t.needsUpdate = true;
  return t;
};

/**
 * One set of uniform objects referenced by every material, so a single assignment
 * updates wind, atmosphere and terrain sampling across the whole ecosystem.
 */
export function createSharedUniforms() {
  return {
    // Wind
    uTime: { value: 0 },
    uWindDir: { value: new THREE.Vector2(1, 0) },
    uWindTravel: { value: new THREE.Vector2() },
    uWindPhase: { value: 0 },
    /** strength, gust strength, gust frequency, turbulence */
    uWind: { value: new THREE.Vector4(0.4, 0.6, 1, 0.5) },
    /** tree, grass, leaf */
    uFlex: { value: new THREE.Vector4(1, 1, 1, 0) },
    uWindZones: { value: [v4(), v4(), v4(), v4()] },
    /** Zones in use; the shader loop ends here, so a world without zones pays nothing for them. */
    uWindZoneCount: { value: 0 },
    uNoise: { value: blank() as THREE.Texture },
    // Atmosphere
    uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.5) },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uSkyZenith: { value: new THREE.Color(0.2, 0.35, 0.7) },
    uSkyHorizon: { value: new THREE.Color(0.7, 0.8, 0.9) },
    uSkyGlow: { value: new THREE.Color(1, 0.8, 0.5) },
    /** density, height falloff, base height, unused */
    uFog: { value: new THREE.Vector4(0.002, 0.03, 0, 0) },
    // Terrain
    /** width, depth, nx, nz */
    uTerrain: { value: new THREE.Vector4(384, 384, 2, 2) },
    uHeightTex: { value: blank() as THREE.Texture },
    uSurfaceTex: { value: blank() as THREE.Texture },
    uMaskTex: { value: blank() as THREE.Texture },
    uWaterLevel: { value: -1000 },
    // Art direction
    /** season, saturation, colour variation, translucency */
    uLook: { value: new THREE.Vector4(0.3, 1, 1, 1) },
    /** roughness, moss, dryness, unused */
    uLook2: { value: new THREE.Vector4(1, 1, 0.2, 0) },
    uLeafTint: { value: new THREE.Color(1, 1, 1) },
    uBarkTint: { value: new THREE.Color(1, 1, 1) },
    uSoilTint: { value: new THREE.Color(1, 1, 1) },
    uGrassTint: { value: new THREE.Color(1, 1, 1) },
    // Grass palette: open, accent, shade
    uGrassRoot: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
    uGrassTip: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
    uGrassDry: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
    uGrassHead: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
    /** height, width, curvature, stiffness */
    uGrassShape: { value: [v4(), v4(), v4()] },
    /** density, heads, clump, cluster frequency */
    uGrassHabit: { value: [v4(), v4(), v4()] },
    /** end distance, fade start, density scale, distribution randomness */
    uGrassRange: { value: new THREE.Vector4(100, 70, 1, 1) },
  };
}

export type SharedUniforms = ReturnType<typeof createSharedUniforms>;
