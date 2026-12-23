/**
 * Central configuration object. Every adjustable property of the engine lives here,
 * and `PARAMETERS` describes how each one is presented and which subsystem it invalidates.
 */

export type BiomeId =
  | "temperate"
  | "woodland"
  | "pine"
  | "rainforest"
  | "meadow"
  | "alpine"
  | "wetland"
  | "mediterranean"
  | "grassland"
  | "mixed";

export interface Zone {
  x: number;
  z: number;
  radius: number;
  strength: number;
}

export interface TreeParams {
  height: number;
  width: number;
  trunkRadius: number;
  sizeVariation: number;
  branchCount: number;
  branchAngle: number;
  branchCurvature: number;
  branchTaper: number;
  crownDensity: number;
  leafCount: number;
  leafSize: number;
  leafOrientation: number;
  leafHue: number;
  age: number;
  randomness: number;
  roots: number;
  seed: number;
}

export const DEFAULT_TREE_PARAMS: TreeParams = {
  height: 1,
  width: 1,
  trunkRadius: 1,
  sizeVariation: 1,
  branchCount: 1,
  branchAngle: 0,
  branchCurvature: 1,
  branchTaper: 1,
  crownDensity: 1,
  leafCount: 1,
  leafSize: 1,
  leafOrientation: 0,
  leafHue: 0,
  age: 0.6,
  randomness: 1,
  roots: 1,
  seed: 0,
};

export interface EngineConfig {
  seed: number;
  biome: BiomeId;
  terrain: {
    width: number;
    depth: number;
    resolution: number;
    height: number;
    frequency: number;
    octaves: number;
    amplitude: number;
    warp: number;
    erosion: number;
    ridges: number;
    mountains: number;
    water: number;
  };
  trees: {
    species: string;
    density: number;
    variants: number;
    vines: number;
    /** Per-species overrides, keyed by species id. "all" applies to every species. */
    params: Record<string, Partial<TreeParams>>;
  };
  grass: {
    species: string;
    density: number;
    height: number;
    width: number;
    curvature: number;
    colorVariation: number;
    clusterSize: number;
    randomness: number;
    dryness: number;
  };
  plants: {
    species: string;
    bush: number;
    fern: number;
    flower: number;
    cover: number;
    rocks: number;
    debris: number;
    scale: number;
    patchiness: number;
    speciesDensity: Record<string, number>;
    speciesSeed: Record<string, number>;
  };
  distribution: {
    density: number;
    altitudeMin: number;
    altitudeMax: number;
    slopeMax: number;
    moisture: number;
    temperature: number;
    clustering: number;
    spacing: number;
    clearing: number;
    seed: number;
    exclusions: Zone[];
  };
  wind: {
    direction: number;
    speed: number;
    strength: number;
    gustStrength: number;
    gustFrequency: number;
    turbulence: number;
    treeFlex: number;
    grassFlex: number;
    leafMovement: number;
    zones: Zone[];
  };
  materials: {
    grassTint: string;
    leafTint: string;
    barkTint: string;
    soilTint: string;
    roughness: number;
    colorVariation: number;
    season: number;
    saturation: number;
    moss: number;
    translucency: number;
  };
  lighting: {
    azimuth: number;
    elevation: number;
    intensity: number;
    ambient: number;
    haze: number;
    clouds: number;
    exposure: number;
    warmth: number;
    contrast: number;
    bloom: number;
    rays: number;
    shadowQuality: number;
  };
  performance: {
    /** "quality" is pixel-faithful; "performance" also relaxes refresh rates and buffer precision. */
    profile: Profile;
    lodDistance: number;
    renderDistance: number;
    grassDistance: number;
    maxInstances: number;
    shadowDistance: number;
    shadowInterval: number;
    pixelRatio: number;
    adaptive: boolean;
    culling: boolean;
    antialias: boolean;
  };
}

export type Profile = "quality" | "performance";

