// node benchmarks/run.mjs <dist/index.html> <outdir> [--profile=performance] [--views=a,b] [--frames=n] [--regen=n]
// Needs `playwright` (resolved from BENCH_MODULES, default /tmp/bench/node_modules).
import { createRequire } from "node:module";
import fs from "node:fs"; import http from "node:http"; import path from "node:path"; import { execSync } from "node:child_process";
const require = createRequire((process.env.BENCH_MODULES ?? "/tmp/bench") + "/x.js");
const { chromium } = require("playwright");
const [dist, out, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.map((a) => a.replace(/^--/, "").split("=")));
const W = Number(opt.width ?? 960), H = Number(opt.height ?? 540), FRAMES = Number(opt.frames ?? 2);
fs.mkdirSync(out, { recursive: true });
const html = fs.readFileSync(dist);
const server = http.createServer((q, r) => { r.setHeader("Content-Type", "text/html"); r.end(html); }).listen(0);
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--use-gl=angle", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-precise-memory-info", "--js-flags=--expose-gc", "--disable-dev-shm-usage"] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const errors = []; page.on("console", (m) => m.type() === "error" && errors.push(m.text())); page.on("pageerror", (e) => errors.push(String(e)));
await page.addInitScript({ path: path.join(import.meta.dirname, "gl-probe.js") });
// The page's own loop is held back: only the harness advances frames, so nothing depends on wall-clock time.
await page.addInitScript(() => { window.__raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = () => 0; });
const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.ready === true, null, { timeout: 420000, polling: 100 });
const load = (Date.now() - t0) / 1000;
const rss = () => { try { return Math.round(execSync("ps -eo rss,args | grep -i 'headless[-_]shell' | grep -v grep | awk '{s+=$1} END {print s/1024}'").toString()); } catch { return 0; } };
const heap = async () => page.evaluate(() => { for (let i = 0; i < 3; i++) window.gc?.(); return new Promise((r) => setTimeout(() => { window.gc?.(); r({ js: performance.memory.usedJSHeapSize / 1048576 }); }, 200)); });
const cdp = await page.context().newCDPSession(page);
// usedJSHeapSize leaves out typed-array backing stores, which is where the geometry lives.
const backing = async () => { const { usedSize, embedderHeapUsedSize, backingStorageSize } = await cdp.send("Runtime.getHeapUsage"); return { used: usedSize / 1048576, backing: (backingStorageSize ?? 0) / 1048576, embedder: (embedderHeapUsedSize ?? 0) / 1048576 }; };
await page.evaluate((o) => {
  const e = window.natureforge;
  const c = structuredClone(e.config); c.performance.adaptive = false;
  if (o.profile) c.performance.profile = o.profile;
  e.setConfig(c, "live");
  const gl = e.renderer.getContext();
  window.freeze = (t = 12.5) => { const u = e.shared; u.uTime.value = t; u.uWindPhase.value = t * 1.4; u.uWindTravel.value.set(t * 6.5 * u.uWindDir.value.x, t * 6.5 * u.uWindDir.value.y); e.elapsed = Math.round(t); e.post.grade.uniforms.uFrame.value = 7; };
  window.finish = () => { const p = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); };
  window.pose = (v) => { const c = e.controls; c.flight = null; c.velocity.set(0, 0, 0); c.dolly = 0; c.drift = false; e.camera.position.set(v[0], v[1], v[2]); c.yaw = c.targetYaw = v[3]; c.pitch = c.targetPitch = v[4]; e.camera.fov = v[5]; e.camera.updateProjectionMatrix(); e.cullDirty = true; e.shadowDirty = 3; };
}, opt);
// Poses are resolved once against the baseline and reused verbatim afterwards.
const posesFile = path.join(import.meta.dirname, "poses.json");
if (!fs.existsSync(posesFile)) {
  const poses = await page.evaluate(() => {
    const e = window.natureforge, r = {};
    const grab = () => [...e.camera.position.toArray(), e.controls.yaw, e.controls.pitch, e.camera.fov];
    for (const id of ["glade", "edge", "meadow", "interior", "overlook"]) { e.setView(id, false); r[id] = grab(); }
    e.setView("glade", false); const h = e.sampler.height(0, 0);
    r.terrain = [-120, h + 70, 140, -0.72, -0.42, 50];
    const near = e.pools.filter((p) => p.group.kind === "tree" && !/sapling/.test(p.group.key) && p.group.key.startsWith("tree:")).flatMap((p) => Array.from({ length: p.group.count }, (_, i) => [p.group.matrices[i * 16 + 12], p.group.matrices[i * 16 + 13], p.group.matrices[i * 16 + 14], p.group.key]));
    const [cx, , cz] = r.edge; near.sort((a, b) => Math.hypot(a[0] - cx, a[2] - cz) - Math.hypot(b[0] - cx, b[2] - cz));
    const t = near[0]; const a = Math.atan2(cx - t[0], cz - t[2]); const px = t[0] + Math.sin(a) * 3.2, pz = t[2] + Math.cos(a) * 3.2;
    r.closeup = [px, e.sampler.height(px, pz) + 1.5, pz, a, 0.12, 40];
    return r;
  });
  fs.writeFileSync(posesFile, JSON.stringify(poses, null, 1));
}
const poses = JSON.parse(fs.readFileSync(posesFile));
const views = (opt.views ? opt.views.split(",") : Object.keys(poses)).filter((v) => poses[v]);
const result = { dist: path.basename(path.dirname(path.dirname(path.resolve(dist)))), width: W, height: H, loadSeconds: load, views: {} };
result.scene = await page.evaluate(() => { const e = window.natureforge; return { trees: e.distribution.trees, plants: e.distribution.plants, pools: e.pools.length, groups: e.distribution.groups.length, instances: e.pools.reduce((a, p) => a + p.group.count, 0), virtualBlades: e.grass.virtualBlades }; });
for (const v of views) {
  const r = await page.evaluate(async ([name, pose, frames]) => {
    const e = window.natureforge; freeze(); window.pose(pose);
    e.step(0); finish(); __glFrame();
    const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    // Still camera under wind: every second frame refreshes shadows, exactly as in the app.
    const run = (move) => {
      const cpu = [], total = [], sum = {};
      for (let i = 0; i < frames; i++) {
        if (move) { e.controls.yaw = e.controls.targetYaw = pose[3] + (i % 2 ? 0.03 : -0.03); }
        const a = performance.now(); e.step(1 / 60); const b = performance.now(); finish(); const c = performance.now();
        cpu.push(b - a); total.push(c - a); const f = __glFrame(); for (const k in f) sum[k] = (sum[k] ?? 0) + f[k] / frames;
      }
      return { cpuMs: med(cpu), frameMs: total.reduce((a, b) => a + b, 0) / frames, ...sum };
    };
    const still = run(false), moving = run(true);
    // Reference image: same pose, frozen wind, fixed film grain. Read back in the same task as the draw.
    freeze(); window.pose(pose); e.adaptationReset?.(); e.light = -1; e.post.grade.uniforms.uFrame.value = 6; e.step(0);
    const image = e.renderer.domElement;
    return { still, moving, info: { geometries: e.renderer.info.memory.geometries, textures: e.renderer.info.memory.textures, programs: e.renderer.info.programs.length }, instances: [...e.pools, ...(e.cards ?? [])].reduce((a, p) => a + p.visible, 0), blades: e.grass.bladesDrawn, png: image.toDataURL("image/png") };
  }, [v, poses[v], FRAMES]);
  fs.writeFileSync(path.join(out, `${v}.png`), Buffer.from(r.png.split(",")[1], "base64")); delete r.png;
  result.views[v] = r;
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 1));
  console.log(v.padEnd(9), `still ${r.still.frameMs.toFixed(0)}ms cpu ${r.still.cpuMs.toFixed(1)} draws ${r.still.draws.toFixed(0)} Mvert ${(r.still.vertices / 1e6).toFixed(2)} | moving ${r.moving.frameMs.toFixed(0)}ms cpu ${r.moving.cpuMs.toFixed(1)} Mvert ${(r.moving.vertices / 1e6).toFixed(2)} upload ${(r.moving.upload / 1024).toFixed(0)}KB`);
}
const mem = async () => ({ ...(await heap()), ...(await backing()), rss: rss(), gpu: await page.evaluate(() => ({ buffer: __gl.buffer / 1048576, texture: __gl.texture / 1048576, renderbuffer: __gl.renderbuffer / 1048576, peak: __gl.peak / 1048576 })) });
result.memory = await mem();
result.gpuGroups = await page.evaluate(() => __glGroups());
result.programsLinked = await page.evaluate(() => __gl.programs);
if (opt.regen) {
  result.regen = [];
  for (let i = 0; i < Number(opt.regen); i++) {
    const s = await page.evaluate(async () => { const e = window.natureforge; const t = performance.now(); window.ready = false; e.generateVegetation === undefined; const c = structuredClone(e.config); c.seed += 1; e.config = c; const n = performance.now(); await e.rebuild("distribution"); e.step(0); finish(); return (performance.now() - t) / 1000; });
    const m = await mem(); result.regen.push({ seconds: s, ...m }); console.log(`regen ${i + 1}: ${s.toFixed(1)}s js ${m.js.toFixed(1)} backing ${m.backing.toFixed(1)} gpu ${(m.gpu.buffer + m.gpu.texture + m.gpu.renderbuffer).toFixed(1)} rss ${m.rss}`);
  }
}
result.errors = errors;
fs.writeFileSync(path.join(out, "result.json"), JSON.stringify(result, null, 1));
console.log(`load ${load.toFixed(1)}s`, JSON.stringify(result.scene), JSON.stringify(result.memory), "programs linked", result.programsLinked, "errors", errors.slice(0, 3));
await browser.close(); server.close();
