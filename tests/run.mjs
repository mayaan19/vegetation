// Bundles the TypeScript engine tests with esbuild (shipped with Vite) and runs them with node:test.
// usage: node tests/run.mjs [name-filter]
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "..", "node_modules", ".cache", "natureforge-tests");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const filter = process.argv[2] ?? "";
const entries = readdirSync(here)
  .filter((f) => f.endsWith(".test.ts") && f.includes(filter))
  .map((f) => path.join(here, f));

await build({
  entryPoints: entries,
  bundle: true,
  platform: "node",
  format: "esm",
  outdir: out,
  outExtension: { ".js": ".mjs" },
  logLevel: "warning",
});

const result = spawnSync(process.execPath, ["--test", ...readdirSync(out).map((f) => path.join(out, f))], { stdio: "inherit" });
process.exit(result.status ?? 1);
