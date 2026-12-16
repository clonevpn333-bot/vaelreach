// Ground-level undergrowth around the camera: Poly Haven ferns, shrubs, wild flowers and stumps (CC0, normalized by
// tools/normalize_asset.mjs), scattered deterministically per 3 m cell from the same grove / wetness / ground-layer
// fields the trees and grass use, so ferns gather under canopies, shrubs ring the grove margins, flowers dot meadows.
import * as THREE from 'three';
import { extract } from './townkit.js';
import { BIOME } from './heightmap.js';

const SETS = {
  fern: ['fern_02_a', 'fern_02_b', 'fern_02_c'],
  shrub: ['shrub_02_a', 'shrub_02_b', 'shrub_02_c', 'shrub_02_d', 'shrub_04'],
  small: ['shrub_03_a', 'shrub_03_b', 'shrub_03_c', 'shrub_03_d'],
  flower: ['dandelion_01_a', 'dandelion_01_b', 'dandelion_01_c', 'weed_plant_02_a', 'weed_plant_02_b', 'weed_plant_02_c'],
  stump: ['tree_stump_01'],
  reed: ['reed_a', 'reed_b', 'reed_c'],
};
const PROC = { reed_a: 0, reed_b: 1, reed_c: 2 };

// Procedural reed / bulrush clump (no CC0 model fits the look): curved tapered blades with a root-to-tip colour ramp
// and a few cattail heads. 1 unit = 1 m; blades 0.9-1.9 m like Typha / Phragmites at a river margin.
function reedClump(seed) {
  let st = seed * 9301 + 49297; const rnd = () => (st = (st * 9301 + 49297) % 233280) / 233280;
  const pos = [], col = [], nrm = [], idx = [];
  const root = [0.16, 0.2, 0.09], mid = [0.3, 0.38, 0.13], tip = [0.55, 0.52, 0.26];
  const NB = 44 + Math.floor(rnd() * 20);
  for (let b = 0; b < NB; b++) {
    const a = rnd() * 6.283, r = Math.sqrt(rnd()) * 0.5, ox = Math.cos(a) * r, oz = Math.sin(a) * r;
    const fa = rnd() * 6.283, dx = Math.cos(fa), dz = Math.sin(fa), h = 0.9 + rnd() * 1.0, lean = (0.08 + rnd() * 0.35) * h;
    const la = a + (rnd() - 0.5) * 1.2, lx = Math.cos(la), lz = Math.sin(la), w0 = 0.016 + rnd() * 0.012, base = pos.length / 3;
    for (let sgm = 0; sgm <= 5; sgm++) {
      const t = sgm / 5, w = w0 * (1 - Math.pow(t, 2.2) * 0.95), bx = ox + lx * lean * t * t, bz = oz + lz * lean * t * t, y = t * h * (1 - 0.12 * t * t * lean / h);
      pos.push(bx - dx * w, y, bz - dz * w, bx + dx * w, y, bz + dz * w);
      const c = t < 0.5 ? mid.map((m, i) => root[i] + (m - root[i]) * t * 2) : tip.map((m, i) => mid[i] + (m - mid[i]) * (t - 0.5) * 2);
      const k = 0.85 + rnd() * 0.0; col.push(...c.map(v => v * k), ...c.map(v => v * k));
      nrm.push(-dz + lx * 0.3, 0.45, dx + lz * 0.3, -dz + lx * 0.3, 0.45, dx + lz * 0.3);
    }
    for (let sgm = 0; sgm < 5; sgm++) { const i0 = base + sgm * 2; idx.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2); }
  }
  // cattail heads: an 8-sided spindle on a thin stalk
  const NH = 2 + Math.floor(rnd() * 4);
  for (let hd = 0; hd < NH; hd++) {
    const a = rnd() * 6.283, r = rnd() * 0.25, ox = Math.cos(a) * r, oz = Math.sin(a) * r, top = 1.3 + rnd() * 0.6;
    const ring = (y, rad, c) => { const b = pos.length / 3; for (let i = 0; i < 8; i++) { const q = i / 8 * 6.283; pos.push(ox + Math.cos(q) * rad, y, oz + Math.sin(q) * rad); col.push(...c); nrm.push(Math.cos(q), 0.2, Math.sin(q)); } return b; };
    const stalk = [0.3, 0.35, 0.16], brown = [0.2, 0.11, 0.05];
    const rings = [ring(0, 0.006, stalk), ring(top - 0.26, 0.006, stalk), ring(top - 0.24, 0.022, brown), ring(top - 0.04, 0.022, brown), ring(top, 0.006, brown), ring(top + 0.12, 0.002, stalk)];
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < 8; i++) { const a0 = rings[k] + i, a1 = rings[k] + (i + 1) % 8, b0 = rings[k + 1] + i, b1 = rings[k + 1] + (i + 1) % 8; idx.push(a0, b0, a1, a1, b0, b1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.normalizeNormals(); g.computeBoundingSphere();
  return g;
}
const GROW = (id) => (id === 0 || id === 4 || id === 10) ? 1 : id === 11 ? 0.8 : 0;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, z, k) => { const s = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };

