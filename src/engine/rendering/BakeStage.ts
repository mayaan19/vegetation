import * as THREE from "three";

/**
 * One depth-buffered scratch target shared by every off-screen bake. The result is copied texel for
 * texel into a target without depth, whose mip chain is then built once. Previously each impostor and
 * leaf atlas kept a private depth buffer for life although nothing ever read it again.
 */
export class BakeStage {
  private scratch: THREE.WebGLRenderTarget | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private material: THREE.ShaderMaterial;
  private single: THREE.ShaderMaterial;
  private layered: THREE.ShaderMaterial;
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(private renderer: THREE.WebGLRenderer) {
    const pass = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) =>
      new THREE.ShaderMaterial({ uniforms, vertexShader: "void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }", fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    this.material = pass(
      { tA: { value: null }, tB: { value: null } },
      `layout( location = 1 ) out highp vec4 nfOut1; uniform sampler2D tA; uniform sampler2D tB;
        void main() { ivec2 p = ivec2( gl_FragCoord.xy ); gl_FragColor = texelFetch( tA, p, 0 ); nfOut1 = texelFetch( tB, p, 0 ); }`,
    );
    this.single = pass({ tA: { value: null } }, "uniform sampler2D tA; void main() { gl_FragColor = texelFetch( tA, ivec2( gl_FragCoord.xy ), 0 ); }");
    this.layered = pass({ tA: { value: null }, uLayer: { value: 0 } }, "uniform highp sampler2DArray tA; uniform int uLayer; void main() { gl_FragColor = texelFetch( tA, ivec3( gl_FragCoord.xy, uLayer ), 0 ); }");
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** A cleared two-layer target of at least the requested size, bound for rendering. */
  begin(width: number, height: number): THREE.WebGLRenderTarget {
    let s = this.scratch;
    if (!s || s.width < width || s.height < height) {
      const w = Math.max(width, s?.width ?? 0);
      const h = Math.max(height, s?.height ?? 0);
      s?.dispose();
      s = this.scratch = new THREE.WebGLRenderTarget(w, h, { count: 2, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    }
    this.area(s, 0, 0, width, height);
    this.renderer.setRenderTarget(s);
    this.renderer.clear();
    return s;
  }

  area(target: THREE.WebGLRenderTarget, x: number, y: number, width: number, height: number) {
    target.viewport.set(x, y, width, height);
    target.scissor.set(x, y, width, height);
    target.scissorTest = true;
  }

  /** Copies the baked region into a permanent, mipmapped pair of textures. */
  resolve(width: number, height: number, anisotropy = 1): THREE.WebGLRenderTarget {
    const out = new THREE.WebGLRenderTarget(width, height, {
      count: 2,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
    for (const t of out.textures) t.anisotropy = anisotropy;
    this.material.uniforms.tA.value = this.scratch!.textures[0];
    this.material.uniforms.tB.value = this.scratch!.textures[1];
    this.draw(this.material, out);
    return out;
  }

  private draw(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget, layer = 0) {
    this.quad.material = material;
    material.uniformsNeedUpdate = true;
    this.renderer.setRenderTarget(target, layer);
    this.renderer.render(this.scene, this.camera);
  }

  /** Copies both baked layers into two consecutive layers of a texture array. */
  write(target: THREE.WebGLArrayRenderTarget, layer: number) {
    for (const i of [0, 1]) {
      this.single.uniforms.tA.value = this.scratch!.textures[i];
      this.draw(this.single, target, layer + i);
    }
  }

  copyLayer(source: THREE.Texture, from: number, target: THREE.WebGLArrayRenderTarget, to: number) {
    this.layered.uniforms.tA.value = source;
    this.layered.uniforms.uLayer.value = from;
    this.draw(this.layered, target, to);
  }

  /** Builds the mip chain of a whole array. three.js does so after a render, hence the empty one. */
  buildMips(target: THREE.WebGLRenderTarget) {
    const previous = this.renderer.getRenderTarget();
    const autoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.quad.visible = false;
    target.texture.mipmapsAutoUpdate = true;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
    target.texture.mipmapsAutoUpdate = false;
    this.quad.visible = true;
    this.renderer.setRenderTarget(previous);
    this.renderer.autoClear = autoClear;
  }

  /** Gives the scratch memory back once a batch of bakes is done. */
  release() {
    this.scratch?.dispose();
    this.scratch = null;
  }

  dispose() {
    this.release();
    for (const m of [this.material, this.single, this.layered]) m.dispose();
    this.quad.geometry.dispose();
  }
}
