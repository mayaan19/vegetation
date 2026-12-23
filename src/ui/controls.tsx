import type { ReactNode } from "react";
import { PARAMETERS, type ParamDef, type Section } from "../engine/core/Config";
import { cn } from "../utils/cn";

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function Button({ children, onClick, primary, disabled, active, title }: { children: ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean; active?: boolean; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "rounded-md px-2.5 py-1.5 text-xs font-medium ring-1 ring-white/10 transition disabled:opacity-40",
        primary || active ? "bg-lime-500 text-stone-950 hover:bg-lime-400" : "bg-white/5 text-stone-100 hover:bg-white/15",
      )}
    >
      {children}
    </button>
  );
}

export function Heading({ children }: { children: ReactNode }) {
  return <h3 className="pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-lime-400/80">{children}</h3>;
}

export function Select({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (value: string) => void }) {
  return (
    <label className="block text-[11px] text-stone-300">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 w-full rounded-md bg-stone-900 px-2 py-1.5 text-xs text-stone-100 ring-1 ring-white/10">
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Slider({ label, value, min, max, step, unit, hint, onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; hint?: string; onChange: (value: number) => void }) {
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  return (
    <label className="block">
      <span className="flex justify-between gap-2 text-[11px] text-stone-300">
        <span>
          {label}
          {hint && <span className="text-stone-500"> · {hint}</span>}
        </span>
        <span className="tabular-nums text-stone-400">
          {value.toFixed(digits)}
          {unit ? ` ${unit}` : ""}
        </span>
      </span>
      <input type="range" className="block w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export type ParamValue = number | string | boolean;

/** Renders every parameter the configuration schema declares for one section. */
export function Params({ section, get, set, only }: { section: Section; get: (def: ParamDef) => unknown; set: (def: ParamDef, value: ParamValue) => void; only?: (def: ParamDef) => boolean }) {
  const defs = PARAMETERS.filter((p) => p.section === section && (!only || only(p)));
  const groups = [...new Set(defs.map((d) => d.group ?? ""))];
  return (
    <>
      {groups.map((group) => (
        <div key={group} className="space-y-1.5">
          <Heading>{group}</Heading>
          {defs
            .filter((d) => (d.group ?? "") === group)
            .map((d) => {
              const value = get(d);
              if (d.kind === "color")
                return (
                  <label key={d.key} className="flex items-center justify-between text-[11px] text-stone-300">
                    {d.label}
                    <input type="color" value={value as string} onChange={(e) => set(d, e.target.value)} className="h-6 w-12 rounded bg-transparent" />
                  </label>
                );
              if (d.kind === "toggle")
                return (
                  <label key={d.key} className="flex items-center justify-between text-[11px] text-stone-300">
                    {d.label}
                    <input type="checkbox" checked={value as boolean} onChange={(e) => set(d, e.target.checked)} className="h-4 w-4 accent-lime-400" />
                  </label>
                );
              return <Slider key={d.key} label={d.label} value={value as number} min={d.min!} max={d.max!} step={d.step!} unit={d.unit} hint={d.hint} onChange={(v) => set(d, v)} />;
            })}
        </div>
      ))}
    </>
  );
}
