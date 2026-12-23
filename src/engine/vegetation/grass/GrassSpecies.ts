/** Grass species. Colours are linear RGB; lengths are metres. */
export interface GrassSpec {
  id: string;
  name: string;
  height: number;
  width: number;
  /** Tip displacement as a fraction of height at rest. */
  curvature: number;
  /** Resistance to wind. */
  stiffness: number;
  density: number;
  root: [number, number, number];
  tip: [number, number, number];
  dry: [number, number, number];
  /** Fraction of blades that are flowering stalks. */
  heads: number;
  headColor: [number, number, number];
  /** Amplitude of clump-to-clump height variation. */
  clump: number;
}

const grass = (id: string, name: string, o: Partial<GrassSpec>): GrassSpec => ({
  id,
  name,
  height: 0.38,
  width: 0.0085,
  curvature: 0.5,
  stiffness: 1,
  density: 1,
  root: [0.036, 0.062, 0.016],
  tip: [0.145, 0.2, 0.05],
  dry: [0.36, 0.29, 0.13],
  heads: 0,
  headColor: [0.3, 0.25, 0.14],
  clump: 0.5,
  ...o,
});

export const GRASSES: Record<string, GrassSpec> = Object.fromEntries(
  [
    grass("lawn", "Short lawn grass", { height: 0.1, width: 0.0062, curvature: 0.32, stiffness: 1.8, density: 1.25, root: [0.04, 0.075, 0.018], tip: [0.115, 0.19, 0.042], clump: 0.18 }),
    grass("meadow", "Wild meadow grass", { height: 0.33, width: 0.0072, curvature: 0.58, heads: 0.035, clump: 0.55 }),
    grass("tall", "Tall grass", { height: 0.58, width: 0.0088, curvature: 0.62, stiffness: 0.8, density: 0.85, root: [0.034, 0.058, 0.016], tip: [0.165, 0.2, 0.062], heads: 0.055, clump: 0.5 }),
    grass("forestfine", "Fine forest grass", { height: 0.27, width: 0.0052, curvature: 0.95, stiffness: 0.75, density: 0.75, root: [0.028, 0.054, 0.014], tip: [0.094, 0.156, 0.036], clump: 0.7 }),
    grass("dry", "Dry grass", { height: 0.46, width: 0.0066, curvature: 0.55, density: 0.8, root: [0.11, 0.092, 0.036], tip: [0.37, 0.295, 0.135], dry: [0.45, 0.36, 0.18], heads: 0.14, headColor: [0.46, 0.35, 0.18], clump: 0.6 }),
    grass("forestfloor", "Forest-floor grass", { height: 0.17, width: 0.0072, curvature: 0.7, density: 0.95, root: [0.028, 0.052, 0.014], tip: [0.08, 0.135, 0.032], clump: 0.6 }),
    grass("wetland", "Wetland grass", { height: 0.66, width: 0.0115, curvature: 0.4, stiffness: 1.25, density: 0.9, root: [0.026, 0.05, 0.016], tip: [0.115, 0.17, 0.05], heads: 0.04, headColor: [0.16, 0.1, 0.05], clump: 0.55 }),
    grass("alpine", "Alpine grass", { height: 0.17, width: 0.006, curvature: 0.55, stiffness: 1.5, density: 1.05, root: [0.05, 0.068, 0.022], tip: [0.17, 0.196, 0.066], dry: [0.33, 0.26, 0.13], heads: 0.03, clump: 0.55 }),
    grass("tropical", "Tropical grass", { height: 0.42, width: 0.015, curvature: 0.8, stiffness: 0.9, density: 0.75, root: [0.024, 0.055, 0.012], tip: [0.085, 0.165, 0.032], clump: 0.6 }),
    grass("decorative", "Decorative plume grass", { height: 0.6, width: 0.0062, curvature: 0.9, stiffness: 0.65, density: 0.8, root: [0.07, 0.086, 0.032], tip: [0.27, 0.25, 0.115], heads: 0.2, headColor: [0.56, 0.45, 0.32], clump: 0.75 }),
  ].map((g) => [g.id, g]),
);

export const GRASS_IDS = Object.keys(GRASSES);
