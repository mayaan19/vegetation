import { type RefObject, useState } from "react";
import { DEFAULT_CONFIG, type EngineConfig, type ParamDef, cloneConfig, mergeConfig, treeParamsFor } from "../engine/core/Config";
import { sanitizeConfig } from "../engine/core/presets";
import type { EngineStats, VegetationEngine } from "../engine/core/VegetationEngine";
import { BIOMES, BIOME_LIST, applyBiome } from "../engine/ecosystem/BiomeManager";
import { GRASSES, GRASS_IDS } from "../engine/vegetation/grass/GrassSpecies";
import { PLANTS, PLANT_IDS } from "../engine/vegetation/plants/PlantSpecies";
import { SHRUB_IDS, TREES, TREE_IDS } from "../engine/vegetation/trees/TreeSpecies";
import { Button, Heading, type ParamValue, Params, Select, Slider, download } from "./controls";
import type { Act, Update } from "./useEngine";

const TABS = ["Scene", "Terrain", "Trees", "Grass", "Plants", "Ecology", "Wind", "Look", "Speed"] as const;
type Tab = (typeof TABS)[number];

const STORE = "natureforge:presets";
const readStore = (): Record<string, unknown> => {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
};

const names = (ids: string[], table: Record<string, { name: string }>): [string, string][] => ids.map((id) => [id, table[id].name]);
const plantOptions: [string, string][] = [...names(SHRUB_IDS, TREES), ...names(PLANT_IDS, PLANTS)];

/** A new world in the current biome with tasteful variation in shape, weather and light. */
export function randomize(current: EngineConfig): EngineConfig {
  const next = applyBiome(current, current.biome);
  const between = (a: number, b: number) => Math.round((a + Math.random() * (b - a)) * 100) / 100;
  next.seed = Math.floor(Math.random() * 100000);
  next.distribution.seed = Math.floor(Math.random() * 1000);
  next.terrain.height = Math.min(80, Math.round(next.terrain.height * between(0.65, 1.45)));
  next.terrain.ridges = between(0.1, 0.55);
  next.terrain.warp = between(0.3, 0.9);
  next.trees.density = between(0.75, 1.25);
  next.grass.height = between(0.8, 1.35);
  next.wind.direction = Math.floor(Math.random() * 360);
  next.lighting.azimuth = Math.floor(Math.random() * 360);
  next.lighting.elevation = Math.max(10, Math.min(65, next.lighting.elevation + Math.round(between(-9, 14))));
  return next;
}

interface Props {
  engine: RefObject<VegetationEngine | null>;
  config: EngineConfig;
  stats: EngineStats | null;
  update: Update;
  act: Act;
  notify: (message: string) => void;
}

