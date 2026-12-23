# NatureForge — Audit of the inherited project

Audited at commit `2d06b00` ("first commit", the only commit in the repository). Everything below was
checked by reading every source file and then running it. A file existing was never taken as proof
that a feature works.

## How it was verified

| Check | Result on the inherited code |
|---|---|
| `npm install` | OK. One critical advisory in Vite 7.0.0–7.3.7 (dev server only; does not affect the static build). |
| `tsc --noEmit -p tsconfig.json` (strict) | Passes. |
| `npm run build` | Passes, single `dist/index.html` of 1.1 MB (319 kB gzip). |
| Browser runtime | Headless Chromium 156 with SwiftShader WebGL2. No console errors or shader errors across all 10 biomes, clear/regrow, species regeneration, glTF export, screenshot and custom-mesh terrain. |
| Unit tests | None existed. 22 new tests were written: 17 pass, 5 fail on real bugs (below). |
| Visual inspection | 15 fixed camera positions plus all 10 biomes rendered to PNG and reviewed. |

## Original inventory (47 files, about 8,000 lines of TypeScript)

| Area | Files (lines) |
|---|---|
| App shell | `App.tsx` (13: canvas only, **no UI**), `main.tsx`, `index.css`, `utils/cn.ts` |
| Core | `VegetationEngine` 792, `Config` 450, `MeshBuilder` 259, `Noise` 125, `WorkerPool` 92, `Random` 70, `ProceduralGenerator` 40, `generator.worker` 18 |
| Terrain | `TerrainGenerator` 323, `TerrainRenderer` 209, `TerrainSampler` 54 |
| Trees | `TreeGenerator` 538, `BranchGenerator` 349 (includes root growth), `TreeSpecies` 136 (19 tree species, 8 shrubs) |
| Leaves | `LeafAtlas` 336, `LeafLibrary` 130 |
| Grass | `GrassRenderer` 278, `GrassGenerator` 106, `GrassSpecies` 54 (10 species) |
| Plants | `GroundGenerator` 335, `FlowerGenerator` 209, `PlantSpecies` 146 (38 species), `FernGenerator` 115 |
| Ecosystem | `DistributionManager` 432, `BiomeManager` 226 (10 biomes), `EcologicalRules` 86 |
| Materials | `VegetationMaterials` 301, `TextureBaker` 298, `MaterialFactory` 189, `GroundMaterial` 124, `SharedUniforms` 65 |
| Animation | `WindShader` 85, `WindManager` 33 |
| Rendering | `InstancePool` 253, `ImpostorBaker` 192, `PostPipeline` 191 |
| Environment | `Atmosphere` 121 (sun, sky, clouds, fog; uses three's `SunLight` cascades), `Water` 63 |
| Controls | `CameraController` 199 |

Reported modules that do **not** exist as separate files: `RootGenerator` (it is `growRoots` in
`BranchGenerator`), `LODManager` and `ChunkManager` (LOD and chunking live inside `InstancePool`,
`TerrainRenderer` and `GrassRenderer`), and a separate Lighting module (it is `Atmosphere`).

## How the systems communicate

```
App ──► VegetationEngine ──► WorkerPool ──► generator.worker ──► ProceduralGenerator
             │                                   ├─ generateTerrain (Landscape, erosion)
             │                                   ├─ distribute (ecology, canopy, ground mask)
             │                                   ├─ generateTree (space colonisation / whorls / palm)
             │                                   └─ generatePlant
             ├─ SharedUniforms ◄── WindManager, Atmosphere, materials (one object feeds every shader)
             ├─ TextureBaker ─► ground + bark texture arrays, noise (GPU, once)
             ├─ LeafAtlas (per leaf type) ─► foliage materials
             ├─ ImpostorBaker ─► 16-view billboard per tree variant
             ├─ InstancePool (per species×variant): spatial cells → LOD0 / LOD1 / impostor + shadow proxy
             ├─ GrassRenderer: camera-centred blade tiles, 3 LODs, reads terrain height + mask textures
             ├─ TerrainRenderer: chunked LOD terrain + horizon backdrop + ground material
             └─ PostPipeline: MSAA HDR → bloom → light shafts → ACES grade
```

Configuration changes go through `setConfig(config, scope)`: `live` values update uniforms
immediately, the other scopes rebuild after a 220 ms debounce.

## Completion matrix

Statuses: **COMPLETE** (implemented, integrated, tested), **PARTIAL**, **BROKEN**, **MISSING**, **UNVERIFIED**.

| System | Status | Notes |
|---|---|---|
| Seeded RNG / noise | COMPLETE | Deterministic; covered by tests. |
| MeshBuilder / tubes / leaves | COMPLETE | All geometry valid in tests. |
| Worker generation | COMPLETE | Inline worker with main-thread fallback. |
| Terrain generation + erosion | COMPLETE | Finite, deterministic, sampler matches mesh exactly. |
| Terrain rendering (chunks, LOD, skirts, backdrop) | PARTIAL | Far mountains render as near-identical cardboard cones. |
| Heightmap / mesh terrain input | COMPLETE | `setTerrainMesh` verified in browser. |
| Regeneration scheduling | **BROKEN** | A vegetation change or Clear during a terrain build silently discards the terrain change (verified: asked for 60 m relief, got the old 17.7 m). |
| Ecological distribution | PARTIAL | Good layering and suitability model; bugs 2–5 below. |
| Biomes (10) | COMPLETE | All render and are visually distinct. |
| Tree generation (19 species) | PARTIAL | Geometry valid; broadleaf crowns read as similar dense balls, birch as a "lollipop". |
| Shrubs (8) | COMPLETE | Valid and placed. |
| Leaf atlases | PARTIAL | Work, but never evicted: GPU textures grow as biomes are visited (92 → 124). |
| Impostors | PARTIAL | Work; bark tint/moss are frozen into the bake. |
| LOD + culling | **BROKEN** (visual) | LOD cross-fade produces see-through cross-hatching: the "smeared tree". Distances are horizontal only, so a top view renders 18M triangles. |
| Grass | PARTIAL | Real curved blades with 10 species and 3 LODs. Herringbone ground shows through; oversized straw stalks near the camera; `colorVariation` control does nothing. |
| Ferns, flowers, ground cover, reeds, moss, mushrooms, litter, deadwood, rocks | PARTIAL | All generate. Rocks look like smooth plastic, moss cushions like flat green discs, flowers are sparse in the default view. |
| Ground material | PARTIAL | Thatch layer normals create a repeating zig-zag pattern. |
| Bark materials | PARTIAL | Beech/smooth bark shows horizontal tiling bands. |
| Wind (trunk, limb, leaf, plant, grass, zones) | COMPLETE | Connected to all vegetation; 36% of pixels change over 1.5 s. Rock and log shadow proxies sway slightly. |
| Atmosphere, sun, shadows, fog, post | COMPLETE | |
| Water | COMPLETE | Only covers the terrain extent. |
| Camera (orbit, WASD, touch, walk, drift, presets) | PARTIAL | "Under the canopy" preset sits inside a sapling; walk/drift have no UI. |
| Export (glTF), screenshot | PARTIAL | API works, not reachable from the app. |
| **User interface** | **MISSING** | `Config.ts` already describes 98 parameters for a UI that was never built. |
| **Presets (save/load/reset)** | **MISSING** | `mergeConfig` exists but is unused. |
| **Loading / progress feedback** | **MISSING** | Progress goes to `console.log` only; the screen is blank sky while generating. |
| **Tests** | **MISSING** | |
| **Documentation** | **MISSING** | No README. |

## Verified defects

1. **Smeared trees.** Dithered cross-fade between LOD meshes whose leaf gaps do not line up lets the
   background through both. Isolated by toggling one suspect at a time: disabling the cross-fade
   removes it; disabling impostor view dithering or alpha-to-coverage does not.
2. Selecting a shrub as the tree species throws `Cannot read properties of undefined`.
3. Selecting a species the biome lacks barely plants it (3 willows of 587 trees in Mediterranean).
4. Fallen logs hang up to 0.40 m in the air at one end.
5. Horizon-ring trees spill 1 m inside the terrain border and skip the water and slope checks.
6. `grass.colorVariation` is never read.
7. The "Under the canopy" viewpoint is inside a sapling.
8. Terrain rebuilds are cancelled by later vegetation rebuilds or Clear.
9. Cached tree assets keep the previous biome's bark moss (cache key omits the biome; code review).
10. Leaf atlases are never released.

Baseline screenshots were compared against the final build; see `docs/` and `PROGRESS.md`.

## Where each finding stands now

| # | Finding | Status | Evidence |
|---|---|---|---|
| 1 | Smeared trees | Fixed | Overlapping cross-fade; cross-hatching gone in the new renders. |
| 2 | Shrub selection crash | Fixed | `tests/distribution.test.ts` |
| 3 | Foreign species barely planted | Fixed | test |
| 4 | Floating logs | Fixed | test |
| 5 | Horizon trees inside the border | Fixed | water and slope tests |
| 6 | Dead grass colour control | Fixed | UI check reads the shader uniform |
| 7 | Camera inside a sapling | Fixed | new render |
| 8 | Lost terrain rebuild | Fixed | UI check reproduces the sequence |
| 9 | Stale bark moss | Fixed in code | cache key includes moss; not separately tested |
| 10 | Atlases never released | Fixed in code | eviction after each regrow; GPU memory not re-measured |
| — | No UI, presets, loading screen | Implemented | 19 browser checks |
| — | No tests or documentation | Implemented | `tests/`, `README.md` |

