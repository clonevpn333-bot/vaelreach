// Vegetation: procedural trees / bushes / boulders placed by biome rules, stored per 256 m chunk,
// drawn as instanced meshes with three distance LODs and vertex wind; plus a GPU-only grass field
// that is generated in the vertex shader around the camera (heights from the terrain heightmap).
import * as THREE from 'three';
import { W, BIOME, TOWNS, SITES } from './heightmap.js';
import { colored, xf, blob, merge, rng, hash2, cards, leafAtlas } from '../core/geo.js';

export const KIND = { PINE: 0, OAK: 1, BIRCH: 2, DEAD: 3, CACTUS: 4, BUSH: 5, ROCK: 6, FIR: 7 };
const NK = 8;
const COLLIDE_R = [0.35, 0.5, 0.25, 0.3, 0.4, 0, 1.0, 0.4]; // trunk radius per unit scale (rocks: body radius)

// ---------- procedural tree geometry, per kind and LOD ----------
function trunk(h, r0, r1, seg, color, bend = 0) {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, Math.max(1, Math.round(h / 2)), true);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) + h / 2; p.setX(i, p.getX(i) + Math.sin(y * 0.4) * bend * y / h); }
  g.translate(0, h / 2, 0); g.computeVertexNormals();
  return colored(g, color, 0.25);
}
function cone(r, h, seg, y, color, seed, droop = 0.25) {
  const g = new THREE.ConeGeometry(r, h, seg, 2, true);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const yy = p.getY(i), a = Math.atan2(p.getZ(i), p.getX(i));
    const k = 1 + Math.sin(a * 3 + seed) * 0.12;
    p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
    if (yy < -h / 2 + 0.01) p.setY(i, yy - droop * r * (0.6 + 0.4 * Math.sin(a * 5 + seed))); // drooping skirt
  }
  g.translate(0, y + h / 2, 0); g.computeVertexNormals();
  return colored(g, color, 0.18, seed);
}
function leaves(r, detail, p, color, seed, squash = 0.8) { return colored(xf(blob(r, detail, 0.22, seed, squash), { p }), color, 0.2, seed); }

