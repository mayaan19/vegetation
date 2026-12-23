import { BIOMES } from "../ecosystem/BiomeManager";
import { GRASSES } from "../vegetation/grass/GrassSpecies";
import { PLANTS } from "../vegetation/plants/PlantSpecies";
import { TREES } from "../vegetation/trees/TreeSpecies";
import { DEFAULT_CONFIG, DEFAULT_TREE_PARAMS, type EngineConfig, PARAMETERS, type TreeParams, type Zone, mergeConfig } from "./Config";

const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);
const num = (v: unknown, fallback: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const zones = (v: unknown, limit: number): Zone[] =>
  (Array.isArray(v) ? v : [])
    .map(record)
    .filter((z) => ["x", "z", "radius", "strength"].every((k) => Number.isFinite(z[k])))
    .slice(0, limit)
    .map((z) => ({ x: z.x as number, z: z.z as number, radius: Math.max(0, z.radius as number), strength: Math.max(0, z.strength as number) }));

/** Turns untrusted or outdated preset JSON into a configuration the engine can safely run. */
export function sanitizeConfig(source: unknown): EngineConfig {
  const c = mergeConfig(source);
  const d = DEFAULT_CONFIG;
  c.seed = Math.floor(num(c.seed, d.seed, 0, 2 ** 31));
  if (!has(BIOMES, c.biome)) c.biome = d.biome;
  if (c.performance.profile !== "performance") c.performance.profile = "quality";

  for (const p of PARAMETERS) {
    if (p.perSpecies) continue;
    const section = c[p.section] as unknown as Record<string, unknown>;
    const base = (d[p.section] as unknown as Record<string, unknown>)[p.key];
    const v = section[p.key];
    if (p.kind === "toggle") section[p.key] = typeof v === "boolean" ? v : base;
    else if (p.kind === "color") section[p.key] = typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : base;
    else section[p.key] = num(v, base as number, p.min!, p.max!);
  }

  const isShrub = (id: string) => has(TREES, id) && !!TREES[id].shrub;
  if (!(has(TREES, c.trees.species) && !isShrub(c.trees.species))) c.trees.species = "all";
  if (!has(GRASSES, c.grass.species)) c.grass.species = "biome";
  if (!(has(PLANTS, c.plants.species) || isShrub(c.plants.species))) c.plants.species = "all";

  const params: EngineConfig["trees"]["params"] = {};
  for (const [id, raw] of Object.entries(record(c.trees.params))) {
    if (id !== "all" && !has(TREES, id)) continue;
    const out: Partial<TreeParams> = {};
    for (const [key, value] of Object.entries(record(raw))) {
      const def = PARAMETERS.find((p) => p.perSpecies && p.key === key);
      if (!def || !has(DEFAULT_TREE_PARAMS, key)) continue;
      out[key as keyof TreeParams] = num(value, DEFAULT_TREE_PARAMS[key as keyof TreeParams], def.min!, def.max!);
    }
    params[id] = out;
  }
  c.trees.params = params;

  const numbers = (v: unknown, max: number) => Object.fromEntries(Object.entries(record(v)).filter(([id, n]) => (has(PLANTS, id) || has(TREES, id)) && typeof n === "number" && Number.isFinite(n)).map(([id, n]) => [id, Math.min(max, Math.max(0, n as number))]));
  c.plants.speciesDensity = numbers(c.plants.speciesDensity, 8);
  c.plants.speciesSeed = numbers(c.plants.speciesSeed, 1e6);
  c.distribution.seed = Math.floor(num(c.distribution.seed, 0, 0, 1e9));
  c.distribution.exclusions = zones(c.distribution.exclusions, 64);
  c.wind.zones = zones(c.wind.zones, 4);
  return c;
}
