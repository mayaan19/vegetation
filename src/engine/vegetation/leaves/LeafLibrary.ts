/**
 * Leaf morphology library. Each entry describes a silhouette, how leaves sit on a twig,
 * and the pigments used through the year. The atlas baker turns these into sprays.
 */

export type LeafShape =
  | "oval"
  | "ovate"
  | "lobed"
  | "palmate"
  | "lanceolate"
  | "round"
  | "broad"
  | "needle"
  | "scale"
  | "leaflet";

export interface LeafType {
  id: string;
  shape: LeafShape;
  /** Width divided by length. */
  aspect: number;
  /** Leaf length relative to the spray card. */
  size: number;
  count: number;
  arrangement: "alternate" | "opposite" | "compound" | "needles" | "tuft" | "flat" | "frond" | "scale";
  teeth: number;
  /** Linear RGB pigments. */
  spring: [number, number, number];
  summer: [number, number, number];
  autumn: [number, number, number];
  twig: [number, number, number];
  evergreen: boolean;
  gloss: number;
  translucency: number;
  blossom?: { color: [number, number, number]; center: [number, number, number]; count: number; size: number };
}

const leaf = (id: string, shape: LeafShape, o: Partial<LeafType>): LeafType => ({
  id,
  shape,
  aspect: 0.5,
  size: 0.26,
  count: 22,
  arrangement: "alternate",
  teeth: 0,
  spring: [0.19, 0.27, 0.055],
  summer: [0.082, 0.138, 0.032],
  autumn: [0.4, 0.21, 0.04],
  twig: [0.11, 0.08, 0.055],
  evergreen: false,
  gloss: 0.3,
  translucency: 1,
  ...o,
});

export const LEAVES: Record<string, LeafType> = Object.fromEntries(
  [
    leaf("oak", "lobed", { aspect: 0.6, size: 0.204, count: 46, summer: [0.074, 0.118, 0.026], autumn: [0.29, 0.14, 0.035], gloss: 0.35 }),
    leaf("maple", "palmate", { aspect: 1.05, size: 0.184, count: 38, arrangement: "opposite", summer: [0.088, 0.148, 0.03], autumn: [0.52, 0.13, 0.025] }),
    leaf("beech", "oval", { aspect: 0.62, size: 0.163, count: 53, summer: [0.09, 0.152, 0.032], autumn: [0.42, 0.2, 0.04], gloss: 0.45 }),
    leaf("birch", "ovate", { aspect: 0.7, size: 0.116, count: 72, teeth: 0.09, summer: [0.11, 0.17, 0.036], autumn: [0.56, 0.37, 0.05] }),
    leaf("aspen", "round", { aspect: 0.96, size: 0.116, count: 61, teeth: 0.04, summer: [0.12, 0.178, 0.05], autumn: [0.62, 0.4, 0.04], gloss: 0.5 }),
    leaf("willow", "lanceolate", { aspect: 0.15, size: 0.3, count: 40, summer: [0.12, 0.17, 0.06], autumn: [0.45, 0.35, 0.07] }),
    leaf("tropical", "broad", { aspect: 0.48, size: 0.258, count: 32, summer: [0.052, 0.112, 0.024], evergreen: true, gloss: 0.7, translucency: 0.8 }),
    leaf("canopy", "oval", { aspect: 0.4, size: 0.163, count: 61, summer: [0.05, 0.1, 0.024], evergreen: true, gloss: 0.6, translucency: 0.8 }),
    leaf("ash", "leaflet", { aspect: 0.32, size: 0.116, count: 17, arrangement: "compound", summer: [0.096, 0.15, 0.034], autumn: [0.5, 0.36, 0.06] }),
    leaf("olive", "lanceolate", { aspect: 0.2, size: 0.17, count: 48, arrangement: "opposite", summer: [0.13, 0.155, 0.088], evergreen: true, gloss: 0.5, translucency: 0.45 }),
    leaf("spruce", "needle", { aspect: 0.05, size: 0.085, count: 520, arrangement: "needles", summer: [0.036, 0.068, 0.03], spring: [0.075, 0.12, 0.04], twig: [0.12, 0.075, 0.04], evergreen: true, gloss: 0.25, translucency: 0.25 }),
    leaf("fir", "needle", { aspect: 0.06, size: 0.1, count: 460, arrangement: "flat", summer: [0.038, 0.078, 0.042], spring: [0.09, 0.15, 0.05], twig: [0.1, 0.075, 0.05], evergreen: true, gloss: 0.35, translucency: 0.25 }),
    leaf("pine", "needle", { aspect: 0.022, size: 0.25, count: 420, arrangement: "tuft", summer: [0.062, 0.1, 0.046], spring: [0.09, 0.14, 0.05], twig: [0.16, 0.09, 0.045], evergreen: true, gloss: 0.3, translucency: 0.3 }),
    leaf("cedar", "needle", { aspect: 0.045, size: 0.08, count: 560, arrangement: "tuft", summer: [0.052, 0.092, 0.058], spring: [0.075, 0.12, 0.066], twig: [0.12, 0.09, 0.06], evergreen: true, gloss: 0.25, translucency: 0.25 }),
    leaf("cypress", "scale", { aspect: 0.4, size: 0.05, count: 420, arrangement: "scale", summer: [0.055, 0.094, 0.036], spring: [0.07, 0.115, 0.042], twig: [0.09, 0.07, 0.04], evergreen: true, gloss: 0.2, translucency: 0.2 }),
    leaf("palm", "lanceolate", { aspect: 0.055, size: 0.48, count: 66, arrangement: "frond", summer: [0.082, 0.128, 0.034], autumn: [0.2, 0.16, 0.05], twig: [0.15, 0.17, 0.05], evergreen: true, gloss: 0.6, translucency: 0.7 }),
    leaf("hazel", "round", { aspect: 0.84, size: 0.163, count: 42, teeth: 0.07, summer: [0.1, 0.16, 0.036], autumn: [0.52, 0.34, 0.05] }),
    leaf("box", "oval", { aspect: 0.55, size: 0.125, count: 64, arrangement: "opposite", summer: [0.052, 0.094, 0.026], spring: [0.12, 0.19, 0.04], evergreen: true, gloss: 0.6, translucency: 0.6 }),
    leaf("bramble", "ovate", { aspect: 0.72, size: 0.136, count: 57, teeth: 0.12, summer: [0.078, 0.128, 0.034], autumn: [0.36, 0.1, 0.035] }),
    leaf("hawthorn", "lobed", { aspect: 0.8, size: 0.102, count: 65, summer: [0.09, 0.145, 0.034], autumn: [0.4, 0.16, 0.035], blossom: { color: [0.86, 0.83, 0.78], center: [0.62, 0.48, 0.16], count: 15, size: 0.036 } }),
    leaf("rhododendron", "oval", { aspect: 0.34, size: 0.177, count: 38, summer: [0.05, 0.095, 0.028], evergreen: true, gloss: 0.6, translucency: 0.6, blossom: { color: [0.6, 0.2, 0.42], center: [0.68, 0.42, 0.5], count: 7, size: 0.075 } }),
    leaf("gorse", "needle", { aspect: 0.06, size: 0.1, count: 260, arrangement: "needles", summer: [0.07, 0.1, 0.034], evergreen: true, gloss: 0.2, translucency: 0.4, blossom: { color: [0.86, 0.6, 0.05], center: [0.8, 0.42, 0.03], count: 26, size: 0.032 } }),
    leaf("juniper", "needle", { aspect: 0.08, size: 0.06, count: 520, arrangement: "scale", summer: [0.06, 0.098, 0.062], spring: [0.09, 0.13, 0.08], evergreen: true, gloss: 0.2, translucency: 0.25 }),
  ].map((l) => [l.id, l]),
);

