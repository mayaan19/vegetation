import * as THREE from "three";
import { COMMON_GLSL, INSTANCE_FRAGMENT, INSTANCE_TRAITS, INSTANCE_VERTEX, type Uniforms, extendMaterial } from "../materials/MaterialFactory";
import type { SharedUniforms } from "../materials/SharedUniforms";
import { BARK_GLSL, LEAF_GLSL } from "../materials/VegetationMaterials";
import type { BakeStage } from "./BakeStage";
import { CARD_TEXELS } from "./CardPool";
import type { SheetArray } from "./SheetArray";

export const VIEWS = 8;
export const ELEVATIONS = [6, 44];

export interface Impostor {
  sheet: SheetArray;
  slot: number;
  halfWidth: number;
  halfHeight: number;
  center: number;
}

const OCT = /* glsl */ `
vec2 octWrap( vec2 v ) { return ( 1.0 - abs( v.yx ) ) * vec2( v.x >= 0.0 ? 1.0 : -1.0, v.y >= 0.0 ? 1.0 : -1.0 ); }
vec2 octEncode( vec3 n ) { n /= abs( n.x ) + abs( n.y ) + abs( n.z ); vec2 p = n.y >= 0.0 ? n.xz : octWrap( n.xz ); return p * 0.5 + 0.5; }
vec3 octDecode( vec2 f ) { f = f * 2.0 - 1.0; vec3 n = vec3( f.x, 1.0 - abs( f.x ) - abs( f.y ), f.y ); float t = max( - n.y, 0.0 ); n.x += n.x >= 0.0 ? - t : t; n.z += n.z >= 0.0 ? - t : t; return normalize( n ); }
`;

const BAKE_VERTEX = `${COMMON_GLSL} attribute vec4 aData; varying vec4 vD; varying vec3 vN; varying vec2 vUv2; varying vec3 vP;
  void main() { vD = aData; vN = normal; vUv2 = uv; vP = position; vNFWorld = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`;
const BAKE_HEAD = "layout( location = 1 ) out highp vec4 nfOut1;";

