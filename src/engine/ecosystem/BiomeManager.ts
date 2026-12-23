import { type BiomeId, DEFAULT_CONFIG, type EngineConfig, cloneConfig } from "../core/Config";

type RGB = [number, number, number];

export interface Biome {
  id: BiomeId;
  name: string;
  blurb: string;
  /** Share of land under forest. */
  cover: number;
  /** Canopy trees per 100 square metres of forest. */
  stocking: number;
  climate: { moisture: number; temperature: number };
  trees: [string, number][];
  shrubs: [string, number][];
  plants: [string, number][];
  /** Open ground, alternate open patches, and shaded floor. */
  grass: { open: string; accent: string; shade: string; density: number; shadeDensity: number };
  vines: number;
  /** Linear albedo targets for soil and stone, plus surface character. */
  ground: { soil: RGB; litter: RGB; rock: RGB; sand: number; moss: number; needles: number; bare: number };
  terrain: Partial<EngineConfig["terrain"]>;
  lighting: Partial<EngineConfig["lighting"]>;
  extra?: { materials?: Partial<EngineConfig["materials"]>; distribution?: Partial<EngineConfig["distribution"]>; grass?: Partial<EngineConfig["grass"]>; wind?: Partial<EngineConfig["wind"]> };
}

const GROUND = {
  soil: [0.13, 0.092, 0.058] as RGB,
  litter: [0.118, 0.084, 0.05] as RGB,
  rock: [0.175, 0.166, 0.148] as RGB,
  sand: 0,
  moss: 0.5,
  needles: 0,
  bare: 0.15,
};

const STONES: [string, number][] = [["boulder", 1], ["stone", 1], ["pebbles", 1]];
const WOODFALL: [string, number][] = [["log", 1], ["stump", 1], ["branch", 1], ["leaflitter", 1], ["mushroom", 1], ["paleshroom", 1]];

