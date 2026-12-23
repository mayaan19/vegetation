import { type GeometryData, MeshBuilder, type V3 } from "../../core/MeshBuilder";
import { Random, hashCombine, hashString } from "../../core/Random";
import type { Ecology } from "../../ecosystem/EcologicalRules";
import { buildFern, buildLargeLeaf } from "./FernGenerator";
import { type FlowerOptions, buildFlower } from "./FlowerGenerator";
import { buildCones, buildCover, buildDeadwood, buildLitter, buildMoss, buildMushrooms, buildRock, buildTussock } from "./GroundGenerator";

export type PlantCategory = "bush" | "fern" | "flower" | "cover" | "rocks" | "debris";
export type PlantMaterialKind = "plant" | "bark" | "rock";

export interface PlantSpec {
  id: string;
  name: string;
  category: PlantCategory;
  material: PlantMaterialKind;
  /** Uniform scale range applied to instances. */
  scale: [number, number];
  /** Distance where the detailed mesh hands over, and where the plant disappears. */
  near: number;
  far: number;
  variants: number;
  /** 0 stays upright, 1 follows the ground normal. */
  align: number;
  sink: number;
  shadow: boolean;
  ecology: Ecology;
  build: (random: Random, detail: number) => GeometryData;
}

const colored = (fn: (b: MeshBuilder, random: Random, detail: number) => void) => (random: Random, detail: number) => {
  const b = new MeshBuilder(true);
  fn(b, random, detail);
  return b.finish();
};

const GREEN: V3 = [0.078, 0.13, 0.034];

const eco = (o: Partial<Ecology>): Ecology => ({
  altitude: [0, 1],
  slope: 34,
  moisture: [0.45, 0.4],
  sun: [0.5, 0.6],
  temperature: [0.55, 0.6],
  density: 0.05,
  cluster: 0.6,
  patch: 9,
  spacing: 0.5,
  edge: 0,
  soil: "any",
  ...o,
});

const plant = (id: string, name: string, category: PlantCategory, build: PlantSpec["build"], ecology: Partial<Ecology>, o: Partial<PlantSpec> = {}): PlantSpec => ({
  id,
  name,
  category,
  material: "plant",
  scale: [0.7, 1.25],
  near: 13,
  far: 60,
  variants: 3,
  align: 0.35,
  sink: 0.02,
  shadow: false,
  build,
  ecology: eco(ecology),
  ...o,
});

const flower = (id: string, name: string, f: Partial<FlowerOptions>, ecology: Partial<Ecology>, o: Partial<PlantSpec> = {}) =>
  plant(
    id,
    name,
    "flower",
    colored((b, r, d) =>
      buildFlower(b, r, d, { head: "daisy", stems: [4, 8], height: 0.42, headSize: 0.028, petals: 17, colors: [[0.8, 0.8, 0.76]], center: [0.72, 0.42, 0.03], foliage: GREEN, basal: 9, stemLeaves: 4, spread: 0.16, ...f }),
    ),
    { sun: [0.92, 0.35], moisture: [0.42, 0.35], cluster: 1, patch: 8, density: 0.16, spacing: 0.24, slope: 38, ...ecology },
    { near: 10, far: 66, scale: [0.85, 1.35], ...o },
  );