/** Photographs a finished tree from sixteen directions into albedo, normal, occlusion and leaf-mask layers. */
export class ImpostorBaker {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera();
  /** Kept for the life of the engine: recompiling these for every tree dominated growth on real drivers. */
  private wood: THREE.ShaderMaterial;
  private leaf: THREE.ShaderMaterial;
  private back: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private shared: SharedUniforms,
    private stage: BakeStage,
  ) {
    const material = (own: string[], fragmentShader: string) =>
      new THREE.ShaderMaterial({
        uniforms: { ...this.shared, ...Object.fromEntries(own.map((k) => [k, { value: null }])) } as Record<string, THREE.IUniform>,
        vertexShader: BAKE_VERTEX,
        fragmentShader,
        side: THREE.DoubleSide,
        blending: THREE.NoBlending,
      });
    this.wood = material(
      ["uBarkTex", "uBarkDetail", "uBarkLayer", "uBarkColor", "uMossy"],
      `#define saturate(a) clamp( a, 0.0, 1.0 )
        ${BAKE_HEAD} ${COMMON_GLSL} varying vec4 vD; varying vec3 vN; varying vec2 vUv2; varying vec3 vP; ${BARK_GLSL} ${OCT}
        void main() { vec4 d; float m; vec4 c = nfBark( vUv2, vD, vec4( 0.5 ), vP, normalize( vN ), d, m );
        gl_FragColor = vec4( sqrt( clamp( c.rgb, 0.0, 1.0 ) ), 1.0 ); nfOut1 = vec4( octEncode( normalize( vN ) ), vD.x * mix( 0.5, 1.0, d.a ), 0.0 ); }`,
    );
    this.leaf = material(
      ["uLeafTex", "uLeafNormal", "uSpring", "uSummer", "uAutumn", "uLeafTraits"],
      `${BAKE_HEAD} ${COMMON_GLSL} varying vec4 vD; varying vec3 vN; varying vec2 vUv2; ${LEAF_GLSL} ${OCT}
        void main() { vec4 t = texture2D( uLeafTex, vUv2 ); vec4 n = texture2D( uLeafNormal, vUv2 );
        if ( nfCoverage( vUv2, t.a ) < 0.4 ) discard;
        vec3 local = mix( vec3( 0.86, 0.92, 0.88 ), vec3( 1.2, 1.08, 1.0 ), vD.y );
        gl_FragColor = vec4( clamp( t.rgb * mix( vec3( 1.0 ), sqrt( local ), n.b ), 0.0, 1.0 ), 1.0 );
        vec3 N = normalize( vN + vec3( n.x - 0.5, 0.0, n.y - 0.5 ) * 0.9 );
        nfOut1 = vec4( octEncode( N ), vD.x, n.b ); }`,
    );
    // Transparent texels carry an average foliage colour so mipmaps never bleed black.
    this.back = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: { uLeafy: { value: 0 } },
        vertexShader: "void main() { gl_Position = vec4( position.xy, 0.9999, 1.0 ); }",
        fragmentShader: `${BAKE_HEAD} uniform float uLeafy; void main() { gl_FragColor = vec4( vec3( uLeafy > 0.5 ? 0.64 : 0.5 ), 0.0 ); nfOut1 = vec4( 0.5, 0.5, 0.7, uLeafy > 0.5 ? 1.0 : 0.0 ); }`,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
      }),
    );
    this.back.renderOrder = -1;
    this.back.frustumCulled = false;
  }

  bake(wood: THREE.BufferGeometry, leaves: THREE.BufferGeometry | null, bark: Uniforms, leaf: Uniforms | null, size: { height: number; radius: number }, cell: number, sheet: SheetArray): Impostor {
    const halfWidth = size.radius * 1.08;
    const halfHeight = Math.max(size.height * 0.52, size.radius * 0.9);
    const center = size.height * 0.5;
    const assign = (material: THREE.ShaderMaterial, source: Uniforms) => {
      for (const [k, u] of Object.entries(source)) material.uniforms[k].value = u.value;
      material.uniformsNeedUpdate = true;
    };
    assign(this.wood, bark);
    this.back.material.uniforms.uLeafy.value = leaves ? 1 : 0;
    this.back.material.uniformsNeedUpdate = true;
    const meshes: THREE.Mesh[] = [this.back, new THREE.Mesh(wood, this.wood)];
    if (leaves && leaf) {
      assign(this.leaf, leaf);
      meshes.push(new THREE.Mesh(leaves, this.leaf));
    }
    this.scene.clear();
    for (const m of meshes) {
      m.frustumCulled = false;
      this.scene.add(m);
    }
    const cam = this.camera;
    cam.left = -halfWidth;
    cam.right = halfWidth;
    cam.top = halfHeight;
    cam.bottom = -halfHeight;
    const reach = Math.max(size.height, size.radius) * 2.5;
    cam.near = 0.01;
    cam.far = reach * 2;
    cam.updateProjectionMatrix();
    const previous = this.renderer.getRenderTarget();
    const autoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    const width = cell * VIEWS;
    const height = cell * ELEVATIONS.length;
    const target = this.stage.begin(width, height);
    ELEVATIONS.forEach((e, row) => {
      for (let k = 0; k < VIEWS; k++) {
        const a = (k / VIEWS) * Math.PI * 2;
        const el = (e * Math.PI) / 180;
        cam.position.set(Math.sin(a) * Math.cos(el) * reach, center + Math.sin(el) * reach, Math.cos(a) * Math.cos(el) * reach);
        cam.lookAt(0, center, 0);
        cam.updateMatrixWorld();
        this.stage.area(target, k * cell, row * cell, cell, cell);
        this.renderer.setRenderTarget(target);
        this.renderer.render(this.scene, cam);
      }
    });
    const slot = sheet.take();
    sheet.store(slot);
    this.renderer.setRenderTarget(previous);
    this.renderer.autoClear = autoClear;
    this.scene.clear();
    return { sheet, slot, halfWidth, halfHeight, center };
  }

  dispose() {
    this.wood.dispose();
    this.leaf.dispose();
    this.back.geometry.dispose();
    this.back.material.dispose();
  }
}

/** Pigments arrive per tree instead of per material, so one material serves every species. */
const CARD_LEAF = LEAF_GLSL.replace(/uniform (vec[34]) (uSpring|uSummer|uAutumn|uLeafTraits);/g, "flat varying $1 $2;");