export class Undergrowth {
  static async load(loader, scene, world, terrain, preset) {
    const u = new Undergrowth(world, terrain, preset);
    const names = Object.values(SETS).flat();
    const glbs = await Promise.all(names.map(n => PROC[n] !== undefined ? null : loader.loadAsync(`models/plants/${n}.glb`)));
    const reedMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
    names.forEach((n, i) => { u.models[n] = { parts: glbs[i] ? extract(glbs[i].scene) : [{ geo: reedClump(PROC[n] + 1), mat: reedMat, local: new THREE.Matrix4() }], meshes: null, n: 0 }; });
    for (const [n, M] of Object.entries(u.models)) {
      M.meshes = M.parts.map(P => {
        P.mat.envMapIntensity = 0.8;
        const im = new THREE.InstancedMesh(P.geo, P.mat, u.cap); im.count = 0; im.frustumCulled = false;
        im.castShadow = preset.shadows && !n.startsWith('dandelion') && !n.startsWith('weed'); im.receiveShadow = true;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); u.group.add(im); return im;
      });
    }
    scene.add(u.group);
    return u;
  }
  constructor(world, terrain, preset) {
    const hi = preset.grassDensity >= 1;
    this.world = world; this.terrain = terrain; this.models = {}; this.group = new THREE.Group();
    this.radius = hi ? 55 : 28; this.cell = 3; this.cap = hi ? 900 : 260; this.density = hi ? 1 : 0.6;
    this._near = []; this._last = new THREE.Vector3(1e9, 0, 0); this._bw = new Float32Array(6); this._n = new THREE.Vector3();
  }
  _ground(x, z) {
    const U = this.terrain.uniforms, R = U.uRes.value, C = U.uCell.value, H = U.uHalf.value;
    const gx = Math.floor((x + H) / C), gz = Math.floor((z + H) / C); if (gx < 0 || gz < 0 || gx >= R || gz >= R) return 0;
    const c = this.world.control[gz * R + gx], b = (c >>> 14 & 255) / 255;
    return GROW(c >>> 27 & 31) * (1 - b) + GROW(c >>> 22 & 31) * b;
  }
  // river / lake margin: shallow water or a low bank within a few metres of open water
  _bank(x, z, y) {
    const w = this.world, wl = w.water(x, z);
    if (wl > y - 0.15) return wl - y < 0.45 ? 1 : 0;
    if (y - wl > 1.6) return 0;
    let near = 0;
    for (const [dx, dz] of [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5], [5, 0], [-5, 0], [0, 5], [0, -5], [3.5, 3.5], [-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5]]) {
      const l = w.water(x + dx, z + dz); if (l > w.sample(x + dx, z + dz) - 0.1 && y - l < 1.6) near++;
    }
    return near ? Math.min(0.95, 0.5 + near * 0.08) : 0;
  }
  _pick(x, z, k) {
    const w = this.world, r = hash(x, z, k);
    for (const p of this._near) if ((p.x - x) ** 2 + (p.z - z) ** 2 < p.r * p.r * 0.6) return null;
    if (w.city && Math.hypot(x - w.city.x, z - w.city.z) < w.city.r0) return null;     // Ironhaven
    if (w.maskAt(x, z, 0) < 0.02 && w.maskAt(x, z, 2) < 0.85) {
      const yb = w.sample(x, z), bk = this._bank(x, z, yb);
      if (bk && r < bk * this.density) { w.biomeWeights(x, z, this._bw); if (this._bw[BIOME.DESERT] < 0.5) return { name: SETS.reed[Math.floor(hash(x, z, k + 7) * 3)], y: Math.max(yb, w.water(x, z) - 0.45), set: 'reed' }; }
    }
    if (this._ground(x, z) < 0.7) return null;
    if (w.maskAt(x, z, 0) > 0.02 || w.maskAt(x, z, 2) > 0.75) return null;               // roads, town cores
    const y = w.sample(x, z); if (w.water(x, z) > y - 0.15) return null;
    w.normal(x, z, this._n); if (this._n.y < 0.8) return null;
    w.biomeWeights(x, z, this._bw);
    const green = this._bw[BIOME.VALLEY] + this._bw[BIOME.FOREST] + this._bw[BIOME.COAST] * 0.6;
    if (green < 0.3) return null;
    const grove = w.noise.hills.GetNoise(x * 2.2, z * 2.2) * 0.5 + 0.5, wet = w.maskAt(x, z, 1);
    const inGrove = smooth(0.52, 0.66, grove) + this._bw[BIOME.FOREST] * 0.6, margin = smooth(0.44, 0.54, grove) * (1 - smooth(0.6, 0.68, grove));
    const pFern = (0.34 * inGrove + 0.25 * wet) * green, pShrub = (0.22 * margin + 0.05 * inGrove + 0.1 * wet) * green;
    const pSmall = 0.06 * green, pFlower = 0.16 * (1 - inGrove) * green, pStump = 0.012 * inGrove;
    let t = r * 0.8 / this.density;
    for (const [set, p] of [['fern', pFern], ['shrub', pShrub], ['small', pSmall], ['flower', pFlower], ['stump', pStump]]) {
      if (t < p) { const L = SETS[set]; return { name: L[Math.floor(hash(x, z, k + 7) * L.length)], y, set }; }
      t -= p;
    }
    return null;
  }
  update(cam) {
    if (this._last.distanceToSquared(cam) < 16) return;
    this._last.copy(cam);
    this._near = (this.world.pois || []).filter(p => Math.hypot(p.x - cam.x, p.z - cam.z) < this.radius + p.r);
    for (const M of Object.values(this.models)) M.n = 0;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), mm = new THREE.Matrix4();
    const C = this.cell, R = this.radius, cx = Math.floor(cam.x / C), cz = Math.floor(cam.z / C), n = Math.ceil(R / C);
    for (let iz = -n; iz <= n; iz++) for (let ix = -n; ix <= n; ix++) {
      if (ix * ix + iz * iz > n * n) continue;
      const gx = cx + ix, gz = cz + iz;
      for (let k = 0; k < 2; k++) {
        const x = (gx + 0.1 + hash(gx, gz, k + 1) * 0.8) * C, z = (gz + 0.1 + hash(gx, gz, k + 2) * 0.8) * C;
        const it = this._pick(x, z, k * 13 + 3); if (!it) continue;
        const M = this.models[it.name]; if (M.n >= this.cap) continue;
        const sc = (it.set === 'shrub' ? 0.8 : it.set === 'fern' ? 0.9 : it.set === 'reed' ? 0.9 : 1) + hash(x, z, 9) * 0.5;
        m.compose(p.set(x, it.y - 0.04, z), q.setFromAxisAngle(up, hash(x, z, 5) * 6.283), s.set(sc, sc, sc));
        for (let j = 0; j < M.parts.length; j++) { mm.multiplyMatrices(m, M.parts[j].local); M.meshes[j].setMatrixAt(M.n, mm); }
        M.n++;
      }
    }
    for (const M of Object.values(this.models)) for (const im of M.meshes) { im.count = M.n; im.instanceMatrix.needsUpdate = true; }
  }
}
