import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_CONFIG, type EngineConfig, type Scope, cloneConfig, mergeConfig } from "../engine/core/Config";
import { type EngineStats, VegetationEngine } from "../engine/core/VegetationEngine";

export type Update = (scope: Scope, edit: (config: EngineConfig) => void) => void;
export type Act = (run: (engine: VegetationEngine) => void) => void;

/** Owns the engine instance and mirrors its configuration and progress into React state. */
export function useEngine() {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<VegetationEngine | null>(null);
  const [config, setConfig] = useState(() => mergeConfig(DEFAULT_CONFIG));
  const [progress, setProgress] = useState({ label: "Preparing the landscape", value: 0 });
  const [ready, setReady] = useState(false);
  const [stats, setStats] = useState<EngineStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Handles for automated visual tests.
    const hooks = window as unknown as { natureforge?: VegetationEngine; ready?: boolean };
    try {
      const next = new VegetationEngine(host.current!, mergeConfig(DEFAULT_CONFIG), {
        onProgress: (label, value) => setProgress({ label, value }),
        onReady: () => {
          hooks.ready = true;
          setReady(true);
          setError(null);
        },
        onStats: setStats,
        onError: setError,
      });
      engine.current = next;
      hooks.natureforge = next;
    } catch (reason) {
      console.error(reason);
      setError("This browser could not start WebGL 2, which NatureForge needs.");
    }
    return () => {
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);

  /** Applies an edit to a copy of the configuration and regenerates only what the scope requires. */
  const update = useCallback<Update>((scope, edit) => {
    const e = engine.current;
    if (!e) return;
    const next = cloneConfig(e.config);
    edit(next);
    e.setConfig(next, scope);
    setConfig(next);
  }, []);

  /** Runs an engine command, then re-reads the configuration it may have changed. */
  const act = useCallback<Act>((run) => {
    const e = engine.current;
    if (!e) return;
    run(e);
    setConfig(cloneConfig(e.config));
  }, []);

  return { host, engine, config, progress, ready, stats, error, update, act };
}
