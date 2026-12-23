import { type Distribution, distribute } from "../ecosystem/DistributionManager";
import { type HeightmapSource, type TerrainData, generateTerrain } from "../terrain/TerrainGenerator";
import { type PlantVariant, generatePlant } from "../vegetation/plants/PlantSpecies";
import { type TreeVariant, generateTree } from "../vegetation/trees/TreeGenerator";
import type { EngineConfig, TreeParams } from "./Config";

/** CPU-heavy generation tasks. The same functions run in workers or, as a fallback, on the main thread. */
export type Task =
  | { type: "terrain"; config: EngineConfig; source?: HeightmapSource }
  | { type: "distribute"; config: EngineConfig; terrain: TerrainData }
  | { type: "tree"; species: string; variant: number; seed: number; params: TreeParams }
  | { type: "plant"; species: string; variant: number; seed: number };

export interface TaskResults {
  terrain: TerrainData;
  distribute: Distribution;
  tree: TreeVariant;
  plant: PlantVariant;
}

export function runTask(task: Task): TaskResults[Task["type"]] {
  switch (task.type) {
    case "terrain":
      return generateTerrain(task.config, task.source);
    case "distribute":
      return distribute(task.config, task.terrain);
    case "tree":
      return generateTree(task.species, task.variant, task.seed, task.params);
    case "plant":
      return generatePlant(task.species, task.variant, task.seed);
  }
}

/** Collect every ArrayBuffer in a result so it can be transferred instead of copied. */
export function collectBuffers(value: unknown, out: Set<ArrayBuffer> = new Set()): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(value)) out.add(value.buffer as ArrayBuffer);
  else if (Array.isArray(value)) for (const v of value) collectBuffers(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) collectBuffers(v, out);
  return out;
}
