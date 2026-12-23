# Progress

## Already there (kept, not rebuilt)

The inherited engine was substantial and its architecture is unchanged: worker-based generation,
erosion terrain with chunked LOD, space-colonisation and whorled tree growth, GPU-baked bark,
ground and leaf textures, curved-blade grass, 38 ground plant species, ecological placement with
10 biomes, a shared wind field, LOD pools with impostors, cascaded sun shadows, sky, water and post.

## Repaired

- Smeared, see-through mid-distance trees (LOD cross-fade), and dithered impostor view blending.
- Terrain changes silently lost when a vegetation change or Clear followed them.
- Crash when a shrub was chosen as tree species; chosen non-native species barely appearing.
- Floating log ends; horizon trees spilling inside the terrain.
- Dead `grass.colorVariation` control; tree density barely responding (0.3 kept 63% of trees, now 30%).
- A viewpoint inside a sapling; stale bark moss after biome switches; leaf atlases never released.
- Rocks and dead wood casting swaying shadows.
- Level of detail measured horizontally only.

## Improved visually

Zig-zag ground pattern softened; oversized straw stalks and lens-crossing blades removed; blade
midribs; moss as cushion colonies; grain and lichen on rocks; calmer beech bark; airier birch;
fuller cypress; craggier ranges with snow on high peaks; denser shrubs and flowers in the temperate
default, with composed boulder, fern, flower, moss and log groups around the glade.

## Newly implemented

- The editor (`src/ui/`): every parameter, generate/clear/randomize/reset, presets, exclusion and
  wind zones, viewpoints, GLB and PNG export, statistics, loading screen.
- `VegetationEngine.load`, `core/presets.ts` (preset validation).
- Test suite (`tests/`), `AUDIT.md`, `README.md`.

## Verification

- Strict TypeScript and production build pass.
- `node tests/run.mjs`: 27 tests.
- Headless Chromium (SwiftShader WebGL 2): 19 end-to-end UI checks passed with no console errors;
  all 10 biomes, custom mesh terrain, export and screenshot ran cleanly on the inherited engine.
  The full biome sweep was not repeated after the fixes.
- Before/after renders: `docs/`.

Triangles per frame at 960×540:

| View | Before | After |
|---|---|---|
| Glade | 5.3 M | 5.6 M |
| Forest edge | 6.5 M | 6.1 M |
| Under the canopy | 7.1 M | 6.8 M |
| Overlook | 3.7 M | 3.0 M |
| Straight down from 150 m | 18.0 M | 0.18 M |

## Remaining

1. Profile on real GPUs. Frame rate is unknown, and ground-level vertex load is essentially unchanged.
2. A lighter shadow-only tree LOD (the biggest likely win).
3. Forest interiors: richer light on shaded leaves and more floor cover.
4. More distinct silhouettes among the broadleaf species (oak, beech, maple, ash).
5. Mountain shapes, water beyond the terrain, leaf close-up detail.
6. Re-run the all-biome visual sweep after the visual changes.