export function Panel({ engine, config, stats, update, act, notify }: Props) {
  const [tab, setTab] = useState<Tab>("Scene");
  const [form, setForm] = useState("all");
  const [plant, setPlant] = useState("fern");
  const [radius, setRadius] = useState(14);
  const [presetName, setPresetName] = useState("");
  const [presets, setPresets] = useState(readStore);
  const [seed, setSeed] = useState<string | null>(null);
  const [walk, setWalk] = useState(false);
  const [drift, setDrift] = useState(false);

  const get = (d: ParamDef) => (config[d.section] as unknown as Record<string, unknown>)[d.key];
  const set = (d: ParamDef, value: ParamValue) =>
    update(d.scope, (c) => {
      (c[d.section] as unknown as Record<string, unknown>)[d.key] = value;
    });

  const params = treeParamsFor(config, form);
  const setForm_ = (d: ParamDef, value: ParamValue) =>
    update(d.scope, (c) => {
      c.trees.params[form] = { ...c.trees.params[form], [d.key]: value as number };
    });

  const exportModel = (id: string) => {
    engine.current
      ?.exportSpecies(id)
      .then((blob) => download(blob, `natureforge-${id}.glb`))
      .catch((error: Error) => notify(error.message));
  };

  const addZone = (kind: "exclusion" | "wind", strength: number) => {
    const zone = engine.current?.aimZone(radius, strength);
    if (!zone) return;
    if (kind === "exclusion") update("distribution", (c) => c.distribution.exclusions.push(zone));
    else if (config.wind.zones.length >= 4) notify("The wind field supports four zones.");
    else update("live", (c) => c.wind.zones.push(zone));
  };

  const persist = (next: Record<string, unknown>) => {
    setPresets(next);
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {
      notify("Browser storage is unavailable; use Export instead.");
    }
  };

  const load = (source: unknown) => act((e) => e.load(sanitizeConfig(source)));

  const zoneList = (zones: EngineConfig["wind"]["zones"], remove: (i: number) => void) =>
    zones.map((z, i) => (
      <div key={i} className="flex items-center justify-between text-[11px] text-stone-400">
        <span>
          {z.radius} m at ({z.x}, {z.z}){z.strength > 0 ? ` · ×${z.strength}` : ""}
        </span>
        <Button onClick={() => remove(i)}>Remove</Button>
      </div>
    ));

  return (
    <div className="flex h-full flex-col">
      <nav className="grid grid-cols-5 gap-1 border-b border-white/10 p-2">
        {TABS.map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={`rounded px-1 py-1 text-[11px] font-medium ${tab === t ? "bg-lime-500 text-stone-950" : "text-stone-300 hover:bg-white/10"}`}>
            {t}
          </button>
        ))}
      </nav>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {tab === "Scene" && (
          <>
            <Select label="Biome" value={config.biome} options={BIOME_LIST.map((b) => [b.id, b.name])} onChange={(id) => act((e) => e.setBiome(id as EngineConfig["biome"]))} />
            <p className="text-[11px] text-stone-500">{BIOMES[config.biome].blurb}</p>
            <div className="flex items-end gap-2">
              <label className="flex-1 text-[11px] text-stone-300">
                World seed
                <input type="number" value={seed ?? config.seed} onChange={(e) => setSeed(e.target.value)} className="mt-1 w-full rounded-md bg-stone-900 px-2 py-1.5 text-xs ring-1 ring-white/10" />
              </label>
              <Button
                onClick={() => {
                  act((e) => e.load({ ...cloneConfig(e.config), seed: Math.max(0, Math.floor(Number(seed ?? config.seed))) || 0 }));
                  setSeed(null);
                }}
              >
                Apply seed
              </Button>
            </div>
            <Heading>Generate</Heading>
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                primary
                title="A new planting layout with the same settings"
                onClick={() =>
                  act((e) => {
                    const c = cloneConfig(e.config);
                    c.distribution.seed = (c.distribution.seed + 1) % 1000;
                    e.setConfig(c, "live");
                    e.generateVegetation();
                  })
                }
              >
                Regenerate
              </Button>
              <Button title="New world, weather and light in this biome" onClick={() => act((e) => e.load(randomize(e.config)))}>
                Randomize
              </Button>
              <Button onClick={() => act((e) => e.generateTerrain())}>Generate terrain</Button>
              <Button onClick={() => act((e) => e.generateVegetation())}>Generate vegetation</Button>
              <Button onClick={() => act((e) => e.clearVegetation())}>Clear vegetation</Button>
              <Button onClick={() => act((e) => e.load(mergeConfig(DEFAULT_CONFIG)))}>Reset all</Button>
            </div>
            <Heading>Presets</Heading>
            <div className="flex gap-1.5">
              <input value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="Preset name" className="min-w-0 flex-1 rounded-md bg-stone-900 px-2 py-1.5 text-xs ring-1 ring-white/10" />
              <Button
                onClick={() => {
                  persist({ ...presets, [presetName.trim() || `${config.biome} ${config.seed}`]: config });
                  setPresetName("");
                  notify("Preset saved in this browser.");
                }}
              >
                Save preset
              </Button>
            </div>
            {Object.entries(presets).map(([name, value]) => (
              <div key={name} className="flex items-center gap-1.5 text-[11px]">
                <span className="min-w-0 flex-1 truncate text-stone-300">{name}</span>
                <Button onClick={() => load(value)}>Load preset</Button>
                <Button
                  onClick={() => {
                    const { [name]: _gone, ...rest } = presets;
                    persist(rest);
                  }}
                >
                  Delete
                </Button>
              </div>
            ))}
            <div className="grid grid-cols-2 gap-1.5">
              <Button onClick={() => download(new Blob([JSON.stringify(config, null, 2)], { type: "application/json" }), `natureforge-${config.biome}-${config.seed}.json`)}>Export JSON</Button>
              <label className="cursor-pointer rounded-md bg-white/5 px-2.5 py-1.5 text-center text-xs font-medium ring-1 ring-white/10 hover:bg-white/15">
                Import JSON
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    file
                      ?.text()
                      .then((text) => load(JSON.parse(text)))
                      .catch(() => notify("That file is not a NatureForge preset."));
                  }}
                />
              </label>
            </div>
            <Heading>Camera</Heading>
            <div className="grid grid-cols-3 gap-1.5">
              <Button
                active={walk}
                onClick={() => {
                  if (engine.current) engine.current.controls.walk = !walk;
                  setWalk(!walk);
                }}
              >
                Walk
              </Button>
              <Button
                active={drift}
                onClick={() => {
                  if (engine.current) engine.current.controls.drift = !drift;
                  setDrift(!drift);
                }}
              >
                Drift
              </Button>
              <Button onClick={() => void engine.current?.screenshot().then((b) => b && download(b, "natureforge.png"))}>Screenshot</Button>
            </div>
            <p className="text-[11px] leading-relaxed text-stone-500">Drag to look · W A S D to move · Q/E down and up · Shift to hurry · scroll to glide · H hides this panel · 1–5 viewpoints.</p>
          </>
        )}

        {tab === "Terrain" && (
          <>
            <Params section="terrain" get={get} set={set} />
            <Button primary onClick={() => act((e) => e.generateTerrain())}>
              Generate terrain
            </Button>
          </>
        )}

        {tab === "Trees" && (
          <>
            <Select label="Species in the forest" value={config.trees.species} options={[["all", "Biome mix"], ...names(TREE_IDS, TREES)]} onChange={(v) => update("distribution", (c) => (c.trees.species = v))} />
            <p className="text-[11px] text-stone-500">A native species grows as a pure stand; any other joins the native mix.</p>
            <Params section="trees" get={get} set={set} only={(d) => !d.perSpecies} />
            <Heading>Species form</Heading>
            <Select label="Adjust" value={form} options={[["all", "Every species"], ...names([...TREE_IDS, ...SHRUB_IDS], TREES)]} onChange={setForm} />
            <Params section="trees" get={(d) => params[d.key as keyof typeof params]} set={setForm_} only={(d) => !!d.perSpecies} />
            <div className="grid grid-cols-3 gap-1.5">
              <Button disabled={form === "all"} onClick={() => act((e) => e.regenerateSpecies(form))}>
                Regrow
              </Button>
              <Button onClick={() => update("trees", (c) => delete c.trees.params[form])}>Reset form</Button>
              <Button disabled={form === "all"} onClick={() => exportModel(form)} title="Binary glTF of one generated individual">
                Export GLB
              </Button>
            </div>
          </>
        )}

        {tab === "Grass" && (
          <>
            <Select label="Grass species" value={config.grass.species} options={[["biome", "Biome mix (open, accent, shade)"], ...names(GRASS_IDS, GRASSES)]} onChange={(v) => update("live", (c) => (c.grass.species = v))} />
            <Params section="grass" get={get} set={set} />
          </>
        )}

        {tab === "Plants" && (
          <>
            <Select label="Introduce a species" value={config.plants.species} options={[["all", "Biome mix only"], ...plantOptions]} onChange={(v) => update("distribution", (c) => (c.plants.species = v))} />
            <Params section="plants" get={get} set={set} />
            <Heading>One species</Heading>
            <Select label="Species" value={plant} options={plantOptions} onChange={setPlant} />
            <Slider label="Density multiplier" min={0} max={4} step={0.1} value={config.plants.speciesDensity[plant] ?? 1} onChange={(v) => update("distribution", (c) => (c.plants.speciesDensity[plant] = v))} />
            <div className="grid grid-cols-2 gap-1.5">
              <Button onClick={() => act((e) => e.regenerateSpecies(plant))}>Regrow species</Button>
              <Button onClick={() => exportModel(plant)}>Export GLB</Button>
            </div>
          </>
        )}

        {tab === "Ecology" && (
          <>
            <Params section="distribution" get={get} set={set} />
            <Heading>Exclusion zones</Heading>
            <Slider label="Zone radius" unit="m" min={3} max={60} step={1} value={radius} onChange={setRadius} />
            <Button onClick={() => addZone("exclusion", 0)}>Clear plants at view centre</Button>
            {zoneList(config.distribution.exclusions, (i) => update("distribution", (c) => c.distribution.exclusions.splice(i, 1)))}
          </>
        )}

        {tab === "Wind" && (
          <>
            <Params section="wind" get={get} set={set} />
            <Heading>Local zones at view centre</Heading>
            <Slider label="Zone radius" unit="m" min={3} max={60} step={1} value={radius} onChange={setRadius} />
            <div className="grid grid-cols-2 gap-1.5">
              <Button onClick={() => addZone("wind", 0.1)}>Add calm zone</Button>
              <Button onClick={() => addZone("wind", 2.8)}>Add gust zone</Button>
            </div>
            {zoneList(config.wind.zones, (i) => update("live", (c) => c.wind.zones.splice(i, 1)))}
          </>
        )}

        {tab === "Look" && (
          <>
            <Params section="materials" get={get} set={set} />
            <Params section="lighting" get={get} set={set} />
          </>
        )}

        {tab === "Speed" && (
          <>
            <Heading>Profile</Heading>
            <div role="group" aria-label="Performance profile" className="grid grid-cols-2 gap-1.5">
              {(["quality", "performance"] as const).map((id) => (
                <Button key={id} active={config.performance.profile === id} onClick={() => update("live", (c) => (c.performance.profile = id))}>
                  {id === "quality" ? "Quality" : "Performance"}
                </Button>
              ))}
            </div>
            <p className="text-[11px] leading-snug text-stone-500">
              {config.performance.profile === "quality"
                ? "Full detail everywhere. Shadows follow every camera move."
                : "Same plants and detail. Shadows refresh less often and colour buffers use half the memory."}
            </p>
            <Params section="performance" get={get} set={set} />
            <Heading>Live statistics</Heading>
            {stats ? (
              <dl className="grid grid-cols-2 gap-x-3 text-[11px] tabular-nums text-stone-300">
                {(
                  [
                    ["Frames per second", stats.fps],
                    ["Render scale", stats.scale.toFixed(2)],
                    ["Draw calls", stats.calls],
                    ["Triangles", stats.triangles.toLocaleString()],
                    ["Visible instances", stats.instances.toLocaleString()],
                    ["Grass blades drawn", stats.blades.toLocaleString()],
                    ["Trees", stats.trees.toLocaleString()],
                    ["Plants", stats.plants.toLocaleString()],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-stone-500">{label}</dt>
                    <dd className="text-right">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-[11px] text-stone-500">Waiting for the first frames…</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