export const DEFAULT_CONFIG: EngineConfig = {
  seed: 1847,
  biome: "temperate",
  terrain: {
    width: 384,
    depth: 384,
    resolution: 384,
    height: 24,
    frequency: 1,
    octaves: 6,
    amplitude: 0.46,
    warp: 0.5,
    erosion: 0.5,
    ridges: 0.25,
    mountains: 0.35,
    water: 0,
  },
  trees: { species: "all", density: 1, variants: 3, vines: 0.35, params: {} },
  grass: {
    species: "biome",
    density: 1,
    height: 1,
    width: 1,
    curvature: 1,
    colorVariation: 1,
    clusterSize: 1,
    randomness: 1,
    dryness: 0.2,
  },
  plants: {
    species: "all",
    bush: 1,
    fern: 1,
    flower: 1,
    cover: 1,
    rocks: 1,
    debris: 1,
    scale: 1,
    patchiness: 1,
    speciesDensity: {},
    speciesSeed: {},
  },
  distribution: {
    density: 1,
    altitudeMin: 0,
    altitudeMax: 1,
    slopeMax: 1,
    moisture: 0,
    temperature: 0,
    clustering: 1,
    spacing: 1,
    clearing: 1,
    seed: 0,
    exclusions: [],
  },
  wind: {
    direction: 65,
    speed: 1,
    strength: 0.42,
    gustStrength: 0.6,
    gustFrequency: 1,
    turbulence: 0.5,
    treeFlex: 1,
    grassFlex: 1,
    leafMovement: 1,
    zones: [],
  },
  materials: {
    grassTint: "#ffffff",
    leafTint: "#ffffff",
    barkTint: "#ffffff",
    soilTint: "#ffffff",
    roughness: 1,
    colorVariation: 1,
    season: 0.3,
    saturation: 1,
    moss: 1,
    translucency: 1,
  },
  lighting: {
    azimuth: 38,
    elevation: 31,
    intensity: 1,
    ambient: 1,
    haze: 1,
    clouds: 0.45,
    exposure: 1,
    warmth: 0.5,
    contrast: 1,
    bloom: 0.5,
    rays: 0.5,
    shadowQuality: 2,
  },
  performance: {
    profile: "quality",
    lodDistance: 1,
    renderDistance: 1,
    grassDistance: 1,
    maxInstances: 90000,
    shadowDistance: 110,
    shadowInterval: 2,
    pixelRatio: 1,
    adaptive: true,
    culling: true,
    antialias: true,
  },
};

/** What has to be recomputed when a value changes. */
export type Scope = "live" | "terrain" | "distribution" | "trees" | "plants";

export type Section = Exclude<keyof EngineConfig, "seed" | "biome">;

export interface ParamDef {
  section: Section;
  key: string;
  label: string;
  scope: Scope;
  min?: number;
  max?: number;
  step?: number;
  kind?: "range" | "color" | "toggle";
  unit?: string;
  /** Tree parameter that is stored per selected species. */
  perSpecies?: boolean;
  group?: string;
  hint?: string;
}

const r = (
  section: Section,
  key: string,
  label: string,
  scope: Scope,
  min: number,
  max: number,
  step: number,
  extra: Partial<ParamDef> = {},
): ParamDef => ({ section, key, label, scope, min, max, step, kind: "range", ...extra });

