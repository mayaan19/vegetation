import * as THREE from "three";
import type { GeometryData } from "../core/MeshBuilder";

/** Extent of a mesh around its vertical axis, in local units. */
export interface MeshBounds {
  radius: number;
  low: number;
  high: number;
}

/**
 * Marks vertex data that never changes: once the GPU owns it, the copy in JavaScript memory is
 * released. Anything that later needs the numbers (glTF export) regenerates them from the seed.
 */
export function gpuOnly<T extends THREE.BufferAttribute>(attribute: T): T {
  attribute.onUpload(function (this: THREE.BufferAttribute) {
    this.array = this.array.slice(0, 0) as THREE.TypedArray;
  });
  return attribute;
}

/** The same for textures whose pixels are not read again on the CPU. */
export function gpuOnlyTexture<T extends THREE.DataTexture | THREE.DataArrayTexture>(texture: T): T {
  texture.onUpdate = () => {
    (texture.image as { data: unknown }).data = null;
    texture.onUpdate = null;
  };
  return texture;
}

/**
 * three.js wants a bounding sphere for depth sorting even when frustum culling is off. These meshes are
 * ordered by renderOrder and culled by their own systems, so a constant one spares it from measuring
 * vertices (which may already have moved to the GPU).
 */
export const ANYWHERE = new THREE.Sphere(new THREE.Vector3(), 1e6);

export function toGeometry(d: GeometryData, keep = false): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const own = (a: THREE.BufferAttribute) => (keep ? a : gpuOnly(a));
  g.setAttribute("position", own(new THREE.BufferAttribute(d.position, 3)));
  g.setAttribute("normal", own(new THREE.BufferAttribute(d.normal, 4, true)));
  g.setAttribute("uv", own(new THREE.BufferAttribute(d.uv, 2)));
  g.setAttribute("aWind", own(new THREE.BufferAttribute(d.wind, 4, true)));
  g.setAttribute("aData", own(new THREE.BufferAttribute(d.data, 4, true)));
  if (d.color) g.setAttribute("aColor", own(new THREE.BufferAttribute(d.color, 4, true)));
  g.setIndex(own(new THREE.BufferAttribute(d.index, 1)));
  g.boundingSphere = ANYWHERE;
  return g;
}

/** Exact bounds of several meshes that share one instance transform. */
export function boundsOf(...parts: (GeometryData | null | undefined)[]): MeshBounds {
  let r = 0;
  let low = Infinity;
  let high = -Infinity;
  for (const part of parts) {
    if (!part) continue;
    const p = part.position;
    for (let i = 0; i < p.length; i += 3) {
      const d = p[i] * p[i] + p[i + 2] * p[i + 2];
      if (d > r) r = d;
      if (p[i + 1] < low) low = p[i + 1];
      if (p[i + 1] > high) high = p[i + 1];
    }
  }
  return high >= low ? { radius: Math.sqrt(r), low, high } : { radius: 0, low: 0, high: 0 };
}
