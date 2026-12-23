/** Species library. Each species carries its own growth habit, bark, foliage and ecology. */

export type CrownShape = "dome" | "ovoid" | "cone" | "umbrella" | "column" | "irregular" | "weeping" | "mound";

/** Bark texture layers, in the order baked by TextureBaker. */
export const BARK = { furrowed: 0, plated: 1, papery: 2, smooth: 3, scaly: 4, ringed: 5, fibrous: 6, weathered: 7 } as const;

export interface TreeSpec {
  id: string;
  name: string;
  habit: "broadleaf" | "conifer" | "palm";
  shrub?: boolean;
  height: number;
  /** Crown radius in metres at default size. */
  radius: number;
  crownBase: number;
  crown: CrownShape;
  trunkRadius: number;
  /** Fraction of tree height the leader keeps before dissolving into the crown. */
  leader: number;
  stems: number;
  attractors: number;
  step: number;
  gnarl: number;
  /** Upward (positive) or downward growth tendency. */
  tropism: number;
  /** Conifer whorls: spacing in metres, branches per whorl, elevation at base and top in degrees. */
  whorl?: { spacing: number; count: number; low: number; high: number; sag: number; upturn: number };
  flare: number;
  buttress: number;
  roots: number;
  leaf: string | null;
  sprays: number;
  spraySize: number;
  droop: number;
  looseLeaves: number;
  bark: number;
  /** Linear RGB bark tint. */
  barkColor: [number, number, number];
  /** Trunk stiffness response to wind. */
  flexibility: number;
  /** Seasonal colour offset so neighbours do not turn in lockstep. */
  hue: number;
}

const tree = (id: string, name: string, o: Partial<TreeSpec>): TreeSpec => ({
  id,
  name,
  habit: "broadleaf",
  height: 13,
  radius: 5,
  crownBase: 0.28,
  crown: "ovoid",
  trunkRadius: 0.3,
  leader: 0.5,
  stems: 1,
  attractors: 1000,
  step: 0.42,
  gnarl: 0.25,
  tropism: 0.12,
  flare: 0.6,
  buttress: 0,
  roots: 4,
  leaf: "beech",
  sprays: 2600,
  spraySize: 0.95,
  droop: 0.15,
  looseLeaves: 1400,
  bark: BARK.furrowed,
  barkColor: [0.2, 0.165, 0.13],
  flexibility: 1,
  hue: 0,
  ...o,
});

const shrub = (id: string, name: string, o: Partial<TreeSpec>): TreeSpec =>
  tree(id, name, {
    shrub: true,
    height: 1.8,
    radius: 1.2,
    crownBase: 0.08,
    crown: "mound",
    trunkRadius: 0.035,
    leader: 0.45,
    stems: 5,
    attractors: 210,
    step: 0.14,
    gnarl: 0.4,
    tropism: 0.1,
    flare: 0.1,
    roots: 0,
    sprays: 330,
    spraySize: 0.42,
    droop: 0.1,
    looseLeaves: 160,
    bark: BARK.smooth,
    barkColor: [0.17, 0.13, 0.095],
    flexibility: 1.6,
    ...o,
  });