export const PARAMETERS: ParamDef[] = [
  r("terrain", "width", "Width", "terrain", 160, 640, 32, { unit: "m", group: "Extent" }),
  r("terrain", "depth", "Depth", "terrain", 160, 640, 32, { unit: "m", group: "Extent" }),
  r("terrain", "resolution", "Resolution", "terrain", 128, 640, 32, { unit: "cells", group: "Extent" }),
  r("terrain", "height", "Height", "terrain", 0, 80, 1, { unit: "m", group: "Shape" }),
  r("terrain", "frequency", "Noise frequency", "terrain", 0.3, 3, 0.05, { group: "Shape" }),
  r("terrain", "octaves", "Noise octaves", "terrain", 1, 9, 1, { group: "Shape" }),
  r("terrain", "amplitude", "Octave gain", "terrain", 0.2, 0.7, 0.01, { group: "Shape" }),
  r("terrain", "warp", "Domain warping", "terrain", 0, 1.5, 0.05, { group: "Shape" }),
  r("terrain", "ridges", "Ridged noise", "terrain", 0, 1, 0.05, { group: "Geology" }),
  r("terrain", "erosion", "Erosion strength", "terrain", 0, 1.5, 0.05, { group: "Geology" }),
  r("terrain", "mountains", "Horizon mountains", "terrain", 0, 1.5, 0.05, { group: "Geology" }),
  r("terrain", "water", "Water level", "terrain", 0, 1, 0.02, { group: "Geology", hint: "0 is dry" }),

  r("trees", "density", "Tree density", "distribution", 0, 2, 0.05, { group: "Stand" }),
  r("trees", "variants", "Individuals per species", "trees", 1, 5, 1, { group: "Stand" }),
  r("trees", "vines", "Climbing ivy", "distribution", 0, 1, 0.05, { group: "Stand" }),
  r("trees", "height", "Height", "trees", 0.4, 1.8, 0.05, { perSpecies: true, group: "Form" }),
  r("trees", "width", "Crown width", "trees", 0.5, 1.7, 0.05, { perSpecies: true, group: "Form" }),
  r("trees", "trunkRadius", "Trunk radius", "trees", 0.5, 2, 0.05, { perSpecies: true, group: "Form" }),
  r("trees", "age", "Age", "trees", 0.05, 1, 0.05, { perSpecies: true, group: "Form" }),
  r("trees", "sizeVariation", "Size variation", "distribution", 0, 2, 0.05, { perSpecies: true, group: "Form" }),
  r("trees", "roots", "Root flare", "trees", 0, 2, 0.05, { perSpecies: true, group: "Form" }),
  r("trees", "branchCount", "Branch complexity", "trees", 0.4, 1.8, 0.05, { perSpecies: true, group: "Branching" }),
  r("trees", "branchAngle", "Branch angle", "trees", -35, 35, 1, { unit: "°", perSpecies: true, group: "Branching" }),
  r("trees", "branchCurvature", "Branch curvature", "trees", 0, 2.5, 0.05, { perSpecies: true, group: "Branching" }),
  r("trees", "branchTaper", "Branch taper", "trees", 0.6, 1.5, 0.05, { perSpecies: true, group: "Branching" }),
  r("trees", "randomness", "Growth randomness", "trees", 0, 2, 0.05, { perSpecies: true, group: "Branching" }),
  r("trees", "crownDensity", "Crown density", "trees", 0.3, 1.6, 0.05, { perSpecies: true, group: "Foliage" }),
  r("trees", "leafCount", "Leaf density", "trees", 0, 1.8, 0.05, { perSpecies: true, group: "Foliage" }),
  r("trees", "leafSize", "Leaf size", "trees", 0.5, 2, 0.05, { perSpecies: true, group: "Foliage" }),
  r("trees", "leafOrientation", "Leaf droop", "trees", -1, 1, 0.05, { perSpecies: true, group: "Foliage" }),
  r("trees", "leafHue", "Leaf hue shift", "live", -1, 1, 0.05, { perSpecies: true, group: "Foliage" }),
  r("trees", "seed", "Species seed", "trees", 0, 99, 1, { perSpecies: true, group: "Foliage" }),

  r("grass", "density", "Density", "live", 0, 1.6, 0.05, { group: "Sward" }),
  r("grass", "height", "Blade height", "live", 0.3, 2.5, 0.05, { group: "Blade" }),
  r("grass", "width", "Blade width", "live", 0.4, 2.5, 0.05, { group: "Blade" }),
  r("grass", "curvature", "Blade curvature", "live", 0, 2.5, 0.05, { group: "Blade" }),
  r("grass", "clusterSize", "Cluster size", "live", 0.3, 3, 0.05, { group: "Sward" }),
  r("grass", "randomness", "Distribution randomness", "live", 0, 2, 0.05, { group: "Sward" }),
  r("grass", "colorVariation", "Colour variation", "live", 0, 2, 0.05, { group: "Colour" }),
  r("grass", "dryness", "Dryness", "live", 0, 1, 0.02, { group: "Colour" }),

  r("plants", "bush", "Bush density", "distribution", 0, 3, 0.05, { group: "Density" }),
  r("plants", "fern", "Fern density", "distribution", 0, 3, 0.05, { group: "Density" }),
  r("plants", "flower", "Flower density", "distribution", 0, 3, 0.05, { group: "Density" }),
  r("plants", "cover", "Ground cover density", "distribution", 0, 3, 0.05, { group: "Density" }),
  r("plants", "rocks", "Rock density", "distribution", 0, 3, 0.05, { group: "Density" }),
  r("plants", "debris", "Forest litter density", "distribution", 0, 3, 0.05, { group: "Density" }),
  r("plants", "scale", "Plant scale", "distribution", 0.4, 2, 0.05, { group: "Arrangement" }),
  r("plants", "patchiness", "Patchiness", "distribution", 0, 2, 0.05, { group: "Arrangement" }),

  r("distribution", "density", "Global density", "distribution", 0, 2, 0.05, { group: "Ecology" }),
  r("distribution", "clearing", "Central clearing", "distribution", 0, 2.5, 0.05, { group: "Ecology" }),
  r("distribution", "clustering", "Clustering", "distribution", 0, 2, 0.05, { group: "Ecology" }),
  r("distribution", "spacing", "Spacing", "distribution", 0.5, 2, 0.05, { group: "Ecology" }),
  r("distribution", "moisture", "Moisture offset", "terrain", -0.5, 0.5, 0.02, { group: "Climate" }),
  r("distribution", "temperature", "Temperature offset", "distribution", -0.5, 0.5, 0.02, { group: "Climate" }),
  r("distribution", "altitudeMin", "Lowest altitude", "distribution", 0, 1, 0.02, { group: "Limits" }),
  r("distribution", "altitudeMax", "Highest altitude", "distribution", 0, 1, 0.02, { group: "Limits" }),
  r("distribution", "slopeMax", "Slope tolerance", "distribution", 0.2, 2, 0.05, { group: "Limits" }),

  r("wind", "direction", "Direction", "live", 0, 360, 1, { unit: "°", group: "Wind field" }),
  r("wind", "speed", "Speed", "live", 0, 3, 0.05, { group: "Wind field" }),
  r("wind", "strength", "Strength", "live", 0, 1.5, 0.02, { group: "Wind field" }),
  r("wind", "gustStrength", "Gust intensity", "live", 0, 1.5, 0.02, { group: "Gusts" }),
  r("wind", "gustFrequency", "Gust frequency", "live", 0.3, 3, 0.05, { group: "Gusts" }),
  r("wind", "turbulence", "Turbulence", "live", 0, 1.5, 0.02, { group: "Gusts" }),
  r("wind", "treeFlex", "Tree flexibility", "live", 0, 2.5, 0.05, { group: "Response" }),
  r("wind", "grassFlex", "Grass flexibility", "live", 0, 2.5, 0.05, { group: "Response" }),
  r("wind", "leafMovement", "Leaf movement", "live", 0, 2.5, 0.05, { group: "Response" }),

  r("materials", "season", "Season", "live", 0, 1, 0.01, { group: "Year", hint: "Spring to late autumn" }),
  { section: "materials", key: "grassTint", label: "Grass tint", scope: "live", kind: "color", group: "Tints" },
  { section: "materials", key: "leafTint", label: "Leaf tint", scope: "live", kind: "color", group: "Tints" },
  { section: "materials", key: "barkTint", label: "Bark tint", scope: "live", kind: "color", group: "Tints" },
  { section: "materials", key: "soilTint", label: "Soil tint", scope: "live", kind: "color", group: "Tints" },
  r("materials", "colorVariation", "Colour variation", "live", 0, 2, 0.05, { group: "Surface" }),
  r("materials", "saturation", "Saturation", "live", 0, 1.6, 0.02, { group: "Surface" }),
  r("materials", "roughness", "Roughness", "live", 0.4, 1.4, 0.02, { group: "Surface" }),
  r("materials", "translucency", "Leaf translucency", "live", 0, 2, 0.05, { group: "Surface" }),
  r("materials", "moss", "Moss growth", "live", 0, 2, 0.05, { group: "Surface" }),

  r("lighting", "azimuth", "Sun azimuth", "live", 0, 360, 1, { unit: "°", group: "Sun" }),
  r("lighting", "elevation", "Sun elevation", "live", 3, 85, 1, { unit: "°", group: "Sun" }),
  r("lighting", "intensity", "Sun intensity", "live", 0, 2, 0.02, { group: "Sun" }),
  r("lighting", "warmth", "Sun warmth", "live", 0, 1, 0.02, { group: "Sun" }),
  r("lighting", "ambient", "Ambient light", "live", 0, 2, 0.02, { group: "Atmosphere" }),
  r("lighting", "haze", "Haze", "live", 0, 3, 0.05, { group: "Atmosphere" }),
  r("lighting", "clouds", "Cloud cover", "live", 0, 1, 0.02, { group: "Atmosphere" }),
  r("lighting", "rays", "Light shafts", "live", 0, 1.5, 0.05, { group: "Atmosphere" }),
  r("lighting", "exposure", "Exposure", "live", 0.4, 2, 0.02, { group: "Grade" }),
  r("lighting", "contrast", "Contrast", "live", 0.7, 1.4, 0.01, { group: "Grade" }),
  r("lighting", "bloom", "Bloom", "live", 0, 1.5, 0.05, { group: "Grade" }),
  r("lighting", "shadowQuality", "Shadow quality", "live", 0, 3, 1, { group: "Shadows", hint: "0 off, 3 highest" }),

  r("performance", "lodDistance", "Detail distance", "live", 0.4, 2, 0.05, { group: "Distances" }),
  r("performance", "renderDistance", "Rendering distance", "live", 0.3, 2, 0.05, { group: "Distances" }),
  r("performance", "grassDistance", "Grass distance", "live", 0.3, 1.8, 0.05, { group: "Distances" }),
  r("performance", "shadowDistance", "Shadow distance", "live", 30, 220, 5, { unit: "m", group: "Distances" }),
  r("performance", "maxInstances", "Maximum instances", "distribution", 5000, 200000, 5000, { group: "Instancing" }),
  r("performance", "shadowInterval", "Shadow refresh", "live", 1, 6, 1, { unit: "frames", group: "GPU" }),
  r("performance", "pixelRatio", "Render scale", "live", 0.4, 2, 0.05, { group: "GPU" }),
  { section: "performance", key: "adaptive", label: "Adaptive render scale", scope: "live", kind: "toggle", group: "GPU" },
  { section: "performance", key: "antialias", label: "Multisample edges", scope: "live", kind: "toggle", group: "GPU" },
  { section: "performance", key: "culling", label: "Frustum culling", scope: "live", kind: "toggle", group: "Instancing" },
];

export function cloneConfig(c: EngineConfig): EngineConfig {
  return JSON.parse(JSON.stringify(c)) as EngineConfig;
}

/** Merge a possibly partial or older saved configuration onto the defaults. */
export function mergeConfig(source: unknown): EngineConfig {
  const out = cloneConfig(DEFAULT_CONFIG);
  const src = (source ?? {}) as Record<string, unknown>;
  const target = out as unknown as Record<string, unknown>;
  for (const key of Object.keys(target)) {
    const value = src[key];
    if (value === undefined || value === null) continue;
    if (typeof target[key] === "object") {
      if (typeof value === "object") Object.assign(target[key] as object, value);
    } else if (typeof value === typeof target[key]) {
      target[key] = value;
    }
  }
  return out;
}

export function treeParamsFor(config: EngineConfig, species: string): TreeParams {
  return { ...DEFAULT_TREE_PARAMS, ...config.trees.params.all, ...config.trees.params[species] };
}