export const BIOMES: Record<BiomeId, Biome> = {
  temperate: {
    id: "temperate",
    name: "Temperate forest",
    blurb: "Oak, beech and birch around a flowering glade",
    cover: 0.62,
    stocking: 3.4,
    climate: { moisture: 0.02, temperature: 0.55 },
    trees: [["oak", 1], ["beech", 0.8], ["birch", 0.9], ["maple", 0.6], ["sapling", 0.21], ["ancient", 0.05], ["dead", 0.028]],
    shrubs: [["hazel", 1.6], ["bramble", 1.3], ["hawthorn", 1.5]],
    plants: [["fern", 1.5], ["bracken", 1.2], ["daisy", 1.3], ["buttercup", 1.2], ["cornflower", 0.9], ["yarrow", 1], ["lupine", 0.45], ["bluebell", 0.9], ["violet", 0.6], ["poppy", 0.6], ["clover", 0.8], ["creeper", 0.8], ["plantain", 0.6], ["herb", 1], ["seedling", 1], ["moss", 1], ["tussock", 0.8], ...STONES, ...WOODFALL],
    grass: { open: "meadow", accent: "tall", shade: "forestfine", density: 1, shadeDensity: 0.42 },
    vines: 0.4,
    ground: GROUND,
    terrain: {},
    lighting: {},
  },
  woodland: {
    id: "woodland",
    name: "Dense woodland",
    blurb: "Closed beech canopy over fern and moss",
    cover: 0.88,
    stocking: 4.4,
    climate: { moisture: 0.12, temperature: 0.5 },
    trees: [["beech", 1.2], ["oak", 0.8], ["ash", 0.8], ["maple", 0.5], ["sapling", 0.3], ["ancient", 0.1], ["dead", 0.048]],
    shrubs: [["hazel", 1.3], ["bramble", 1.2], ["rhododendron", 0.6]],
    plants: [["fern", 1.7], ["bracken", 0.6], ["bluebell", 1.6], ["violet", 0.7], ["creeper", 1.3], ["herb", 1], ["seedling", 1.2], ["moss", 1.8], ["clover", 0.4], ...STONES, ...WOODFALL],
    grass: { open: "forestfloor", accent: "meadow", shade: "forestfine", density: 0.9, shadeDensity: 0.36 },
    vines: 0.8,
    ground: { ...GROUND, moss: 0.85, bare: 0.2 },
    terrain: { height: 28 },
    lighting: { elevation: 38, haze: 1.5, rays: 0.8 },
    extra: { distribution: { clearing: 0.62 } },
  },
  pine: {
    id: "pine",
    name: "Pine forest",
    blurb: "Resinous plated trunks on a needle floor",
    cover: 0.74,
    stocking: 4.2,
    climate: { moisture: -0.08, temperature: 0.38 },
    trees: [["pine", 1.6], ["spruce", 0.5], ["birch", 0.22], ["sapling", 0.06], ["dead", 0.048]],
    shrubs: [["juniper", 1.3], ["bramble", 0.3]],
    plants: [["bracken", 1.1], ["fern", 0.35], ["yarrow", 0.35], ["violet", 0.4], ["moss", 1.4], ["tussock", 1.2], ["herb", 0.4], ["seedling", 0.5], ["needlelitter", 1.5], ["pinecone", 1.4], ["branch", 1.4], ["log", 1.2], ["stump", 1.2], ["mushroom", 1], ...STONES],
    grass: { open: "forestfine", accent: "meadow", shade: "forestfloor", density: 0.85, shadeDensity: 0.24 },
    vines: 0,
    ground: { ...GROUND, soil: [0.15, 0.105, 0.066], litter: [0.17, 0.1, 0.052], needles: 1, moss: 0.65, bare: 0.3 },
    terrain: { height: 30, ridges: 0.35 },
    lighting: { elevation: 24, warmth: 0.68, haze: 1.3 },
  },
  rainforest: {
    id: "rainforest",
    name: "Tropical rainforest",
    blurb: "Buttressed giants, palms and broad leaves",
    cover: 0.86,
    stocking: 5,
    climate: { moisture: 0.28, temperature: 0.92 },
    trees: [["kapok", 0.8], ["tropical", 1.7], ["palm", 1.3]],
    shrubs: [["tropicalbush", 1.8]],
    plants: [["lushfern", 1.6], ["elephantear", 1.7], ["heliconia", 1.6], ["creeper", 1.4], ["moss", 1.3], ["herb", 0.8], ["paleshroom", 0.8], ["log", 1.3], ["branch", 1], ["leaflitter", 1.2], ["boulder", 0.8], ["stone", 0.7]],
    grass: { open: "tropical", accent: "forestfloor", shade: "tropical", density: 0.9, shadeDensity: 0.35 },
    vines: 1.6,
    ground: { ...GROUND, soil: [0.13, 0.07, 0.04], litter: [0.11, 0.066, 0.034], moss: 1, bare: 0.24 },
    terrain: { height: 26, frequency: 1.15 },
    lighting: { elevation: 46, haze: 2.1, rays: 0.9, warmth: 0.4, clouds: 0.6 },
    extra: { materials: { season: 0.32 }, distribution: { clearing: 0.72 } },
  },
  meadow: {
    id: "meadow",
    name: "Open meadow",
    blurb: "Flower drifts, scattered oaks, a wide sky",
    cover: 0.2,
    stocking: 2.4,
    climate: { moisture: 0.02, temperature: 0.55 },
    trees: [["oak", 1], ["maple", 0.5], ["birch", 0.5], ["ash", 0.4], ["sapling", 0.12]],
    shrubs: [["hawthorn", 1], ["bramble", 0.6], ["hazel", 0.5]],
    plants: [["daisy", 1.5], ["poppy", 1], ["cornflower", 1.3], ["buttercup", 1.5], ["yarrow", 1.1], ["lupine", 0.6], ["clover", 1], ["plantain", 0.6], ["tussock", 1], ["herb", 0.7], ["fern", 0.4], ["leaflitter", 0.4], ...STONES],
    grass: { open: "meadow", accent: "tall", shade: "forestfine", density: 1.1, shadeDensity: 0.6 },
    vines: 0.1,
    ground: { ...GROUND, bare: 0.05, moss: 0.2 },
    terrain: { height: 18, mountains: 0.25 },
    lighting: { elevation: 34, haze: 0.8, clouds: 0.6 },
    extra: { distribution: { clearing: 1.3 }, wind: { strength: 0.55 } },
  },
  alpine: {
    id: "alpine",
    name: "Alpine slopes",
    blurb: "Spires of fir below bare ridges",
    cover: 0.42,
    stocking: 3.4,
    climate: { moisture: 0.0, temperature: 0.2 },
    trees: [["spruce", 1.2], ["fir", 1], ["pine", 0.25], ["aspen", 0.3], ["dead", 0.056]],
    shrubs: [["juniper", 1.6]],
    plants: [["gentian", 1.3], ["mountainavens", 1.3], ["buttercup", 0.4], ["moss", 1], ["tussock", 0.8], ["clover", 0.4], ["pinecone", 0.7], ["needlelitter", 0.8], ["branch", 0.8], ["log", 0.8], ["boulder", 3], ["stone", 2.6], ["pebbles", 2]],
    grass: { open: "alpine", accent: "meadow", shade: "forestfloor", density: 1, shadeDensity: 0.3 },
    vines: 0,
    ground: { ...GROUND, soil: [0.13, 0.1, 0.07], rock: [0.3, 0.295, 0.28], litter: [0.15, 0.095, 0.05], needles: 0.8, bare: 0.3, moss: 0.4 },
    terrain: { height: 52, ridges: 0.6, erosion: 0.8, mountains: 1.25, frequency: 1.1 },
    lighting: { elevation: 35, haze: 0.65, warmth: 0.32, clouds: 0.4 },
  },
  wetland: {
    id: "wetland",
    name: "Wetland",
    blurb: "Reed margins and willows over still water",
    cover: 0.4,
    stocking: 2.4,
    climate: { moisture: 0.24, temperature: 0.55 },
    trees: [["willow", 1.3], ["birch", 0.9], ["ash", 0.6], ["sapling", 0.18], ["dead", 0.12]],
    shrubs: [["bramble", 0.7], ["hazel", 0.5]],
    plants: [["reed", 1.5], ["sedge", 1.5], ["buttercup", 1], ["yarrow", 0.4], ["violet", 0.4], ["fern", 0.7], ["herb", 1], ["moss", 1.2], ["clover", 0.4], ["log", 1.4], ["branch", 0.8], ["mushroom", 0.6], ["stone", 0.8], ["pebbles", 0.6]],
    grass: { open: "wetland", accent: "meadow", shade: "forestfine", density: 1, shadeDensity: 0.55 },
    vines: 0.3,
    ground: { ...GROUND, soil: [0.085, 0.064, 0.042], moss: 0.8, bare: 0.18 },
    terrain: { height: 13, water: 0.6, mountains: 0.15, ridges: 0.1 },
    lighting: { elevation: 21, haze: 2, warmth: 0.6 },
    extra: { distribution: { clearing: 1.25 } },
  },
  mediterranean: {
    id: "mediterranean",
    name: "Mediterranean woodland",
    blurb: "Olive, cypress and lavender on pale soil",
    cover: 0.46,
    stocking: 2.6,
    climate: { moisture: -0.2, temperature: 0.76 },
    trees: [["olive", 1.6], ["cypress", 0.9], ["pine", 0.5], ["cedar", 0.22], ["dead", 0.024]],
    shrubs: [["boxbush", 1.2], ["gorse", 1], ["juniper", 0.7]],
    plants: [["lavender", 2.2], ["poppy", 1], ["yarrow", 0.5], ["deadstalks", 1], ["feathergrass", 0.5], ["herb", 0.3], ["plantain", 0.4], ["boulder", 2.4], ["stone", 2.8], ["pebbles", 2.4], ["branch", 0.6]],
    grass: { open: "dry", accent: "meadow", shade: "dry", density: 0.62, shadeDensity: 0.5 },
    vines: 0,
    ground: { ...GROUND, soil: [0.27, 0.2, 0.128], rock: [0.42, 0.385, 0.32], litter: [0.2, 0.14, 0.08], sand: 0.6, moss: 0, bare: 0.62 },
    terrain: { height: 26, ridges: 0.35 },
    lighting: { elevation: 36, warmth: 0.72, haze: 0.8, clouds: 0.22 },
    extra: { grass: { dryness: 0.55 }, materials: { moss: 0.1 } },
  },
  grassland: {
    id: "grassland",
    name: "Dry grassland",
    blurb: "Feather grass rolling to the horizon",
    cover: 0.07,
    stocking: 1.5,
    climate: { moisture: -0.24, temperature: 0.66 },
    trees: [["ancient", 0.8], ["olive", 0.5], ["dead", 0.16]],
    shrubs: [["gorse", 0.6], ["juniper", 0.6]],
    plants: [["feathergrass", 1.7], ["deadstalks", 1.5], ["poppy", 0.3], ["yarrow", 0.3], ["tussock", 0.5], ["boulder", 1.2], ["stone", 1.4], ["pebbles", 1.4]],
    grass: { open: "dry", accent: "decorative", shade: "dry", density: 1.05, shadeDensity: 0.7 },
    vines: 0,
    ground: { ...GROUND, soil: [0.21, 0.155, 0.095], rock: [0.32, 0.285, 0.23], sand: 0.35, moss: 0, bare: 0.26 },
    terrain: { height: 17, mountains: 0.45 },
    lighting: { elevation: 17, warmth: 0.85, haze: 1.2, clouds: 0.4 },
    extra: { grass: { dryness: 0.65 }, wind: { strength: 0.72 }, distribution: { clearing: 1.2 }, materials: { moss: 0.1 } },
  },
  mixed: {
    id: "mixed",
    name: "Mixed forest",
    blurb: "Conifers and broadleaves turning with autumn",
    cover: 0.66,
    stocking: 3.7,
    climate: { moisture: 0.02, temperature: 0.38 },
    trees: [["maple", 1.1], ["birch", 0.9], ["aspen", 0.8], ["spruce", 0.8], ["fir", 0.4], ["oak", 0.5], ["sapling", 0.15], ["dead", 0.032]],
    shrubs: [["hazel", 1], ["bramble", 0.8], ["juniper", 0.3]],
    plants: [["fern", 1], ["bracken", 1.2], ["yarrow", 0.6], ["violet", 0.3], ["herb", 0.8], ["seedling", 0.9], ["moss", 1.2], ["tussock", 1], ["deadstalks", 0.4], ["creeper", 0.6], ["pinecone", 0.6], ["needlelitter", 0.5], ...STONES, ...WOODFALL, ["leaflitter", 1.6]],
    grass: { open: "meadow", accent: "tall", shade: "forestfine", density: 0.95, shadeDensity: 0.4 },
    vines: 0.3,
    ground: { ...GROUND, litter: [0.2, 0.105, 0.042], needles: 0.3, moss: 0.6 },
    terrain: { height: 30, ridges: 0.35, mountains: 0.6 },
    lighting: { elevation: 22, warmth: 0.72, haze: 1.3 },
    extra: { materials: { season: 0.74 }, grass: { dryness: 0.38 } },
  },
};

export const BIOME_LIST = Object.values(BIOMES);

/** Fresh configuration for a biome. Quality settings and the world seed are preserved. */
export function applyBiome(config: EngineConfig, id: BiomeId): EngineConfig {
  const base = cloneConfig(DEFAULT_CONFIG);
  const biome = BIOMES[id];
  base.biome = id;
  base.seed = config.seed;
  base.performance = { ...config.performance };
  Object.assign(base.terrain, { width: config.terrain.width, depth: config.terrain.depth, resolution: config.terrain.resolution }, biome.terrain);
  Object.assign(base.lighting, biome.lighting, { shadowQuality: config.lighting.shadowQuality });
  Object.assign(base.materials, biome.extra?.materials);
  Object.assign(base.distribution, biome.extra?.distribution);
  Object.assign(base.grass, biome.extra?.grass);
  Object.assign(base.wind, biome.extra?.wind);
  return base;
}
