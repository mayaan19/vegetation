import { clamp, smoothstep } from "../core/Noise";

/** Environmental preferences for a species. All fields are normalised unless a unit is given. */
export interface Ecology {
  /** Preferred altitude band. */
  altitude: [number, number];
  /** Steepest slope tolerated, in degrees. */
  slope: number;
  /** [optimum, tolerance] */
  moisture: [number, number];
  sun: [number, number];
  temperature: [number, number];
  /** Individuals per square metre where conditions are ideal. */
  density: number;
  /** 0 spreads evenly, 1 grows in tight patches. */
  cluster: number;
  /** Patch diameter in metres. */
  patch: number;
  /** Minimum distance to solid neighbours in metres. */
  spacing: number;
  /** Affinity for forest margins. */
  edge: number;
  soil: "any" | "wet" | "stony" | "loam";
}

/** Conditions measured at a point on the terrain. */
export interface Site {
  altitude: number;
  slope: number;
  moisture: number;
  sun: number;
  temperature: number;
  rock: number;
  /** 1 on the boundary between closed canopy and open ground. */
  edge: number;
}

/** Plateau response: full suitability near the optimum with a smooth fall to zero at the tolerance limit. */
const response = (value: number, [optimum, tolerance]: [number, number]) => 1 - smoothstep(tolerance * 0.45, tolerance * 1.15, Math.abs(value - optimum));

export function suitability(e: Ecology, s: Site, slopeTolerance: number): number {
  const slope = 1 - smoothstep(e.slope * slopeTolerance * 0.7, e.slope * slopeTolerance, s.slope);
  if (slope <= 0) return 0;
  const altitude = smoothstep(e.altitude[0] - 0.08, e.altitude[0] + 0.02, s.altitude) * (1 - smoothstep(e.altitude[1] - 0.02, e.altitude[1] + 0.08, s.altitude));
  let v = slope * altitude * response(s.moisture, e.moisture) * response(s.sun, e.sun) * response(s.temperature, e.temperature);
  if (e.soil === "wet") v *= smoothstep(0.72, 0.9, s.moisture);
  if (e.soil === "stony") v *= smoothstep(0.1, 0.5, s.rock);
  if (e.soil === "loam") v *= 1 - s.rock;
  if (e.edge > 0) v *= clamp(1 - e.edge + s.edge * e.edge * 1.7);
  return clamp(v);
}

/** Habitat of canopy species; understory plants carry their ecology in PlantSpecies. */
export const TREE_ECOLOGY: Record<string, { moisture: [number, number]; altitude: [number, number]; slope: number; temperature: [number, number] }> = {
  oak: { moisture: [0.45, 0.4], altitude: [0, 0.8], slope: 32, temperature: [0.6, 0.5] },
  maple: { moisture: [0.5, 0.4], altitude: [0, 0.85], slope: 34, temperature: [0.52, 0.5] },
  beech: { moisture: [0.5, 0.36], altitude: [0.05, 0.9], slope: 36, temperature: [0.5, 0.5] },
  birch: { moisture: [0.45, 0.5], altitude: [0, 1], slope: 38, temperature: [0.4, 0.55] },
  aspen: { moisture: [0.5, 0.45], altitude: [0, 1], slope: 36, temperature: [0.35, 0.5] },
  willow: { moisture: [0.85, 0.42], altitude: [0, 0.42], slope: 18, temperature: [0.55, 0.5] },
  pine: { moisture: [0.32, 0.45], altitude: [0.05, 1], slope: 42, temperature: [0.4, 0.6] },
  spruce: { moisture: [0.5, 0.5], altitude: [0.05, 1], slope: 44, temperature: [0.25, 0.55] },
  fir: { moisture: [0.52, 0.5], altitude: [0.1, 1], slope: 44, temperature: [0.28, 0.55] },
  cedar: { moisture: [0.35, 0.45], altitude: [0.1, 1], slope: 36, temperature: [0.55, 0.5] },
  cypress: { moisture: [0.25, 0.45], altitude: [0, 1], slope: 34, temperature: [0.72, 0.45] },
  palm: { moisture: [0.6, 0.6], altitude: [0, 0.75], slope: 28, temperature: [0.9, 0.45] },
  kapok: { moisture: [0.7, 0.5], altitude: [0, 1], slope: 32, temperature: [0.92, 0.45] },
  tropical: { moisture: [0.7, 0.55], altitude: [0, 1], slope: 38, temperature: [0.9, 0.45] },
  ash: { moisture: [0.58, 0.4], altitude: [0, 0.75], slope: 32, temperature: [0.52, 0.5] },
  olive: { moisture: [0.22, 0.42], altitude: [0, 0.9], slope: 32, temperature: [0.78, 0.45] },
  ancient: { moisture: [0.45, 0.6], altitude: [0, 1], slope: 26, temperature: [0.55, 0.7] },
  dead: { moisture: [0.5, 1], altitude: [0, 1], slope: 40, temperature: [0.5, 1] },
  sapling: { moisture: [0.5, 0.6], altitude: [0, 1], slope: 38, temperature: [0.5, 0.8] },
};

/** Habitat of woody shrubs. Most favour the light and shelter of a forest margin. */
export const SHRUB_ECOLOGY: Record<string, Partial<Ecology>> = {
  hazel: { sun: [0.5, 0.45], edge: 0.55, density: 0.02, cluster: 0.7, patch: 15, spacing: 1.7 },
  boxbush: { sun: [0.6, 0.5], edge: 0.3, density: 0.02, cluster: 0.7, patch: 12, spacing: 1.1 },
  bramble: { sun: [0.55, 0.45], edge: 0.7, density: 0.035, cluster: 0.85, patch: 11, spacing: 1.2 },
  hawthorn: { sun: [0.75, 0.4], edge: 0.6, density: 0.013, cluster: 0.6, patch: 19, spacing: 1.9 },
  rhododendron: { sun: [0.4, 0.45], moisture: [0.6, 0.35], edge: 0.3, density: 0.022, cluster: 0.85, patch: 17, spacing: 1.6 },
  gorse: { sun: [0.92, 0.35], moisture: [0.28, 0.34], density: 0.03, cluster: 0.85, patch: 17, spacing: 1.1 },
  juniper: { sun: [0.85, 0.45], moisture: [0.35, 0.4], density: 0.028, cluster: 0.75, patch: 16, spacing: 1.2 },
  tropicalbush: { sun: [0.35, 0.5], moisture: [0.7, 0.45], density: 0.045, cluster: 0.6, patch: 13, spacing: 1.4 },
};