export function createImpostorMaterial(shared: SharedUniforms, sheets: THREE.Texture, traits: THREE.DataTexture): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: 0.36, alphaToCoverage: true });
  return extendMaterial(m, shared, {
    key: "impostor",
    fade: "instance",
    foliage: true,
    keepNormal: true,
    uniforms: { uSheets: { value: sheets }, uCards: { value: traits } },
    vertexPars: /* glsl */ `
      ${INSTANCE_TRAITS}
      varying vec4 vInst; varying vec2 vCard; varying vec4 vCells; varying mat3 vLocal;
      flat varying vec3 uSpring; flat varying vec3 uSummer; flat varying vec3 uAutumn; flat varying vec4 uLeafTraits; flat varying float vSheet;
      uniform highp sampler2D uCards;`,
    position: /* glsl */ `
      {
        vInst = aInst;
        int slot = int( aInst.w + 0.5 );
        vSheet = float( slot * 2 );
        vec3 uImpSize = texelFetch( uCards, ivec2( 0, slot ), 0 ).xyz;
        uFade = texelFetch( uCards, ivec2( 1, slot ), 0 );
        uSpring = texelFetch( uCards, ivec2( 2, slot ), 0 ).xyz;
        uSummer = texelFetch( uCards, ivec2( 3, slot ), 0 ).xyz;
        uAutumn = texelFetch( uCards, ivec2( 4, slot ), 0 ).xyz;
        uLeafTraits = texelFetch( uCards, ivec2( ${CARD_TEXELS - 1}, slot ), 0 );
        vec3 c0 = instanceMatrix[ 0 ].xyz, c1 = instanceMatrix[ 1 ].xyz, c2 = instanceMatrix[ 2 ].xyz;
        float sx = length( c0 ), sy = length( c1 );
        vec3 mid = instanceMatrix[ 3 ].xyz + c1 * uImpSize.z;
        vec3 view = normalize( cameraPosition - mid );
        vLocal = mat3( c0 / sx, c1 / sy, c2 / sx );
        vec3 lv = view * vLocal;
        float az = atan( lv.x, lv.z ) / 6.2831853 * ${VIEWS.toFixed(1)};
        float k = floor( az );
        float high = step( 0.42 + ( aInst.x - 0.5 ) * 0.12, lv.y );
        vCells = vec4( mod( k, ${VIEWS.toFixed(1)} ), mod( k + 1.0, ${VIEWS.toFixed(1)} ), az - k, high );
        vec3 right = normalize( cross( vec3( 0.0, 1.0, 0.0 ), view ) );
        vec3 up = mix( vec3( 0.0, 1.0, 0.0 ), normalize( cross( view, right ) ), high * 0.8 );
        vCard = position.xy * 0.5 + 0.5;
        vec3 p = mid + right * position.x * uImpSize.x * sx + up * position.y * uImpSize.y * sy;
        vec3 wind = nfWindAt( instanceMatrix[ 3 ].xz );
        float lift = vCard.y * vCard.y;
        p.xz += wind.xy * lift * uFlex.x * aInst.z * 0.5 * ( 0.6 + 0.4 * sin( uWindPhase * ( 0.62 + aInst.x * 0.3 ) + aInst.x * 6.28 ) );
        nfWorld = vec4( p, 1.0 );
        vNormal = vec3( 0.0, 0.0, 1.0 );
      }`,
    fragmentPars: `varying vec4 vInst; varying vec2 vCard; varying vec4 vCells; varying mat3 vLocal; flat varying float vSheet; uniform highp sampler2DArray uSheets; ${CARD_LEAF} ${OCT}`,
    color: /* glsl */ `
      vec2 nfSheet = vec2( ${VIEWS.toFixed(1)}, 2.0 );
      vec2 nfLocal = clamp( vCard, 0.004, 0.996 );
      vec2 nfDx = dFdx( vCard ) / nfSheet, nfDy = dFdy( vCard ) / nfSheet;
      vec2 nfUvA = ( vec2( vCells.x, vCells.w ) + nfLocal ) / nfSheet, nfUvB = ( vec2( vCells.y, vCells.w ) + nfLocal ) / nfSheet;
      // Neighbouring views are blended by coverage, not dithered, so turning never stipples the crown.
      vec4 nfTa = textureGrad( uSheets, vec3( nfUvA, vSheet ), nfDx, nfDy ), nfTb = textureGrad( uSheets, vec3( nfUvB, vSheet ), nfDx, nfDy );
      vec4 nfNa = textureGrad( uSheets, vec3( nfUvA, vSheet + 1.0 ), nfDx, nfDy ), nfNb = textureGrad( uSheets, vec3( nfUvB, vSheet + 1.0 ), nfDx, nfDy );
      float nfBlend = smoothstep( 0.25, 0.75, vCells.z );
      float nfWa = nfTa.a * ( 1.0 - nfBlend ), nfWb = nfTb.a * nfBlend;
      float nfSum = max( nfWa + nfWb, 1e-4 );
      vec4 nfT = vec4( ( nfTa.rgb * nfWa + nfTb.rgb * nfWb ) / nfSum, mix( nfTa.a, nfTb.a, nfBlend ) );
      vec4 nfN = ( nfNa * nfWa + nfNb * nfWb ) / nfSum;
      vec3 nfObjectNormal = normalize( octDecode( nfNa.xy ) * nfWa + octDecode( nfNb.xy ) * nfWb + vec3( 0.0, 1e-4, 0.0 ) );
      vec2 nfPx = nfDx * vec2( textureSize( uSheets, 0 ).xy );
      float nfMip = max( 0.0, log2( max( 1e-3, length( nfPx ) ) ) );
      vec3 nfC = nfT.rgb * nfT.rgb;
      vec3 nfLeaf = nfPigment( vInst.y, 0.5 ) * uLeafTint * nfC * 2.0;
      diffuseColor.rgb = nfGrade( mix( nfC, nfLeaf, nfN.a ) );
      float nfThin = uLeafTraits.x < 0.5 ? smoothstep( 0.8, 1.0, uLook.x ) * 0.3 * nfN.a : 0.0;
      diffuseColor.a = nfT.a * ( 1.0 + nfMip * 0.2 ) - nfThin;`,
    fragmentNormal: "normal = normalize( mat3( viewMatrix ) * ( vLocal * nfObjectNormal ) );",
    light: "nfTrans = uLeafTraits.z * nfN.a * 0.85; nfGloss = uLeafTraits.y * 0.4; nfAO = nfN.b;",
    afterLight: "reflectedLight.indirectDiffuse *= nfN.b * mix( 0.8, 1.0, nfN.b ); reflectedLight.directDiffuse *= mix( 0.62, 1.0, nfN.b );",
  });
}

export { INSTANCE_FRAGMENT, INSTANCE_VERTEX };