export const TREES: Record<string, TreeSpec> = Object.fromEntries(
  [
    tree("oak", "Oak", { height: 14, radius: 6.8, crownBase: 0.24, crown: "dome", trunkRadius: 0.46, leader: 0.4, gnarl: 0.5, attractors: 1250, step: 0.46, tropism: 0.02, leaf: "oak", sprays: 3300, spraySize: 1, flare: 0.85, roots: 6, bark: BARK.furrowed, barkColor: [0.2, 0.168, 0.13], flexibility: 0.7 }),
    tree("maple", "Maple", { height: 14.5, radius: 5.2, crownBase: 0.25, crown: "ovoid", trunkRadius: 0.32, leader: 0.55, attractors: 1150, tropism: 0.16, leaf: "maple", sprays: 2900, spraySize: 0.95, bark: BARK.furrowed, barkColor: [0.23, 0.2, 0.165], hue: 0.08 }),
    tree("beech", "Beech", { height: 19, radius: 6, crownBase: 0.27, crown: "ovoid", trunkRadius: 0.42, leader: 0.6, attractors: 1350, step: 0.5, gnarl: 0.2, tropism: 0.14, leaf: "beech", sprays: 3400, spraySize: 1.05, flare: 0.8, roots: 7, bark: BARK.smooth, barkColor: [0.3, 0.29, 0.26], flexibility: 0.75 }),
    tree("birch", "Silver birch", { height: 15.5, radius: 3, crownBase: 0.3, crown: "ovoid", trunkRadius: 0.17, leader: 0.93, attractors: 620, step: 0.36, gnarl: 0.34, tropism: 0.1, leaf: "birch", sprays: 1500, spraySize: 0.66, looseLeaves: 800, droop: 0.85, flare: 0.35, roots: 3, bark: BARK.papery, barkColor: [0.55, 0.535, 0.49], flexibility: 1.35, hue: 0.12 }),
    tree("aspen", "Aspen", { height: 15, radius: 2.7, crownBase: 0.42, crown: "ovoid", trunkRadius: 0.15, leader: 0.94, attractors: 800, step: 0.36, gnarl: 0.18, tropism: 0.24, leaf: "aspen", sprays: 2000, spraySize: 0.8, flare: 0.3, roots: 2, bark: BARK.papery, barkColor: [0.5, 0.51, 0.42], flexibility: 1.35, hue: 0.16 }),
    tree("willow", "Weeping willow", { height: 11, radius: 5.8, crownBase: 0.26, crown: "weeping", trunkRadius: 0.42, leader: 0.42, attractors: 950, gnarl: 0.4, tropism: 0.02, leaf: "willow", sprays: 3600, spraySize: 1.25, droop: 1.35, flare: 0.7, roots: 6, bark: BARK.furrowed, barkColor: [0.23, 0.2, 0.15], flexibility: 1.3 }),
    tree("pine", "Scots pine", { habit: "conifer", height: 18, radius: 3.7, crownBase: 0.52, crown: "irregular", trunkRadius: 0.29, leader: 1, gnarl: 0.3, whorl: { spacing: 0.52, count: 4, low: 4, high: 42, sag: 0.08, upturn: 0.55 }, leaf: "pine", sprays: 2300, spraySize: 0.82, droop: -0.2, flare: 0.4, roots: 4, looseLeaves: 0, bark: BARK.plated, barkColor: [0.33, 0.19, 0.115], flexibility: 0.9 }),
    tree("spruce", "Norway spruce", { habit: "conifer", height: 21, radius: 3.5, crownBase: 0.05, crown: "cone", trunkRadius: 0.27, leader: 1, gnarl: 0.08, whorl: { spacing: 0.46, count: 5, low: -20, high: 42, sag: 0.32, upturn: 0.42 }, leaf: "spruce", sprays: 3600, spraySize: 1.0, droop: 0.5, flare: 0.45, roots: 5, looseLeaves: 0, bark: BARK.scaly, barkColor: [0.21, 0.15, 0.115], flexibility: 1 }),
    tree("fir", "Silver fir", { habit: "conifer", height: 18, radius: 2.9, crownBase: 0.05, crown: "cone", trunkRadius: 0.25, leader: 1, gnarl: 0.06, whorl: { spacing: 0.44, count: 5, low: -4, high: 34, sag: 0.1, upturn: 0.12 }, leaf: "fir", sprays: 3300, spraySize: 0.88, droop: 0.08, flare: 0.35, roots: 3, looseLeaves: 0, bark: BARK.scaly, barkColor: [0.27, 0.25, 0.22], flexibility: 0.9 }),
    tree("cedar", "Cedar", { habit: "conifer", height: 16, radius: 6.4, crownBase: 0.14, crown: "umbrella", trunkRadius: 0.46, leader: 1, gnarl: 0.22, whorl: { spacing: 1.0, count: 4, low: 2, high: 24, sag: 0.1, upturn: 0.08 }, leaf: "cedar", sprays: 3500, spraySize: 0.95, droop: -0.05, flare: 0.6, roots: 5, looseLeaves: 0, bark: BARK.fibrous, barkColor: [0.23, 0.18, 0.14], flexibility: 0.6 }),
    tree("cypress", "Italian cypress", { habit: "conifer", height: 13, radius: 1.35, crownBase: 0.03, crown: "column", trunkRadius: 0.17, leader: 1, gnarl: 0.06, whorl: { spacing: 0.24, count: 6, low: 58, high: 76, sag: 0, upturn: 0.3 }, leaf: "cypress", sprays: 3400, spraySize: 0.86, droop: -1.1, flare: 0.25, roots: 0, looseLeaves: 0, bark: BARK.fibrous, barkColor: [0.24, 0.19, 0.15], flexibility: 0.8 }),
    tree("palm", "Palm", { habit: "palm", height: 10, radius: 3.6, crownBase: 0.9, trunkRadius: 0.17, leaf: "palm", sprays: 24, spraySize: 3.6, flare: 0.75, roots: 0, looseLeaves: 0, bark: BARK.ringed, barkColor: [0.3, 0.26, 0.21], flexibility: 1.3 }),
    tree("kapok", "Rainforest canopy tree", { height: 25, radius: 7.2, crownBase: 0.58, crown: "umbrella", trunkRadius: 0.48, leader: 0.7, attractors: 1050, step: 0.56, gnarl: 0.28, tropism: 0.1, leaf: "canopy", sprays: 3100, spraySize: 1.3, flare: 1.4, buttress: 1, roots: 5, bark: BARK.smooth, barkColor: [0.27, 0.25, 0.21], flexibility: 0.7 }),
    tree("tropical", "Tropical broadleaf", { height: 9, radius: 3.4, crownBase: 0.3, crown: "ovoid", trunkRadius: 0.15, leader: 0.7, attractors: 520, step: 0.4, gnarl: 0.3, leaf: "tropical", sprays: 1500, spraySize: 1.25, droop: 0.42, flare: 0.5, roots: 3, bark: BARK.smooth, barkColor: [0.24, 0.21, 0.16], flexibility: 1.2 }),
    tree("ash", "Ash", { height: 17, radius: 5, crownBase: 0.36, crown: "ovoid", trunkRadius: 0.3, leader: 0.6, attractors: 950, step: 0.46, tropism: 0.24, leaf: "ash", sprays: 2700, spraySize: 1.05, droop: 0.25, bark: BARK.furrowed, barkColor: [0.27, 0.25, 0.205], hue: 0.05 }),
    tree("olive", "Olive", { height: 5.6, radius: 2.9, crownBase: 0.26, crown: "irregular", trunkRadius: 0.27, leader: 0.34, attractors: 620, step: 0.27, gnarl: 1, tropism: 0.08, leaf: "olive", sprays: 1900, spraySize: 0.62, flare: 0.9, roots: 5, bark: BARK.furrowed, barkColor: [0.27, 0.245, 0.205], flexibility: 0.7 }),
    tree("ancient", "Ancient twisted oak", { height: 9.5, radius: 6.4, crownBase: 0.24, crown: "irregular", trunkRadius: 0.76, leader: 0.36, attractors: 850, step: 0.42, gnarl: 1.35, tropism: -0.02, leaf: "oak", sprays: 2500, spraySize: 0.95, flare: 1.15, roots: 9, bark: BARK.furrowed, barkColor: [0.19, 0.17, 0.14], flexibility: 0.35 }),
    tree("dead", "Dead snag", { height: 10, radius: 3.4, crownBase: 0.32, crown: "irregular", trunkRadius: 0.27, leader: 0.72, attractors: 240, step: 0.4, gnarl: 0.9, tropism: 0.05, leaf: null, sprays: 0, looseLeaves: 0, flare: 0.7, roots: 5, bark: BARK.weathered, barkColor: [0.36, 0.33, 0.29], flexibility: 0.35 }),
    tree("sapling", "Young sapling", { height: 3.4, radius: 0.95, crownBase: 0.24, crown: "ovoid", trunkRadius: 0.026, leader: 0.9, attractors: 170, step: 0.17, gnarl: 0.35, tropism: 0.24, leaf: "beech", sprays: 330, spraySize: 0.5, flare: 0.15, roots: 0, looseLeaves: 200, bark: BARK.smooth, barkColor: [0.2, 0.165, 0.12], flexibility: 2.1 }),

    shrub("hazel", "Hazel bush", { height: 2.7, radius: 1.6, leaf: "hazel", sprays: 440, spraySize: 0.56, stems: 6, attractors: 260, step: 0.18 }),
    shrub("boxbush", "Rounded box", { height: 1.25, radius: 0.95, leaf: "box", sprays: 520, spraySize: 0.32, attractors: 260, step: 0.11 }),
    shrub("bramble", "Bramble", { height: 1.0, radius: 1.35, leaf: "bramble", sprays: 360, spraySize: 0.44, droop: 0.5, tropism: -0.05, stems: 7 }),
    shrub("hawthorn", "Flowering hawthorn", { height: 2.5, radius: 1.45, leaf: "hawthorn", sprays: 520, spraySize: 0.5, stems: 4, crownBase: 0.16 }),
    shrub("rhododendron", "Rhododendron", { height: 1.9, radius: 1.45, leaf: "rhododendron", sprays: 420, spraySize: 0.55, stems: 5 }),
    shrub("gorse", "Gorse", { height: 1.35, radius: 1.05, leaf: "gorse", sprays: 460, spraySize: 0.4, looseLeaves: 0 }),
    shrub("juniper", "Juniper", { height: 1.15, radius: 1.15, leaf: "juniper", sprays: 460, spraySize: 0.42, looseLeaves: 0, tropism: 0.2 }),
    shrub("tropicalbush", "Tropical shrub", { height: 2.2, radius: 1.5, leaf: "tropical", sprays: 240, spraySize: 0.9, droop: 0.45, stems: 5 }),
  ].map((t) => [t.id, t]),
);

export const TREE_IDS = Object.values(TREES).filter((t) => !t.shrub).map((t) => t.id);
export const SHRUB_IDS = Object.values(TREES).filter((t) => t.shrub).map((t) => t.id);