/** Half-width of a leaf at position t along its length, in units of half the maximum width. */
export function leafHalfWidth(type: LeafType, t: number): number {
  switch (type.shape) {
    case "oval":
      return Math.pow(Math.sin(Math.PI * Math.min(1, 0.015 + t * 0.985)), 0.8);
    case "ovate": {
      const base = 2.05 * Math.pow(t, 0.42) * Math.pow(1 - t, 0.95);
      return base * (1 + type.teeth * (((t * 11) % 1) - 0.5));
    }
    case "round": {
      const base = Math.sqrt(Math.max(0, 1 - Math.pow(t * 2 - 1, 2))) * (1 - 0.12 * t);
      return base * (1 + type.teeth * (((t * 12) % 1) - 0.5));
    }
    case "lobed": {
      const envelope = Math.pow(Math.sin(Math.PI * Math.pow(t, 1.18)), 0.62);
      const lobe = 0.5 + 0.5 * Math.cos((t * 3.7 - 0.45) * Math.PI * 2);
      return envelope * (0.42 + 0.58 * Math.pow(lobe, 0.7));
    }
    case "lanceolate":
      return 1.62 * Math.pow(t, 0.4) * Math.pow(1 - t, 0.62);
    case "broad":
      return Math.pow(Math.sin(Math.PI * Math.pow(t, 0.75)), 0.7) * (t > 0.86 ? 0.94 : 1);
    case "leaflet":
      return 1.9 * Math.pow(t, 0.5) * Math.pow(1 - t, 0.8);
    default:
      return Math.pow(1 - t, 0.35);
  }
}

/** Polar outline of a five-lobed maple leaf around the petiole junction. */
export function palmateRadius(angle: number): number {
  const lobes: [number, number, number][] = [
    [0, 1, 0.3],
    [0.95, 0.84, 0.27],
    [-0.95, 0.84, 0.27],
    [1.95, 0.5, 0.3],
    [-1.95, 0.5, 0.3],
  ];
  let radius = 0.2;
  for (const [center, length, width] of lobes) {
    const d = Math.abs(angle - center) / width;
    const tooth = 1 - 0.12 * Math.abs(Math.sin(d * 5.2));
    radius = Math.max(radius, length * Math.max(0, 1 - Math.pow(d, 1.15) * 0.62) * tooth);
  }
  return radius;
}
