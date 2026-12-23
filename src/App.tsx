import { useEffect, useRef } from "react";
import { DEFAULT_CONFIG, mergeConfig } from "./engine/core/Config";
import { VegetationEngine } from "./engine/core/VegetationEngine";

export default function App() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const engine = new VegetationEngine(ref.current!, mergeConfig(DEFAULT_CONFIG), { onReady: () => ((window as unknown as Record<string, unknown>).ready = true), onProgress: (l, v) => console.log(l, v.toFixed(2)), onError: console.error });
    (window as unknown as Record<string, unknown>).natureforge = engine;
    return () => engine.dispose();
  }, []);
  return <div ref={ref} className="h-dvh w-full" />;
}
