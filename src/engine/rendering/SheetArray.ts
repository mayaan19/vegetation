import * as THREE from "three";
import type { BakeStage } from "./BakeStage";

/**
 * Impostor sheets of one size, kept as layers of a single texture array: colour in even layers, normal,
 * occlusion and leaf mask in odd ones. Sharing one texture lets every distant tree use one draw call.
 */
export class SheetArray {
  readonly target: THREE.WebGLArrayRenderTarget;
  private free: number[] = [];

  constructor(
    private stage: BakeStage,
    readonly width: number,
    readonly height: number,
    readonly capacity: number,
  ) {
    this.target = new THREE.WebGLArrayRenderTarget(width, height, capacity * 2, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
    // Mip chains cover all layers at once, so they are built once after the last write.
    this.target.texture.mipmapsAutoUpdate = false;
    for (let i = capacity - 1; i >= 0; i--) this.free.push(i);
  }

  get texture(): THREE.Texture {
    return this.target.texture;
  }
  get used(): number {
    return this.capacity - this.free.length;
  }

  take(): number {
    const slot = this.free.pop();
    if (slot === undefined) throw new Error("No free impostor sheet");
    return slot;
  }
  give(slot: number) {
    this.free.push(slot);
  }

  /** Stores what the bake stage has just rendered. */
  store(slot: number) {
    this.stage.write(this.target, slot * 2);
  }

  /** Copies a sheet that was baked for an earlier layout. */
  adopt(source: SheetArray, from: number, slot: number) {
    this.stage.copyLayer(source.texture, from * 2, this.target, slot * 2);
    this.stage.copyLayer(source.texture, from * 2 + 1, this.target, slot * 2 + 1);
  }

  seal() {
    this.stage.buildMips(this.target);
  }

  dispose() {
    this.target.dispose();
  }
}