export const PLANTS: Record<string, PlantSpec> = Object.fromEntries(
  [
    // Ferns and large leaves: shade and moisture.
    plant("fern", "Wood fern", "fern", colored((b, r, d) => buildFern(b, r, d, { fronds: 11, length: 0.86, color: [0.07, 0.13, 0.026], upright: 0.82 })), { sun: [0.25, 0.45], moisture: [0.62, 0.34], density: 0.2, cluster: 0.85, patch: 13, spacing: 0.75 }, { near: 15, far: 85, variants: 4, shadow: true }),
    plant("bracken", "Bracken", "fern", colored((b, r, d) => buildFern(b, r, d, { fronds: 5, length: 1.25, color: [0.095, 0.145, 0.03], upright: 1.12 })), { sun: [0.5, 0.4], moisture: [0.45, 0.3], density: 0.1, cluster: 0.9, patch: 16, spacing: 0.8, edge: 0.7 }, { near: 15, far: 85, variants: 3, shadow: true }),
    plant("lushfern", "Rainforest fern", "fern", colored((b, r, d) => buildFern(b, r, d, { fronds: 14, length: 1.25, color: [0.05, 0.112, 0.022], upright: 0.78 })), { sun: [0.2, 0.5], moisture: [0.75, 0.4], density: 0.2, cluster: 0.6, patch: 12, spacing: 1 }, { near: 16, far: 85, shadow: true }),
    plant("elephantear", "Elephant ear", "fern", colored((b, r, d) => buildLargeLeaf(b, r, d, { leaves: 9, size: 0.95, color: [0.052, 0.12, 0.026], slender: 0.78 })), { sun: [0.3, 0.5], moisture: [0.78, 0.35], density: 0.11, cluster: 0.75, patch: 11, spacing: 1.2 }, { near: 20, far: 95, shadow: true }),
    plant("heliconia", "Broad-leaved ginger", "fern", colored((b, r, d) => buildLargeLeaf(b, r, d, { leaves: 11, size: 1.4, color: [0.062, 0.135, 0.028], slender: 0.3 })), { sun: [0.45, 0.5], moisture: [0.7, 0.4], density: 0.05, cluster: 0.8, patch: 14, spacing: 1.5 }, { near: 22, far: 100, shadow: true }),

    // Flowers: drifts in the open.
    flower("daisy", "Oxeye daisy", {}, { density: 0.714, patch: 11 }),
    flower("poppy", "Field poppy", { head: "cup", petals: 5, headSize: 0.044, height: 0.52, stems: [3, 6], colors: [[0.62, 0.035, 0.014], [0.72, 0.075, 0.02]], center: [0.022, 0.02, 0.018], stemLeaves: 3 }, { density: 0.306, patch: 14, moisture: [0.3, 0.3] }),
    flower("cornflower", "Cornflower", { head: "ragged", headSize: 0.03, height: 0.5, colors: [[0.07, 0.12, 0.56], [0.14, 0.1, 0.5]], center: [0.13, 0.05, 0.3] }, { density: 0.34, patch: 10 }),
    flower("buttercup", "Meadow buttercup", { head: "five", petals: 5, headSize: 0.017, height: 0.46, stems: [6, 11], colors: [[0.84, 0.6, 0.02], [0.8, 0.52, 0.02]], center: [0.55, 0.42, 0.03] }, { density: 0.782, patch: 9, moisture: [0.52, 0.35] }),
    flower("lavender", "Lavender", { head: "spire", headSize: 0.014, height: 0.48, stems: [12, 19], colors: [[0.25, 0.16, 0.5], [0.31, 0.19, 0.55]], foliage: [0.13, 0.16, 0.105], basal: 20, stemLeaves: 0, spread: 0.2 }, { density: 0.272, patch: 12, moisture: [0.22, 0.28] }, { far: 75 }),
    flower("lupine", "Wild lupine", { head: "spire", headSize: 0.026, height: 0.72, stems: [3, 6], colors: [[0.2, 0.12, 0.52], [0.36, 0.15, 0.5], [0.14, 0.17, 0.55]], basal: 13, stemLeaves: 5, spread: 0.18 }, { density: 0.255, patch: 15 }, { far: 85, near: 13 }),
    flower("bluebell", "Bluebell", { head: "bell", headSize: 0.021, height: 0.3, stems: [4, 7], colors: [[0.13, 0.13, 0.55], [0.18, 0.14, 0.58]], basal: 10, stemLeaves: 0 }, { density: 0.45, patch: 14, sun: [0.4, 0.4], moisture: [0.55, 0.35] }),
    flower("yarrow", "White yarrow", { head: "umbel", headSize: 0.05, height: 0.55, stems: [3, 6], colors: [[0.78, 0.77, 0.7]], stemLeaves: 6 }, { density: 0.34, patch: 13 }, { far: 75 }),
    flower("violet", "Wood violet", { head: "five", petals: 5, headSize: 0.013, height: 0.11, stems: [6, 11], colors: [[0.22, 0.12, 0.5], [0.42, 0.34, 0.62]], center: [0.7, 0.5, 0.05], basal: 14, stemLeaves: 0, spread: 0.14 }, { density: 0.26, sun: [0.5, 0.5], patch: 6 }, { far: 32, near: 7 }),
    flower("gentian", "Alpine gentian", { head: "cup", petals: 5, headSize: 0.026, height: 0.13, stems: [5, 9], colors: [[0.045, 0.07, 0.6], [0.09, 0.08, 0.55]], center: [0.6, 0.62, 0.65], basal: 14, stemLeaves: 2 }, { density: 0.32, patch: 7, temperature: [0.2, 0.3] }, { far: 40 }),
    flower("mountainavens", "Mountain avens", { head: "daisy", petals: 8, headSize: 0.021, height: 0.12, stems: [6, 10], colors: [[0.82, 0.8, 0.72]], basal: 16, stemLeaves: 0 }, { density: 0.4, patch: 8, temperature: [0.2, 0.3] }, { far: 42 }),

    // Ground cover.
    plant("clover", "White clover", "cover", colored((b, r, d) => buildCover(b, r, d, { form: "trefoil", color: [0.075, 0.14, 0.036], size: 0.075, count: 64, spread: 0.42 })), { sun: [0.7, 0.45], density: 0.26, cluster: 0.8, patch: 7, spacing: 0.4 }, { near: 8, far: 34, align: 1 }),
    plant("creeper", "Creeping periwinkle", "cover", colored((b, r, d) => buildCover(b, r, d, { form: "creeper", color: [0.05, 0.1, 0.028], size: 0.058, count: 78, spread: 0.6 })), { sun: [0.3, 0.45], moisture: [0.55, 0.35], density: 0.2, cluster: 0.8, patch: 9, spacing: 0.5 }, { near: 8, far: 36, align: 1 }),
    plant("plantain", "Broadleaf plantain", "cover", colored((b, r, d) => buildCover(b, r, d, { form: "rosette", color: [0.085, 0.14, 0.036], size: 0.17, count: 12, spread: 0.1 })), { sun: [0.7, 0.45], density: 0.14, spacing: 0.4 }, { near: 8, far: 36, align: 0.9 }),
    plant("herb", "Leafy herb", "cover", colored((b, r, d) => buildCover(b, r, d, { form: "herb", color: [0.07, 0.125, 0.032], size: 0.52, count: 54, spread: 0.2 })), { sun: [0.5, 0.45], moisture: [0.55, 0.35], density: 0.12, cluster: 0.85, patch: 9, spacing: 0.4, edge: 0.6 }, { near: 12, far: 55 }),
    plant("seedling", "Tree seedling", "cover", colored((b, r, d) => buildCover(b, r, d, { form: "seedling", color: [0.095, 0.16, 0.036], size: 0.36, count: 12, spread: 0.02 })), { sun: [0.45, 0.4], density: 0.08, cluster: 0.4, spacing: 0.5 }, { near: 9, far: 40 }),
    plant("moss", "Cushion moss", "cover", colored((b, r, d) => buildMoss(b, r, d)), { sun: [0.15, 0.5], moisture: [0.72, 0.34], density: 0.16, cluster: 0.85, patch: 6, spacing: 0.35 }, { near: 10, far: 42, align: 1, scale: [0.6, 2.2], sink: 0.015 }),
    plant("tussock", "Tufted hair grass", "cover", colored((b, r, d) => buildTussock(b, r, d, { blades: 62, height: 0.68, width: 0.0085, spread: 0.15, droop: 1.1, color: [0.062, 0.1, 0.03], tip: [0.17, 0.19, 0.06], heads: 9, headColor: [0.36, 0.29, 0.17], headType: "plume" })), { sun: [0.72, 0.45], density: 0.1, cluster: 0.75, patch: 12, spacing: 0.7 }, { near: 14, far: 75, scale: [0.7, 1.35] }),
    plant("feathergrass", "Feather grass", "cover", colored((b, r, d) => buildTussock(b, r, d, { blades: 78, height: 0.62, width: 0.006, spread: 0.13, droop: 1.35, color: [0.14, 0.145, 0.055], tip: [0.33, 0.28, 0.13], heads: 17, headColor: [0.55, 0.47, 0.32], headType: "plume" })), { sun: [0.95, 0.3], moisture: [0.2, 0.25], density: 0.24, cluster: 0.7, patch: 16, spacing: 0.6 }, { near: 14, far: 90 }),
    plant("reed", "Cattail reeds", "cover", colored((b, r, d) => buildTussock(b, r, d, { blades: 30, height: 1.75, width: 0.017, spread: 0.24, droop: 0.42, color: [0.065, 0.108, 0.035], tip: [0.16, 0.18, 0.065], heads: 5, headColor: [0.14, 0.075, 0.035], headType: "cattail" })), { sun: [0.8, 0.45], moisture: [0.98, 0.17], density: 0.7, cluster: 0.7, patch: 11, spacing: 0.5, soil: "wet" }, { near: 18, far: 110, scale: [0.75, 1.25] }),
    plant("sedge", "Tussock sedge", "cover", colored((b, r, d) => buildTussock(b, r, d, { blades: 72, height: 0.78, width: 0.011, spread: 0.19, droop: 1.5, color: [0.06, 0.105, 0.03], tip: [0.15, 0.18, 0.055], heads: 6, headColor: [0.18, 0.12, 0.06], headType: "spike" })), { sun: [0.65, 0.5], moisture: [0.8, 0.26], density: 0.3, cluster: 0.7, patch: 9, spacing: 0.7 }, { near: 14, far: 75 }),
    plant("deadstalks", "Dry seed stalks", "cover", colored((b, r, d) => buildTussock(b, r, d, { blades: 16, height: 0.85, width: 0.006, spread: 0.12, droop: 0.6, color: [0.22, 0.16, 0.085], tip: [0.36, 0.28, 0.15], heads: 13, headColor: [0.29, 0.21, 0.12], headType: "spike" })), { sun: [0.9, 0.35], moisture: [0.2, 0.3], density: 0.1, cluster: 0.7, patch: 12, spacing: 0.5 }, { near: 12, far: 65 }),

    // Stones.
    plant("boulder", "Boulder", "rocks", (r, d) => buildRock(r, d, "boulder"), { slope: 60, moisture: [0.5, 1], sun: [0.5, 1], density: 0.0055, cluster: 0.7, patch: 24, spacing: 2.2 }, { material: "rock", scale: [0.9, 3.1], near: 28, far: 260, variants: 4, align: 0.5, sink: 0.12, shadow: true }),
    plant("stone", "Field stone", "rocks", (r, d) => buildRock(r, d, "stone"), { slope: 60, moisture: [0.5, 1], sun: [0.5, 1], density: 0.035, cluster: 0.7, patch: 13, spacing: 0.5 }, { material: "rock", scale: [0.22, 0.8], near: 14, far: 85, variants: 4, align: 0.8, sink: 0.05, shadow: true }),
    plant("pebbles", "Pebbles", "rocks", (r, d) => buildRock(r, d, "pebbles"), { slope: 60, moisture: [0.5, 1], sun: [0.5, 1], density: 0.05, cluster: 0.9, patch: 8, spacing: 0.4 }, { material: "rock", scale: [0.7, 1.4], near: 8, far: 32, align: 1, sink: 0 }),

    // Forest litter and dead wood.
    plant("log", "Fallen log", "debris", (r, d) => buildDeadwood(r, d, "log"), { slope: 24, sun: [0.25, 0.5], density: 0.0026, cluster: 0.3, spacing: 3 }, { material: "bark", scale: [0.8, 1.3], near: 22, far: 130, align: 1, sink: 0.05, shadow: true }),
    plant("stump", "Old stump", "debris", (r, d) => buildDeadwood(r, d, "stump"), { slope: 28, sun: [0.4, 0.5], density: 0.0022, cluster: 0.3, spacing: 3 }, { material: "bark", scale: [0.7, 1.35], near: 20, far: 110, align: 0.2, sink: 0, shadow: true }),
    plant("branch", "Fallen branch", "debris", (r, d) => buildDeadwood(r, d, "branch"), { slope: 34, sun: [0.25, 0.5], density: 0.035, cluster: 0.4, spacing: 0.8 }, { material: "bark", scale: [0.7, 1.3], near: 12, far: 50, align: 1, sink: 0 }),
    plant("leaflitter", "Fallen leaves", "debris", colored((b, r, d) => buildLitter(b, r, d, { colors: [[0.24, 0.13, 0.05], [0.3, 0.19, 0.07], [0.17, 0.095, 0.045], [0.34, 0.24, 0.1]], leaves: 40, twigs: 5, size: 0.075 })), { sun: [0.1, 0.45], density: 0.34, cluster: 0.4, patch: 10, spacing: 0.4 }, { near: 9, far: 30, align: 1, sink: 0 }),
    plant("needlelitter", "Twigs and needles", "debris", colored((b, r, d) => buildLitter(b, r, d, { colors: [[0.2, 0.115, 0.055], [0.26, 0.16, 0.08]], leaves: 12, twigs: 24, size: 0.05 })), { sun: [0.1, 0.45], density: 0.24, cluster: 0.4, patch: 10, spacing: 0.4 }, { near: 9, far: 28, align: 1, sink: 0 }),
    plant("mushroom", "Brown mushrooms", "debris", colored((b, r, d) => buildMushrooms(b, r, d, { cap: [0.25, 0.14, 0.065], stem: [0.52, 0.45, 0.34], size: 0.1, flat: 0.72 })), { sun: [0.12, 0.35], moisture: [0.65, 0.35], density: 0.045, cluster: 0.95, patch: 5, spacing: 0.3 }, { near: 9, far: 30, align: 0.2 }),
    plant("paleshroom", "Pale funnel caps", "debris", colored((b, r, d) => buildMushrooms(b, r, d, { cap: [0.62, 0.54, 0.4], stem: [0.62, 0.56, 0.45], size: 0.075, flat: 0.45 })), { sun: [0.15, 0.4], moisture: [0.7, 0.3], density: 0.03, cluster: 0.95, patch: 5, spacing: 0.3 }, { near: 9, far: 30, align: 0.2 }),
    plant("pinecone", "Pine cones", "debris", colored((b, r, d) => buildCones(b, r, d)), { sun: [0.2, 0.5], density: 0.1, cluster: 0.4, spacing: 0.4 }, { near: 7, far: 24, align: 1, sink: 0, scale: [0.9, 1.4] }),
  ].map((p) => [p.id, p]),
);

export const PLANT_IDS = Object.keys(PLANTS);

export interface PlantVariant {
  species: string;
  variant: number;
  lods: [GeometryData, GeometryData];
}

export function generatePlant(id: string, variant: number, seed: number): PlantVariant {
  const spec = PLANTS[id];
  const key = hashCombine(seed, hashString(id), variant * 131);
  return { species: id, variant, lods: [spec.build(new Random(key), 0), spec.build(new Random(key), 1)] };
}