function buildKinds(hi) {
  const BARK = 0x4a3526, DARKBARK = 0x2b2420, PINEC = 0x3a5a2c, FIRC = 0x2e4d32, OAKC = 0x5d7a2e, BIRCHC = 0x8aa040, BUSHC = 0x55732e;
  const K = [];
  // PINE: solid dark core cone + drooping needle-card tiers
  const tiersP = (n, h0, h1, r0, cnt, col, seed) => { const out = []; for (let t = 0; t < n; t++) { const f = t / (n - 1), y = h0 + (h1 - h0) * f, r = r0 * (1 - f * 0.75); out.push(cards([0, y, 0], r, cnt, r * 0.9, col, seed + t, 1, 0.35, 1)); } return out; };
  K[KIND.PINE] = [
    merge([trunk(9, 0.32, 0.12, 6, BARK), cone(2.0, 7.5, 7, 2.0, 0x1f3420, 1, 0.1), ...tiersP(5, 2.6, 8.6, 2.7, 16, PINEC, 10)]),
    merge([trunk(4, 0.3, 0.2, 4, BARK), cone(2.2, 7.8, 6, 2.0, 0x24392a, 1, 0.1), ...tiersP(3, 3, 8, 2.6, 7, PINEC, 10)]),
    merge([cone(2.3, 10.5, 5, 0.3, 0x2c4529, 1, 0)]),
  ];
  // FIR (tall, narrow, alpine)
  K[KIND.FIR] = [
    merge([trunk(12, 0.3, 0.1, 6, DARKBARK), cone(1.6, 10, 7, 1.6, 0x1a3324, 5, 0.1), ...tiersP(6, 2.0, 11.0, 2.1, 14, FIRC, 20)]),
    merge([trunk(3, 0.3, 0.2, 4, DARKBARK), cone(1.8, 10.5, 6, 1.6, 0x1f3828, 5, 0.1), ...tiersP(3, 2.5, 10, 2.0, 6, FIRC, 20)]),
    merge([cone(1.8, 12, 5, 0.3, 0x24402e, 1, 0)]),
  ];
  // OAK: branching trunk + clustered leaf-card canopies around solid inner volumes
  {
    const br = (a, l, y) => colored(xf(new THREE.CylinderGeometry(0.12, 0.22, l, 5, 1, true), { p: [Math.cos(a) * l * 0.35, y + l * 0.35, Math.sin(a) * l * 0.35], r: [Math.sin(a) * 0.8, 0, -Math.cos(a) * 0.8] }), BARK, 0.2);
    const C = [[0, 6.2, 0, 2.6], [1.9, 5.3, 0.6, 2.0], [-1.7, 5.5, 1.2, 1.9], [0.3, 5.0, -1.9, 1.8], [-0.8, 7.4, -0.6, 1.6]];
    K[KIND.OAK] = [
      merge([trunk(4.5, 0.5, 0.3, 7, BARK, 0.4), br(0.3, 3.2, 3.2), br(2.4, 3.0, 3.4), br(4.3, 2.8, 3.0),
        ...C.map((c, i) => leaves(c[3] * 0.62, 1, [c[0], c[1], c[2]], 0x2f4419, i + 1)),
        ...C.map((c, i) => cards([c[0], c[1], c[2]], c[3], hi ? 22 : 14, c[3] * 0.95, OAKC, i + 1, 0))]),
      merge([trunk(4.5, 0.5, 0.3, 5, BARK), leaves(2.3, 0, [0, 6.0, 0], 0x34491d, 1, 0.75), cards([0, 6.0, 0], 3.2, 18, 2.6, OAKC, 1, 0), cards([1.4, 5.0, 0.8], 2.0, 8, 1.8, OAKC, 2, 0)]),
      merge([trunk(4, 0.5, 0.4, 3, BARK), leaves(3.2, 0, [0, 6.0, 0], 0x40592a, 1, 0.75)]),
    ];
  }
  // BIRCH
  K[KIND.BIRCH] = [
    merge([trunk(8, 0.2, 0.1, 6, 0xd8d2c4, 0.3), leaves(0.8, 1, [0.2, 6.4, 0], 0x55692a, 1, 1.3),
      cards([0.2, 6.5, 0], 1.6, 16, 1.3, BIRCHC, 1, 0, 1.4), cards([-0.8, 5.0, 0.4], 1.3, 10, 1.1, BIRCHC, 2, 0, 1.3), cards([0.7, 4.4, -0.5], 1.2, 9, 1.0, BIRCHC, 3, 0, 1.3)]),
    merge([trunk(8, 0.2, 0.1, 4, 0xd8d2c4), leaves(1.0, 0, [0, 5.8, 0], 0x5d7330, 1, 1.5), cards([0, 5.6, 0], 1.9, 12, 1.6, BIRCHC, 1, 0, 1.5)]),
    merge([trunk(6, 0.2, 0.2, 3, 0xd8d2c4), leaves(1.8, 0, [0, 5.8, 0], 0x6a8034, 1, 1.5)]),
  ];
  // DEAD / burnt
  {
    const twig = (a, l, y, tilt) => colored(xf(new THREE.CylinderGeometry(0.05, 0.14, l, 4, 1, true), { p: [Math.cos(a) * l * 0.4, y + l * 0.4, Math.sin(a) * l * 0.4], r: [Math.sin(a) * tilt, 0, -Math.cos(a) * tilt] }), DARKBARK, 0.3);
    K[KIND.DEAD] = [
      merge([trunk(6, 0.35, 0.08, 6, DARKBARK, 0.8), twig(0.5, 2.6, 2.5, 0.9), twig(2.2, 2.2, 3.4, 1.0), twig(3.9, 2.0, 4.2, 0.8), twig(5.2, 1.6, 2.0, 1.1)]),
      merge([trunk(6, 0.35, 0.1, 4, DARKBARK, 0.8), twig(0.5, 2.6, 2.5, 0.9), twig(3.0, 2.2, 3.4, 1.0)]),
      merge([trunk(6, 0.35, 0.1, 3, DARKBARK)]),
    ];
  }
  // CACTUS (saguaro)
  {
    const CC = 0x4f7a3a;
    const arm = (side, y, h) => [colored(xf(new THREE.CylinderGeometry(0.22, 0.22, 1.1, 7), { p: [side * 0.65, y, 0], r: [0, 0, Math.PI / 2] }), CC, 0.1),
      colored(xf(new THREE.CapsuleGeometry(0.22, h, 3, 7), { p: [side * 1.15, y + h / 2, 0] }), CC, 0.1)];
    K[KIND.CACTUS] = [
      merge([colored(xf(new THREE.CapsuleGeometry(0.38, 4.6, 4, 9), { p: [0, 2.6, 0] }), CC, 0.1), ...arm(1, 2.2, 1.6), ...arm(-1, 3.0, 1.2)]),
      merge([colored(xf(new THREE.CapsuleGeometry(0.38, 4.6, 2, 5), { p: [0, 2.6, 0] }), CC, 0.1), ...arm(1, 2.2, 1.6)]),
      merge([colored(xf(new THREE.CylinderGeometry(0.38, 0.38, 5.2, 4), { p: [0, 2.6, 0] }), CC, 0.1)]),
    ];
  }
  // BUSH
  K[KIND.BUSH] = [
    merge([leaves(0.7, 1, [0, 0.6, 0], 0x2e4319, 1, 0.7), cards([0, 0.7, 0], 1.2, 14, 1.1, BUSHC, 1, 0, 0.7), cards([0.8, 0.5, 0.3], 0.8, 7, 0.8, BUSHC, 2, 0, 0.7)]),
    merge([leaves(0.8, 0, [0, 0.6, 0], 0x3a5422, 1, 0.65), cards([0, 0.7, 0], 1.3, 8, 1.2, BUSHC, 1, 0, 0.7)]),
    merge([leaves(1.2, 0, [0, 0.6, 0], 0x4a6330, 1, 0.65)]),
  ];
  // ROCK (boulder)
  {
    const RC = 0x7d776e;
    K[KIND.ROCK] = [
      merge([colored(xf(blob(1.6, hi ? 3 : 2, 0.28, 7, 0.62), { p: [0, 0.4, 0] }), RC, 0.18)]),
      merge([colored(xf(blob(1.6, 1, 0.28, 7, 0.62), { p: [0, 0.4, 0] }), RC, 0.18)]),
      merge([colored(xf(blob(1.6, 0, 0.2, 7, 0.62), { p: [0, 0.4, 0] }), RC, 0.18)]),
    ];
  }
  return K;
}

function addWind(mat, uniforms) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  #ifdef USE_INSTANCING
  { vec3 ip = instanceMatrix[3].xyz; float k = max(0.0, position.y - 1.2);
    float sway = sin(uTime * 1.3 + ip.x * 0.07 + ip.z * 0.05) + 0.4 * sin(uTime * 3.1 + ip.z * 0.3);
    float flutter = sin(uTime * 7.0 + dot(position, vec3(3.1, 2.3, 2.7))) * 0.012 * k;
    transformed.x += sway * k * k * 0.006 + flutter; transformed.z += cos(uTime * 1.1 + ip.x * 0.05) * k * k * 0.004 + flutter * 0.7; }
  #endif`);
  };
  mat.customProgramCacheKey = () => 'wind';
}

