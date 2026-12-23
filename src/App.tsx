import { useCallback, useEffect, useState } from "react";
import { VIEWPOINTS } from "./engine/core/VegetationEngine";
import { BIOMES } from "./engine/ecosystem/BiomeManager";
import { Button } from "./ui/controls";
import { Panel, randomize } from "./ui/Panel";
import { useEngine } from "./ui/useEngine";

export default function App() {
  const { host, engine, config, progress, ready, stats, error, update, act } = useEngine();
  const [open, setOpen] = useState(() => window.innerWidth >= 900);
  const [view, setView] = useState(VIEWPOINTS[0].id);
  const [message, setMessage] = useState("");

  const notify = useCallback((text: string) => setMessage(text), []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 3500);
    return () => clearTimeout(timer);
  }, [message]);

  const go = useCallback(
    (id: string) => {
      setView(id);
      engine.current?.setView(id);
    },
    [engine],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) return;
      if (e.code === "KeyH") setOpen((o) => !o);
      const n = Number(e.key) - 1;
      if (VIEWPOINTS[n]) go(VIEWPOINTS[n].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  const busy = progress.value < 1;

  return (
    <main className="relative h-dvh w-full overflow-hidden text-stone-100 select-none">
      <div ref={host} className="absolute inset-0" />

      <header className="pointer-events-none absolute left-3 top-3 flex flex-col items-start gap-2">
        <div className="pointer-events-auto rounded-xl bg-stone-950/70 px-3 py-2 ring-1 ring-white/10 backdrop-blur">
          <h1 className="text-sm font-semibold tracking-wide">
            Nature<span className="text-lime-400">Forge</span>
          </h1>
          <p className="text-[11px] text-stone-400">
            {BIOMES[config.biome].name} · seed {config.seed}
          </p>
        </div>
        <div className="pointer-events-auto flex gap-1.5 rounded-xl bg-stone-950/70 p-1.5 ring-1 ring-white/10 backdrop-blur">
          <Button onClick={() => act((e) => e.load(randomize(e.config)))} title="New world in this biome">
            Randomize
          </Button>
          <Button onClick={() => setOpen((o) => !o)} active={open}>
            Editor
          </Button>
        </div>
      </header>

      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex flex-col items-center gap-2 px-3">
        {message && <p className="rounded-full bg-stone-950/80 px-4 py-1.5 text-xs ring-1 ring-white/10">{message}</p>}
        <nav className="pointer-events-auto flex max-w-full gap-1.5 overflow-x-auto rounded-xl bg-stone-950/70 p-1.5 ring-1 ring-white/10 backdrop-blur">
          {VIEWPOINTS.map((v) => (
            <span key={v.id} className="shrink-0">
              <Button active={view === v.id} onClick={() => go(v.id)}>
                {v.name}
              </Button>
            </span>
          ))}
        </nav>
        {stats && !open && (
          <p className="rounded bg-stone-950/60 px-2 py-0.5 text-[10px] tabular-nums text-stone-400">
            {stats.fps} fps · {(stats.triangles / 1e6).toFixed(1)}M triangles
          </p>
        )}
      </div>

      {open && (
        <aside className="absolute inset-x-2 bottom-16 top-1/3 overflow-hidden rounded-xl bg-stone-950/85 ring-1 ring-white/10 backdrop-blur sm:inset-x-auto sm:bottom-3 sm:right-3 sm:top-3 sm:w-80">
          <Panel engine={engine} config={config} stats={stats} update={update} act={act} notify={notify} />
        </aside>
      )}

      {busy && ready && (
        <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-stone-950/80 px-4 py-1.5 text-xs ring-1 ring-white/10" role="status">
          {progress.label} · {Math.round(progress.value * 100)}%
        </div>
      )}

      {!ready && !error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-[#1c2a1c] to-[#0b0f0b]" role="status">
          <p className="text-3xl font-semibold tracking-wide">
            Nature<span className="text-lime-400">Forge</span>
          </p>
          <p className="mt-2 text-sm text-stone-400">Growing a landscape from code</p>
          <div className="mt-6 h-1.5 w-64 overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-lime-400 transition-[width] duration-300" style={{ width: `${Math.max(3, progress.value * 100)}%` }} />
          </div>
          <p className="mt-2 text-xs text-stone-500">{progress.label || "Almost there"}</p>
        </div>
      )}

      {error && (
        <div className="absolute left-1/2 top-1/2 max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-xl bg-red-950/90 p-4 text-sm ring-1 ring-red-400/30" role="alert">
          {error}
        </div>
      )}
    </main>
  );
}