// ---------- placement ----------
const STRIDE = 5; // x, y, z, rotY, scale
export class Foliage {
  constructor(ctx, world, preset, terrain) {
    this.ctx = ctx; this.world = world; this.preset = preset;
    const hi = preset.treeDensity >= 1;
    this.ranges = hi ? [150, 520, preset.treeDistance] : [70, 280, preset.treeDistance];
    this.kinds = buildKinds(hi);
    this.CH = 256; this.NC = Math.ceil(W.size / this.CH);
    this.chunks = []; // chunk -> kind -> Float32Array
    this._place();
    this.uniforms = { uTime: { value: 0 } };
    this.atlas = typeof document !== 'undefined' ? leafAtlas() : null;
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, map: this.atlas, alphaTest: 0.45, side: THREE.DoubleSide });
    addWind(this.material, this.uniforms);
    this.rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    this.meshes = [];
    this.group = new THREE.Group(); ctx.scene.add(this.group);
    for (let k = 0; k < NK; k++) {
      this.meshes[k] = [];
      for (let l = 0; l < 3; l++) {
        const cap = Math.max(64, this._capacity(k, l));
        const m = new THREE.InstancedMesh(this.kinds[k][l], k === KIND.ROCK ? this.rockMat : this.material, cap);
        m.count = 0; m.frustumCulled = false;
        m.castShadow = l === 0 && preset.shadows; m.receiveShadow = l === 0;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(m); this.meshes[k][l] = m;
      }
    }
    this._last = new THREE.Vector3(1e9, 0, 0);
    this.grass = preset.grassDensity > 0 ? new Grass(ctx, world, terrain, preset) : null;
  }
  // Swap LOD0/LOD1 of the tree kinds for ez-tree models (models/trees.glb); LOD2 stays procedural.
  async useModels(url, loader) {
    const g = await loader.loadAsync(url);
    const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
    g.scene.updateMatrixWorld(true);
    let swapped = 0;
    g.scene.traverse(o => {
      if (!o.isMesh && !o.isGroup) return;
      const m = /^(\w+)_(\d)$/.exec(o.name); if (!m || KIND[m[1]] === undefined) return;
      const parts = o.isMesh ? [o] : o.children.filter(c => c.isMesh);
      if (parts.length < 2) return;
      const f32 = (a) => { const o = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) o[i * a.itemSize + j] = a.getComponent(i, j); return new THREE.BufferAttribute(o, a.itemSize); };
      const geos = parts.map(p => { const q = new THREE.BufferGeometry(); for (const n of ['position', 'normal', 'uv']) if (p.geometry.attributes[n]) q.setAttribute(n, f32(p.geometry.attributes[n])); q.setIndex(p.geometry.index); q.applyMatrix4(p.matrixWorld); q.attributes.normal && q.normalizeNormals(); for (const a of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(a)) q.deleteAttribute(a); return q; });
      const geo = mergeGeometries(geos, true);
      const mats = parts.map(p => { const mt = p.material.clone(); mt.roughness = 1.0; mt.metalness = 0;
        if (mt.alphaTest || mt.alphaMode) { mt.alphaTest = 0.5; mt.transparent = false; mt.side = THREE.DoubleSide; } addWind(mt, this.uniforms); return mt; });
      const k = KIND[m[1]], l = +m[2], mesh = this.meshes[k][l];
      mesh.geometry = geo; mesh.material = mats; swapped++;
      mesh.customDepthMaterial = undefined;
    });
    // ez-tree LOD0 is dense: pull the LOD0 ring in, keep LOD1 for the middle distance
    const hi = this.preset.treeDensity >= 1;
    this.ranges = hi ? [80, 300, this.preset.treeDistance] : [45, 180, this.preset.treeDistance];
    this._last.set(1e9, 0, 0);
    return swapped;
  }
  // Far LOD: replace the cone stand-ins with camera-facing impostors baked from the real LOD0 trees.
  // 8 azimuth views per kind -> albedo atlas + view-space normal atlas, so the sun still shades them.
  bakeImpostors(renderer) {
    const hi = this.preset.treeDensity >= 1, FW = this.preset.impostor || (hi ? 192 : 128), FH = FW * 2, NF = 8;
    const kinds = [KIND.PINE, KIND.FIR, KIND.OAK, KIND.BIRCH, KIND.DEAD];
    const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    const prevRT = renderer.getRenderTarget(), prevCol = renderer.getClearColor(new THREE.Color()), prevA = renderer.getClearAlpha();
    const prevTM = renderer.toneMapping, prevVP = renderer.getViewport(new THREE.Vector4()), prevSc = renderer.getScissor(new THREE.Vector4()), prevST = renderer.getScissorTest();
    renderer.toneMapping = THREE.NoToneMapping;
    const nrmMat = (src) => new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { map: { value: src.map || null }, useMap: { value: src.map ? 1 : 0 }, alphaTest: { value: src.alphaTest || 0.5 }, midY: { value: 5 } },
      vertexShader: `varying vec3 vN; varying vec2 vUv; varying vec3 vW;
        void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform sampler2D map; uniform float useMap, alphaTest, midY; varying vec3 vN; varying vec2 vUv; varying vec3 vW;
        void main(){ float a = useMap > 0.5 ? texture2D(map, vUv).a : 1.0; if (a < alphaTest) discard;
          vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
          vec3 s = normalize(vec3(vW.x, (vW.y - midY) * 0.6, vW.z) + vec3(0.0, 0.35, 0.0));
          n = normalize(mix(n, s, 0.65));
          gl_FragColor = vec4(normalize(mat3(viewMatrix) * n) * 0.5 + 0.5, 1.0); }`,
    });
    const albMat = (src) => new THREE.MeshBasicMaterial({ map: src.map || null, color: src.color, vertexColors: !!src.vertexColors, alphaTest: src.alphaTest || 0.5, side: THREE.DoubleSide });
    const CLEAR = { [KIND.PINE]: 0x1f3320, [KIND.FIR]: 0x1c3122, [KIND.OAK]: 0x2f4319, [KIND.BIRCH]: 0x4a5c26, [KIND.DEAD]: 0x2b2420 };
    let n = 0;
    for (const k of kinds) {
      const src = this.meshes[k][0], geo = src.geometry, mats = Array.isArray(src.material) ? src.material : [src.material];
      geo.computeBoundingBox();
      const bb = geo.boundingBox, p = geo.attributes.position;
      let R = 0; for (let i = 0; i < p.count; i++) R = Math.max(R, Math.hypot(p.getX(i), p.getZ(i)));
      const y0 = Math.min(0, bb.min.y), H0 = bb.max.y - y0;
      const Wq = Math.max(2 * R * 1.02, H0 * FW / FH), Hq = Wq * FH / FW;  // frame aspect is fixed; pad the short side
      const midY = y0 + H0 / 2, top = y0 + Hq;
      cam.left = -Wq / 2; cam.right = Wq / 2; cam.top = Hq / 2; cam.bottom = -Hq / 2; cam.updateProjectionMatrix();
      const mk = () => { const t = new THREE.WebGLRenderTarget(FW * NF, FH, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }); t.texture.anisotropy = 4; return t; };
      const rtA = mk(), rtN = mk();
      const nm = mats.map(nrmMat); for (const m of nm) m.uniforms.midY.value = midY;
      const am = mats.map(albMat);
      const mesh = new THREE.Mesh(geo, am); scene.add(mesh);
      for (const [rt, ms, col, a] of [[rtA, am, CLEAR[k], 0], [rtN, nm, 0x8080ff, 0]]) {
        mesh.material = Array.isArray(src.material) ? ms : ms[0];
        renderer.setRenderTarget(rt); renderer.setClearColor(col, a); renderer.setScissorTest(false); renderer.clear();
        renderer.setScissorTest(true);
        for (let f = 0; f < NF; f++) {
          const ang = f / NF * Math.PI * 2;
          cam.position.set(Math.sin(ang) * 50, y0 + Hq / 2, Math.cos(ang) * 50); cam.lookAt(0, y0 + Hq / 2, 0);
          rt.viewport.set(f * FW, 0, FW, FH); rt.scissor.set(f * FW, 0, FW, FH);
          renderer.setRenderTarget(rt); renderer.render(scene, cam);
        }
        rt.viewport.set(0, 0, FW * NF, FH); rt.scissor.set(0, 0, FW * NF, FH);
      }
      scene.remove(mesh); for (const m of [...nm, ...am]) m.dispose();
      // quad: base at y0, faces the camera around the trunk axis (see vertex patch below)
      const q = new THREE.PlaneGeometry(Wq, Hq); q.translate(0, y0 + Hq / 2, 0);
      const mat = new THREE.MeshStandardMaterial({ map: rtA.texture, normalMap: rtN.texture, roughness: 0.92, metalness: 0, alphaTest: 0.38, side: THREE.FrontSide });
      mat.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader
          .replace('#include <beginnormal_vertex>', `
  vec3 objectNormal = vec3(0.0, 0.0, 1.0); vec3 imRight = vec3(1.0, 0.0, 0.0);
  #ifdef USE_INSTANCING
  { mat3 IR = mat3(instanceMatrix); vec3 lc = transpose(IR) * (cameraPosition - instanceMatrix[3].xyz) / dot(IR[0], IR[0]);
    vec2 d = normalize(lc.xz + vec2(1e-4, 0.0)); objectNormal = vec3(d.x, 0.0, d.y); imRight = vec3(d.y, 0.0, -d.x);
    float fr = mod(floor(atan(d.x, d.y) / 6.2831853 * ${NF}.0 + 0.5), ${NF}.0);
    vMapUv.x = (vMapUv.x + fr) / ${NF}.0; vNormalMapUv.x = (vNormalMapUv.x + fr) / ${NF}.0; }
  #endif`)
          .replace('#include <begin_vertex>', `vec3 transformed = imRight * position.x + vec3(0.0, position.y, 0.0);`);
      };
      mat.customProgramCacheKey = () => 'impostor' + NF;
      const m2 = this.meshes[k][2]; m2.geometry.dispose(); m2.geometry = q; m2.material = mat; m2.castShadow = false;
      this.impostors = this.impostors || []; this.impostors.push(rtA, rtN);
      n++;
    }
    renderer.setRenderTarget(prevRT); renderer.setClearColor(prevCol, prevA); renderer.toneMapping = prevTM;
    renderer.setViewport(prevVP); renderer.setScissor(prevSc); renderer.setScissorTest(prevST);
    return n;
  }
  _capacity(k, l) {
    // upper bound: all instances of the kind that could be within the LOD ring (estimated from total density)
    let total = 0; for (const ch of this.chunks) total += ch[k].length / STRIDE;
    const area = Math.PI * this.ranges[l] * this.ranges[l], land = 11e6;
    return Math.min(total, Math.ceil(total * Math.min(1, area / land) * 2.5) + 200);
  }
  _place() {
    const w = this.world, d = this.preset.treeDensity, R = rng(4242);
    const lists = []; for (let c = 0; c < this.NC * this.NC; c++) { lists.push([]); for (let k = 0; k < NK; k++) lists[c].push([]); }
    const cell = 6.5, n = Math.floor(W.size / cell), bw = new Float32Array(6), nrm = new THREE.Vector3();
    const nz = w.noise.hills, det = w.noise.detail;
    const towns = w.towns;
    for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) {
      const x = -W.half + (ix + 0.15 + R() * 0.7) * cell, z = -W.half + (iz + 0.15 + R() * 0.7) * cell;
      const roll = R();
      if (roll > 0.9 * d + 0.08) continue;
      const y = w.sample(x, z);
      if (y < 1.5) continue;
      if (w.water(x, z) > y - 0.3) continue;
      if (w.maskAt(x, z, 3) > 0.3 || w.maskAt(x, z, 0) > 0.05) continue; // no foliage on roads, river beds, lake shores
      w.normal(x, z, nrm);
      w.biomeWeights(x, z, bw);
      const grove = nz.GetNoise(x * 2.2, z * 2.2) * 0.5 + 0.5;      // groves and clearings
      const fine = det.GetNoise(x * 0.6, z * 0.6) * 0.5 + 0.5;
      const wet = w.maskAt(x, z, 1);
      let townNear = 0;
      if (towns.some(t => t.city && Math.hypot(x - t.x, z - t.z) < t.r)) continue;
      for (const t of towns) { const dd = Math.hypot(x - t.x, z - t.z); if (dd < t.r * 1.1) townNear = Math.max(townNear, 1 - dd / (t.r * 1.1)); }
      const flat = nrm.y;
      const p = new Float32Array(NK);
      const treeOK = flat > 0.78 && townNear < 0.15;
      if (treeOK) {
        p[KIND.PINE] += bw[BIOME.FOREST] * 0.32 * fine + bw[BIOME.COAST] * 0.05 * grove + bw[BIOME.ALPINE] * 0.12 * smooth(215, 140, y);
        p[KIND.FIR] += bw[BIOME.ALPINE] * 0.3 * smooth(225, 150, y) * grove + bw[BIOME.FOREST] * 0.12 * (1 - fine);
        const grov = smooth(0.56, 0.72, grove); // closed-canopy groves in the vale, open meadow between them
        p[KIND.OAK] += bw[BIOME.FOREST] * 0.18 * (1 - fine) + bw[BIOME.VALLEY] * (0.01 + 0.5 * grov) + wet * 0.12;
        p[KIND.BIRCH] += bw[BIOME.VALLEY] * (0.02 * grove + 0.22 * grov) + bw[BIOME.FOREST] * 0.05 * grove + wet * 0.16;
        p[KIND.DEAD] += bw[BIOME.ASH] * 0.035 + bw[BIOME.DESERT] * 0.004;
        p[KIND.CACTUS] += bw[BIOME.DESERT] * 0.02 * (1 - wet);
        const clearing = smooth(0.28, 0.4, grove);
        p[KIND.PINE] *= clearing; p[KIND.OAK] *= bw[BIOME.FOREST] > 0.5 ? clearing : 1; p[KIND.FIR] *= clearing;
      }
      if (flat > 0.7 && townNear < 0.5) p[KIND.BUSH] += (bw[BIOME.VALLEY] + bw[BIOME.COAST] + bw[BIOME.FOREST]) * 0.04 + bw[BIOME.DESERT] * 0.015 + wet * 0.12
        + bw[BIOME.VALLEY] * 0.2 * smooth(0.46, 0.56, grove) * (1 - smooth(0.62, 0.7, grove)); // shrubby grove margins
      p[KIND.ROCK] += (bw[BIOME.ALPINE] * 0.03 + bw[BIOME.DESERT] * 0.012 + bw[BIOME.ASH] * 0.03) * (flat < 0.85 ? 2.5 : 1) + wet * 0.02 + 0.002;
      if (townNear > 0.5) p[KIND.ROCK] = 0;
      // pick
      let r = R(), kind = -1;
      for (let k = 0; k < NK; k++) { if (r < p[k]) { kind = k; break; } r -= p[k]; }
      if (kind < 0) continue;
      const ci = Math.min(this.NC - 1, Math.floor((z + W.half) / this.CH)) * this.NC + Math.min(this.NC - 1, Math.floor((x + W.half) / this.CH));
      const s = kind === KIND.ROCK ? 0.5 + Math.pow(R(), 2.5) * 2.2 : kind === KIND.BUSH ? 0.7 + R() * 0.6 : 0.75 + R() * 0.75;
      const sink = kind === KIND.ROCK ? s * 0.35 : 0.15;
      lists[ci][kind].push(x, y - sink, z, R() * Math.PI * 2, s);
    }
    this.chunks = lists.map(l => l.map(a => new Float32Array(a)));
    this.total = this.chunks.reduce((s, ch) => s + ch.reduce((a, b) => a + b.length / STRIDE, 0), 0);
  }
  // add hand-placed instances (city street trees) after placement; grows the instanced meshes of that kind
  addStatic(kind, pts, s0 = 0.55, s1 = 0.75) {
    if (!pts.length) return;
    const R = rng(777), add = this.chunks.map(() => []);
    for (const [x, y, z] of pts) {
      const ci = Math.min(this.NC - 1, Math.floor((z + W.half) / this.CH)) * this.NC + Math.min(this.NC - 1, Math.floor((x + W.half) / this.CH));
      add[ci].push(x, y - 0.1, z, R() * Math.PI * 2, s0 + R() * (s1 - s0));
    }
    add.forEach((a, ci) => { if (a.length) { const old = this.chunks[ci][kind], n = new Float32Array(old.length + a.length); n.set(old); n.set(a, old.length); this.chunks[ci][kind] = n; } });
    for (let l = 0; l < 3; l++) {
      const o = this.meshes[kind][l], m = new THREE.InstancedMesh(o.geometry, o.material, o.instanceMatrix.count + pts.length);
      m.count = 0; m.frustumCulled = false; m.castShadow = o.castShadow; m.receiveShadow = o.receiveShadow;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.remove(o); o.dispose(); this.group.add(m); this.meshes[kind][l] = m;
    }
    this._last.set(1e9, 0, 0);
  }
  // iterate instances within r of (x, z) (for colliders)
  // remove trees/bushes/rocks from a circle (points of interest built after placement)
  clearArea(x, z, r) {
    const c0 = Math.max(0, Math.floor((x - r + W.half) / this.CH)), c1 = Math.min(this.NC - 1, Math.floor((x + r + W.half) / this.CH));
    const r0 = Math.max(0, Math.floor((z - r + W.half) / this.CH)), r1 = Math.min(this.NC - 1, Math.floor((z + r + W.half) / this.CH));
    let n = 0;
    for (let cr = r0; cr <= r1; cr++) for (let cc = c0; cc <= c1; cc++) for (const a of this.chunks[cr * this.NC + cc])
      for (let i = 0; i < a.length; i += STRIDE) if ((a[i] - x) ** 2 + (a[i + 2] - z) ** 2 < r * r) { a[i] = 1e7; a[i + 2] = 1e7; n++; }
    this._last.set(1e9, 0, 0); return n;
  }
  forEachNear(x, z, r, fn) {
    const c0 = Math.max(0, Math.floor((x - r + W.half) / this.CH)), c1 = Math.min(this.NC - 1, Math.floor((x + r + W.half) / this.CH));
    const r0 = Math.max(0, Math.floor((z - r + W.half) / this.CH)), r1 = Math.min(this.NC - 1, Math.floor((z + r + W.half) / this.CH));
    for (let cr = r0; cr <= r1; cr++) for (let cc = c0; cc <= c1; cc++) {
      const ch = this.chunks[cr * this.NC + cc];
      for (let k = 0; k < NK; k++) {
        if (!COLLIDE_R[k]) continue;
        const a = ch[k];
        for (let i = 0; i < a.length; i += STRIDE) if (Math.abs(a[i] - x) < r && Math.abs(a[i + 2] - z) < r) fn(k, a[i], a[i + 1], a[i + 2], a[i + 4], COLLIDE_R[k] * a[i + 4], (cr * this.NC + cc) * 1e6 + k * 1e5 + i / STRIDE);
      }
    }
  }
  update(camera, time) {
    this.uniforms.uTime.value = time;
    if (this.grass) this.grass.update(camera, time);
    const cp = camera.position;
    if (this._last.distanceToSquared(cp) < 20 * 20) return;
    this._last.copy(cp);
    const [r0, r1, r2] = this.ranges, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
    const counts = []; for (let k = 0; k < NK; k++) counts.push([0, 0, 0]);
    const cmin = Math.max(0, Math.floor((cp.x - r2 + W.half) / this.CH)), cmax = Math.min(this.NC - 1, Math.floor((cp.x + r2 + W.half) / this.CH));
    const rmin = Math.max(0, Math.floor((cp.z - r2 + W.half) / this.CH)), rmax = Math.min(this.NC - 1, Math.floor((cp.z + r2 + W.half) / this.CH));
    for (let cr = rmin; cr <= rmax; cr++) for (let cc = cmin; cc <= cmax; cc++) {
      const ch = this.chunks[cr * this.NC + cc];
      for (let k = 0; k < NK; k++) {
        const a = ch[k], ms = this.meshes[k];
        const rk = k === KIND.BUSH || k === KIND.ROCK ? 0.55 : 1; // small things vanish sooner
        for (let i = 0; i < a.length; i += STRIDE) {
          const dx = a[i] - cp.x, dz = a[i + 2] - cp.z, d2 = dx * dx + dz * dz;
          const l = d2 < r0 * r0 * rk ? 0 : d2 < r1 * r1 * rk ? 1 : d2 < r2 * r2 * rk ? 2 : 3;
          if (l > 2) continue;
          const mesh = ms[l], n = counts[k][l];
          if (n >= mesh.instanceMatrix.count) continue;
          e.set(0, a[i + 3], 0); q.setFromEuler(e); v.set(a[i], a[i + 1], a[i + 2]); s.setScalar(a[i + 4]);
          m4.compose(v, q, s); mesh.setMatrixAt(n, m4);
          counts[k][l] = n + 1;
        }
      }
    }
    for (let k = 0; k < NK; k++) for (let l = 0; l < 3; l++) { const m = this.meshes[k][l]; m.count = counts[k][l]; m.instanceMatrix.needsUpdate = true; }
  }
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------- GPU grass ----------
function foliageMap(world) {
  const N = 512, data = new Uint8Array(N * N * 4), bw = new Float32Array(6), nrm = new THREE.Vector3();
  const COL = [[0.42, 0.52, 0.22], [0.30, 0.50, 0.15], [0.62, 0.55, 0.32], [0.22, 0.40, 0.13], [0.33, 0.47, 0.22], [0.34, 0.31, 0.22]];
  const DENS = [0.75, 1.0, 0.25, 0.6, 0.7, 0.05];
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const x = (c + 0.5) / N * W.size - W.half, z = (r + 0.5) / N * W.size - W.half;
    world.biomeWeights(x, z, bw); world.normal(x, z, nrm);
    const y = world.sample(x, z);
    let col = [0, 0, 0], dens = 0;
    for (let k = 0; k < 6; k++) { for (let j = 0; j < 3; j++) col[j] += COL[k][j] * bw[k]; dens += DENS[k] * bw[k]; }
    dens *= smooth(0.72, 0.88, nrm.y) * smooth(250, 200, y) * smooth(2.0, 4.0, y);
    dens *= 1 - world.maskAt(x, z, 0) * 0.95;               // roads
    for (const t of world.towns) { const d = Math.hypot(x - t.x, z - t.z); if (t.city && d < t.r) dens = 0; else if (d < t.r) dens *= 0.35 + 0.65 * smooth(t.r * 0.3, t.r, d); }
    dens *= 1 - Math.min(1, world.maskAt(x, z, 2) * 0.7);   // town centres
    if (world.water(x, z) > y - 0.2) dens = 0;
    const i = (r * N + c) * 4;
    data[i] = col[0] * 255; data[i + 1] = col[1] * 255; data[i + 2] = col[2] * 255; data[i + 3] = Math.min(1, dens) * 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

export class Grass {
  constructor(ctx, world, terrain, preset) {
    const hi = preset.grassDensity >= 1;
    this.spacing = hi ? 0.36 : 0.75;
    this.radius = hi ? 40 : 22;
    const n = Math.ceil(this.radius * 2 / this.spacing); this.n = n;
    // one clump = 3 curved blades (4 segments each)
    const pos = [], uvs = [], idx = [];
    // 7 thin tapered blades per clump (3 segments), each with its own face normal stored in 'normal'
    const nrm = [];
    const NB = hi ? 11 : 7;
    for (let b = 0; b < NB; b++) {
      const a = b * 0.9 + 0.4, rr = 0.04 + 0.26 * ((b * 0.37) % 1), ox = Math.cos(a * 2.3) * rr, oz = Math.sin(a * 2.3) * rr, dx = Math.cos(a), dz = Math.sin(a);
      const lean = 0.12 + 0.2 * ((b * 0.61) % 1), hk = 0.45 + 0.55 * ((b * 0.73) % 1);
      const base = pos.length / 3;
      for (let s = 0; s <= 3; s++) {
        const t = s / 3, wdt = (hi ? 0.022 : 0.03) * (1 - Math.pow(t, 1.6) * 0.96);
        const lx = -dz * lean * t * t, lz = dx * lean * t * t;
        pos.push(ox - dx * wdt + lx, t * hk, oz - dz * wdt + lz, ox + dx * wdt + lx, t * hk, oz + dz * wdt + lz);
        uvs.push(0, t, 1, t);
        nrm.push(-dz, 0.35, dx, -dz, 0.35, dx);
      }
      for (let s = 0; s < 3; s++) { const i0 = base + s * 2; idx.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2); }
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setIndex(idx); g.instanceCount = n * n;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.uniforms = {
      uHeight: { value: terrain.heightTex }, uControl: { value: terrain.controlTex }, uFol: { value: foliageMap(world) }, uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() }, uSnap: { value: new THREE.Vector2() }, uN: { value: n }, uSpacing: { value: this.spacing },
      uRadius: { value: this.radius }, uRes: { value: W.res }, uCell: { value: W.cell }, uHalf: { value: W.half }, uSize: { value: W.size },
      uPush: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
      uKill: { value: new THREE.Vector4(world.city ? world.city.x : 1e9, world.city ? world.city.z : 1e9, world.city ? world.city.half + 25 : 0, 0) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color(1, 1, 1) }, uSky: { value: new THREE.Color(0.5, 0.6, 0.8) },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, side: THREE.DoubleSide,
      vertexShader: `
uniform sampler2D uHeight; uniform highp usampler2D uControl; uniform sampler2D uFol; uniform float uTime, uN, uSpacing, uRadius, uRes, uCell, uHalf, uSize;
// terrain layers grass can grow on (grass, moss, dry grass, forest floor); cobbles, paths, sand, rock stay bare
float growL(int id){ return (id == 0 || id == 4 || id == 10) ? 1.0 : (id == 11 ? 0.6 : 0.0); }
float growC(uint c){ float b = float(c >> 14u & 0xFFu) / 255.0; return mix(growL(int(c >> 27u & 0x1Fu)), growL(int(c >> 22u & 0x1Fu)), b); }
float growAt(vec2 wxz){
  vec2 g = clamp((wxz + uHalf) / uCell, vec2(0.0), vec2(uRes - 1.001)); ivec2 i = ivec2(floor(g)); vec2 f = fract(g);
  float a = growC(texelFetch(uControl, i, 0).r), b = growC(texelFetch(uControl, i + ivec2(1, 0), 0).r);
  float c = growC(texelFetch(uControl, i + ivec2(0, 1), 0).r), d = growC(texelFetch(uControl, i + ivec2(1, 1), 0).r);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
uniform vec3 uCam; uniform vec2 uSnap; uniform vec4 uPush[4]; uniform vec4 uKill;
varying vec3 vCol; varying float vT; varying vec3 vN; varying vec4 vTraits; varying vec2 vUv; varying vec3 vWP; varying float vFar;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float th(vec2 wxz){
  vec2 g = clamp((wxz + uHalf) / uCell, vec2(0.0), vec2(uRes - 1.001)); ivec2 i = ivec2(floor(g)); vec2 f = fract(g);
  float a = texelFetch(uHeight, i, 0).r, b = texelFetch(uHeight, i + ivec2(1, 0), 0).r, c = texelFetch(uHeight, i + ivec2(0, 1), 0).r, d = texelFetch(uHeight, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
void main(){
  float id = float(gl_InstanceID);
  vec2 g = vec2(mod(id, uN), floor(id / uN)) - uN * 0.5;
  vec2 cellW = uSnap + g;                       // world cell index -> stable hashing as the camera moves
  float r1 = h2(cellW), r2 = h2(cellW + 17.3), r3 = h2(cellW + 41.9), r4 = h2(cellW + 73.1);
  vec2 xz = (cellW + vec2(r1, r2)) * uSpacing;
  vec4 fol = texture(uFol, (xz + uHalf) / uSize);
  float dist = length(xz - uCam.xz);
  float fade = 1.0 - smoothstep(uRadius * 0.6, uRadius, dist);
  float dens = mix(0.55, 1.0, fol.a) * smoothstep(0.6, 0.92, growAt(xz)) * step(0.02, fol.a);
  float keep = step(r3, clamp(dens * 1.4, 0.0, 1.0));
  keep *= 1.0 - step(max(abs(xz.x - uKill.x), abs(xz.y - uKill.y)), uKill.z); // no grass in Ironhaven
  // GrassSimulation-style traits: maturity, colour seed, misc seed, regional patch value
  float regional = sin(xz.x * 0.031 + sin(xz.y * 0.017) * 2.0) * 0.5 + sin(xz.y * 0.027 - xz.x * 0.011) * 0.5;
  float maturity = clamp(r4 * 0.8 + regional * 0.25 + 0.1, 0.0, 1.0);
  float hgt = (0.2 + r1 * 0.26) * (0.6 + dens * 0.5) * mix(0.8, 1.25, maturity) * keep * fade * smoothstep(0.0, 0.15, dens * 1.4 - r3 + 0.1);
  float ang = r2 * 6.2831; float cs = cos(ang), sn = sin(ang);
  vec3 p = vec3(cs * position.x - sn * position.z, position.y * hgt, sn * position.x + cs * position.z);
  vec3 fn = vec3(cs * normal.x - sn * normal.z, normal.y, sn * normal.x + cs * normal.z);
  // gust + flutter wind, push away from characters / vehicles
  float t = position.y;
  float gust = smoothstep(0.2, 1.0, sin(uTime * 0.35 + xz.x * 0.018 + xz.y * 0.011) * 0.5 + 0.5);
  vec2 wind = vec2(0.85, 0.35) * (0.08 + gust * 0.22) + vec2(sin(uTime * 1.7 + xz.x * 0.21 + xz.y * 0.13), cos(uTime * 1.3 + xz.y * 0.17)) * 0.06;
  wind += vec2(sin(uTime * 6.0 + r3 * 40.0), cos(uTime * 5.3 + r1 * 30.0)) * 0.02 * (0.3 + gust);
  vec2 bend = wind * t * t;
  for (int k = 0; k < 4; k++) { vec2 dd = xz - uPush[k].xz; float l = length(dd); bend += dd / max(l, 0.01) * smoothstep(uPush[k].w, 0.0, l) * t * 0.9; }
  p.xz += bend * hgt * 1.6; p.y -= dot(bend, bend) * 0.4 * hgt;
  vec3 wp = vec3(xz.x, th(xz), xz.y) + p;
  // widen distant blades a little (anti-shimmer)
  wp.xz += (vec2(cs, sn) * (uv.x - 0.5)) * 0.03 * smoothstep(8.0, uRadius, dist);
  vCol = pow(fol.rgb, vec3(2.2)); vT = t; vUv = uv; vWP = wp; vFar = smoothstep(uRadius * 0.45, uRadius * 0.95, dist);
  vTraits = vec4(maturity, r1, r3, r4); vTraits.y = regional;
  vN = normalize(fn + vec3(bend.x, 0.6 + t, bend.y) * 0.8);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  if (hgt < 0.02) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // culled blade: no flat sliver on the ground
}`,
      fragmentShader: `
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uSky; uniform vec3 uCam;
varying vec3 vCol; varying float vT; varying vec3 vN; varying vec4 vTraits; varying vec2 vUv; varying vec3 vWP; varying float vFar;
float hash1(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
// Shading after GrassSimulation (gzatravkin, ISC): maturity palette, regional drift, seed heads, root AO, translucency, dew glints
void main(){
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = vec3(-N.x, N.y, -N.z);
  float maturity = vTraits.x, regional = vTraits.y, colorSeed = vTraits.z, miscSeed = vTraits.w;
  vec3 base = vCol * vec3(0.55, 0.62, 0.5), tip = vCol * vec3(1.05, 1.08, 0.9), dry = vec3(0.62, 0.55, 0.32);
  float youngW = 1.0 - smoothstep(0.0, 0.28, maturity), oldW = smoothstep(0.72, 1.0, maturity), midW = clamp(1.0 - youngW - oldW, 0.0, 1.0);
  vec3 baseC = base * vec3(0.86, 1.2, 0.98) * youngW + mix(base, base * vec3(1.1, 1.0, 0.85), smoothstep(-0.5, 0.6, regional)) * midW + mix(base, dry * 0.6, 0.4) * oldW;
  vec3 tipC = tip * vec3(0.84, 1.15, 0.86) * youngW + mix(tip * vec3(0.9, 0.95, 1.05), tip * vec3(1.12, 1.02, 0.72), smoothstep(-0.5, 0.6, regional)) * midW + mix(tip, dry, 0.6) * oldW;
  vec3 col = mix(baseC, tipC, smoothstep(0.0, 0.85, vT));
  col = mix(col, col * dry * 1.4, smoothstep(0.6, 1.0, colorSeed) * 0.3);
  col *= 0.92 + hash1(vec2(colorSeed, miscSeed)) * 0.16;
  if (miscSeed > 0.86 && maturity > 0.55) { vec3 seedC = mix(vec3(0.72, 0.6, 0.32), vec3(0.55, 0.42, 0.22), colorSeed); col = mix(col, seedC, smoothstep(0.72, 0.85, vT)); }
  col *= mix(0.35, 1.0, smoothstep(0.0, 0.4, vT));                 // root occlusion
  vec3 L = normalize(uSunDir); float ndl = dot(N, L);
  float band = mix(clamp(ndl, 0.0, 1.0), smoothstep(-0.05, 0.12, ndl) * 0.7 + smoothstep(0.4, 0.55, ndl) * 0.3, 0.38); // same lowkey cel ramp as toon.js
  vec3 V = normalize(uCam - vWP);
  float back = pow(clamp(dot(-L, V), 0.0, 1.0), 1.4);
  // uSunColor is irradiance: Lambert 1/pi keeps blades in the same exposure as the terrain they grow from
  vec3 lit = col * (uSky * mix(0.4, 0.7, N.y * 0.5 + 0.5) + uSunColor * band * 0.36) + uSunColor * col * back * mix(0.05, 0.5, vT) * 0.3;
  if (fract(miscSeed * 91.7 + colorSeed * 13.1) > 0.965) {
    vec2 c = vec2(0.5, fract(colorSeed * 7.0) * 0.6 + 0.15); float d = length((vUv - c) * vec2(1.0, 0.35));
    lit += uSunColor * smoothstep(0.05, 0.0, d) * pow(clamp(dot(reflect(-L, N), V), 0.0, 1.0), 6.0) * 0.25;
  }
  // far blades melt into the terrain tone so the ring edge never pops
  lit = mix(lit, vCol * 0.8 * (uSky * 0.55 + uSunColor * max(L.y, 0.0) * 0.32), vFar * 0.6);
  gl_FragColor = vec4(lit, 1.0);
}`,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    ctx.scene.add(this.mesh);
    this.pushers = [];
  }
  update(camera, time) {
    const u = this.uniforms;
    u.uTime.value = time; u.uCam.value.copy(camera.position);
    u.uSnap.value.set(Math.floor(camera.position.x / this.spacing), Math.floor(camera.position.z / this.spacing));
    for (let k = 0; k < 4; k++) { const p = this.pushers[k]; if (p) u.uPush.value[k].set(p.x, p.y, p.z, p.r); else u.uPush.value[k].set(1e9, 0, 1e9, 0.01); }
  }
  setLight(sunDir, sunColor, sky) { this.uniforms.uSunDir.value.copy(sunDir); this.uniforms.uSunColor.value.copy(sunColor); this.uniforms.uSky.value.copy(sky); }
}
