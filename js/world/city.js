// Ironhaven: a gridded industrial city built procedurally at real-world scale.
//  - downtown towers (curtain wall / ribbon-window offices, setbacks, lit crowns, antennas) around a civic plaza;
//  - midtown perimeter blocks of brick flats and offices with lit shopfronts and neon signs;
//  - an industrial belt: sawtooth-roof foundries with smoking chimneys, warehouses with loading docks,
//    tank farms, container yards under a gantry crane, tenements; a power station and gas holder outside the grid;
//  - asphalt with lane markings, crosswalks and stop lines, raised sidewalks with kerbs, street lights, traffic signals.
// All buildings share the procedural building material (towns.js) and merge into one mesh per block.
import * as THREE from 'three';
import { mirrorUniforms, MIRROR_PARS, MIRROR_FRAG } from '../core/mirror.js';
import { GB, M } from './towns.js';
import { CITY } from './layout.js';
import { rng } from '../core/geo.js';

const FLOOR = 3.4;
// window grids drawn by the building shader (towns.js): cell width, glass x0, x1, y0, y1 within a FLOOR-high row
const WIN = { [M.FLATS]: [2.8, 0.7, 2.1, 0.9, 2.7], [M.OFFICE]: [1.6, 0.06, 1.54, 0.95, 3.1], [M.CURTAIN]: [1.5, 0.06, 1.5, 0.1, 2.9] };
// faces of an axis-aligned block (bit = street-face mask): start corner, direction, outward normal
const FACES = [1, 2, 4, 8];
const FN = { 1: [0, -1], 2: [0, 1], 4: [-1, 0], 8: [1, 0] };
const faceLen = (f, x0, z0, x1, z1) => (f < 4 ? x1 - x0 : z1 - z0);
function facePt(f, d, x0, z0, x1, z1) {
  return f === 1 ? [x1 - d, z0] : f === 2 ? [x0 + d, z1] : f === 4 ? [x0, z0 + d] : [x1, z1 - d];
}
// a box on a face: along-face range [d0, d1], height [ya, yb], sticking out p metres from the wall
function faceBox(gb, f, x0, z0, x1, z1, d0, d1, ya, yb, p, mat, col) { faceBoxAt(gb, f, x0, z0, x1, z1, d0, d1, ya, yb, 0, p, mat, col); }
function faceBoxAt(gb, f, x0, z0, x1, z1, d0, d1, ya, yb, o0, o1, mat, col) {
  if (f === 1) gb.box(x1 - d1, ya, z0 - o1, x1 - d0, yb, z0 - o0, mat, col, o0 ? '' : 'pz');
  else if (f === 2) gb.box(x0 + d0, ya, z1 + o0, x0 + d1, yb, z1 + o1, mat, col, o0 ? '' : 'nz');
  else if (f === 4) gb.box(x0 - o1, ya, z0 + d0, x0 - o0, yb, z0 + d1, mat, col, o0 ? '' : 'px');
  else gb.box(x1 + o0, ya, z1 - d1, x1 + o1, yb, z1 - d0, mat, col, o0 ? '' : 'nx');
}
const SIGNS = [
  ['IRONHAVEN', '#ff4fa0'], ['FOUNDRY Nº7', '#ffb340'], ['HOTEL VESPER', '#59d8ff'], ['NOODLES', '#ff5a4a'],
  ['GARAGE', '#7dff6a'], ['THE ANVIL', '#ffd24a'], ['CINEMA', '#c77dff'], ['BAR', '#4affd8'],
  ['PAWN', '#ffe14a'], ['RADIO', '#ff6ad5'], ['TRAMWAY', '#6ab4ff'], ['STEAM BATHS', '#ff8a4a'],
];

function signAtlas() {
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 1536; const g = cv.getContext('2d');
  g.clearRect(0, 0, cv.width, cv.height);
  SIGNS.forEach(([txt, col], i) => {
    const x = (i % 2) * 512, y = Math.floor(i / 2) * 256;
    g.save(); g.translate(x + 256, y + 128);
    g.strokeStyle = col; g.lineWidth = 7; g.shadowColor = col; g.shadowBlur = 22;
    g.strokeRect(-240, -100, 480, 200);
    g.font = `bold ${txt.length > 9 ? 62 : 86}px "Arial Black", Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#fff'; g.shadowBlur = 30; g.fillText(txt, 0, 4); g.shadowBlur = 0; g.globalCompositeOperation = 'source-atop'; g.fillStyle = col; g.globalAlpha = 0.55; g.fillText(txt, 0, 4);
    g.restore();
  });
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

function asphaltMat() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 uvr; attribute vec3 aSeg; varying vec2 vR; varying vec3 vSeg;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = uvr; vSeg = aSeg;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vR; varying vec3 vSeg;
float ah(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float an(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(ah(i), ah(i + vec2(1, 0)), f.x), mix(ah(i + vec2(0, 1)), ah(i + vec2(1, 1)), f.x), f.y); }
float band(float d, float w) { float aa = fwidth(d) * 1.2 + 0.01; return 1.0 - smoothstep(w - aa, w + aa, d); }
${MIRROR_PARS}`)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + MIRROR_FRAG)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float x = vR.x, s = vR.y, ax = abs(x), len = vSeg.x, hw = vSeg.y, kind = vSeg.z;
        float g = an(vec2(x, s) * 2.7) * 0.5 + an(vec2(x, s) * 0.17) * 0.5;
        vec3 col = vec3(0.06, 0.062, 0.066) * (0.8 + 0.4 * g);
        col *= 1.0 - 0.18 * smoothstep(0.6, 0.85, an(vec2(x, s) * 0.08 + 9.0)); // patch repairs
        float wear = 0.7 + 0.3 * an(vec2(s * 0.1, x * 2.0));
        if (kind < 0.5) {
          float avenue = step(6.0, hw);
          float yel = avenue > 0.5 ? max(band(abs(ax - 0.17), 0.06), 0.0) : band(ax, 0.07) * step(fract(s / 6.0), 0.5);
          float lane = avenue * band(abs(ax - 3.6), 0.07) * step(fract(s / 9.0), 0.4);
          float edge = band(abs(ax - (hw - 0.35)), 0.08);
          float zebra = (step(0.4, s) * step(s, 3.8) + step(len - 3.8, s) * step(s, len - 0.4)) * step(fract(x / 1.1), 0.55) * step(ax, hw - 0.5);
          float stopL = (step(0.0, x) * step(len - 4.6, s) * step(s, len - 4.1) + step(x, 0.0) * step(4.1, s) * step(s, 4.6)) * step(ax, hw - 0.5);
          col = mix(col, vec3(0.75, 0.55, 0.12) * wear, yel);
          col = mix(col, vec3(0.8) * wear, max(max(lane, edge), max(zebra, stopL)));
        } else col *= 0.92;
        diffuseColor.rgb = col;
      }`);
  };
  Object.assign(m.userData, { mirror: true });
  const obc = m.onBeforeCompile; m.onBeforeCompile = (sh, r) => { Object.assign(sh.uniforms, mirrorUniforms); obc(sh, r); };
  m.customProgramCacheKey = () => 'city-asphalt';
  return m;
}

const SMOKE_VERT = `
attribute vec4 aP; // emitter xyz, phase
uniform float uTime; uniform vec2 uWind; varying float vAge; varying vec2 vUv; varying float vSeed;
void main(){
  float life = 14.0, age = fract(uTime / life + aP.w); vAge = age; vSeed = aP.w;
  vec3 c = aP.xyz + vec3(uWind.x * age * 70.0, age * 34.0 + sqrt(age) * 10.0, uWind.y * age * 70.0);
  c.xz += vec2(sin(aP.w * 40.0 + age * 3.0), cos(aP.w * 31.0 + age * 2.0)) * age * 6.0;
  float size = 3.0 + age * 18.0;
  vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), U = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vUv = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(c + (R * position.x + U * position.y) * size, 1.0);
}`;
const SMOKE_FRAG = `
uniform vec3 uCol; varying float vAge; varying vec2 vUv; varying float vSeed;
float sh(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float sn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(sh(i), sh(i + vec2(1, 0)), f.x), mix(sh(i + vec2(0, 1)), sh(i + vec2(1, 1)), f.x), f.y); }
void main(){
  float r = length(vUv); if (r > 1.0) discard;
  float n = sn(vUv * 2.5 + vSeed * 17.0) * 0.6 + sn(vUv * 5.0 - vSeed * 9.0) * 0.4;
  float a = smoothstep(1.0, 0.2, r + n * 0.35) * smoothstep(0.0, 0.08, vAge) * (1.0 - vAge) * 0.55;
  gl_FragColor = vec4(uCol * (0.75 + 0.35 * n) * mix(0.55, 1.0, vAge), a);
}`;

export class City {
  constructor(ctx, world, towns, preset) {
    this.world = world; this.towns = towns; this.scene = ctx.scene;
    const C = this.C = CITY, B = C.block, N = C.n, mid = N / 2;
    this.y = world.city.y; this.mid = mid;
    this.gx = (k) => C.x - C.half + k * B; this.gz = (k) => C.z - C.half + k * B;
    this.hw = (k) => k === mid ? C.avenue : C.street;
    this.mat = towns.material; this.lit = this.mat.userData.lit;
    this.group = new THREE.Group(); this.group.name = 'ironhaven'; ctx.scene.add(this.group);
    this.shadows = !!preset.shadows; this.low = preset.name === 'low';
    this.smokeSrc = []; this.stacks = []; this.treeSpots = []; this.signs = []; this.sidewalks = []; this.blocks = []; this.parking = [];
    this.R = rng(1880);
    this._roads();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) this._block(i, j);
    this._outskirts();
    this._signMeshes();
    this._smoke();
    this._signals();
    for (const p of this.parking) towns.parking.push(p);
    world.city.blocks = this.blocks; world.city.sidewalks = this.sidewalks;
  }
  _mesh(gb, name) {
    if (!gb.p.length) return null;
    const m = new THREE.Mesh(gb.geometry(), this.mat); m.name = name; m.castShadow = this.shadows; m.receiveShadow = true; this.group.add(m); return m;
  }
  _coll(id, x, z, r, boxes) { if (boxes.length) this.towns.colliders.push({ id, x, z, r, boxes }); }
  // ---------- streets ----------
  _roads() {
    const C = this.C, N = C.n, y = this.y + 0.07, pos = [], uvr = [], seg = [], idx = [];
    const quad = (pts, uv, sg) => { const b = pos.length / 3; for (let k = 0; k < 4; k++) { pos.push(pts[k][0], y, pts[k][1]); uvr.push(uv[k][0], uv[k][1]); seg.push(...sg); } idx.push(b, b + 2, b + 1, b, b + 3, b + 2); };
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const X = this.gx(i), Z = this.gz(j), hx = this.hw(i), hz = this.hw(j);
      // intersection: hx wide in x (the north-south street), hz in z
      quad([[X - hx, Z - hz], [X + hx, Z - hz], [X + hx, Z + hz], [X - hx, Z + hz]], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]);
      if (i < N) { // east-west segment from this node to the east neighbour; travel +x, right = +z
        const a = X + hx, b = this.gx(i + 1) - this.hw(i + 1), L = b - a;
        quad([[a, Z - hz], [b, Z - hz], [b, Z + hz], [a, Z + hz]], [[-hz, 0], [-hz, L], [hz, L], [hz, 0]], [L, hz, 0]);
      }
      if (j < N) { // north-south segment; travel +z, right = -x
        const a = Z + hz, b = this.gz(j + 1) - this.hw(j + 1), L = b - a;
        quad([[X - hx, a], [X + hx, a], [X + hx, b], [X - hx, b]], [[hx, 0], [-hx, 0], [-hx, L], [hx, L]], [L, hx, 0]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, k) => k % 3 === 1 ? 1 : 0), 3));
    g.setAttribute('uvr', new THREE.Float32BufferAttribute(uvr, 2)); g.setAttribute('aSeg', new THREE.Float32BufferAttribute(seg, 3));
    g.setIndex(idx); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, asphaltMat()); m.receiveShadow = true; m.name = 'city-streets'; this.group.add(m); this.streets = m;
  }
  // ---------- one block ----------
  _block(i, j) {
    const C = this.C, R = this.R, y = this.y, gb = new GB(), boxes = [];
    const sx0 = this.gx(i) + this.hw(i), sx1 = this.gx(i + 1) - this.hw(i + 1), sz0 = this.gz(j) + this.hw(j), sz1 = this.gz(j + 1) - this.hw(j + 1);
    const W = C.walk, lx0 = sx0 + W, lx1 = sx1 - W, lz0 = sz0 + W, lz1 = sz1 - W;
    const cx = (sx0 + sx1) / 2, cz = (sz0 + sz1) / 2;
    // raised sidewalk slab with kerb (also a physics box)
    gb.box(sx0, y - 0.6, sz0, sx1, y + 0.17, sz1, M.PAVING, 0xb8b4ac);
    boxes.push([cx, y - 0.215, cz, (sx1 - sx0) / 2, 0.385, (sz1 - sz0) / 2, 0]);
    const g0 = y + 0.17;
    this.sidewalks.push({ i, j, x0: sx0 + W * 0.5, z0: sz0 + W * 0.5, x1: sx1 - W * 0.5, z1: sz1 - W * 0.5, y: g0 });
    const cd = Math.max(Math.abs(i - (C.n - 1) / 2), Math.abs(j - (C.n - 1) / 2)), key = `${i},${j}`;
    const lot = { x0: lx0, z0: lz0, x1: lx1, z1: lz1, y: g0 };
    let type;
    if (key === '2,2') type = 'plaza';
    else if (cd < 1) type = 'tower';
    else if (key === '1,3') type = 'park';
    else if (key === '4,1') type = 'construction';
    else if (cd < 2) type = R() < 0.25 ? 'offices' : 'flats';
    else type = ['foundry', 'warehouse', 'tanks', 'yard', 'tenement', 'foundry', 'warehouse', 'tenement'][Math.floor(R() * 8)];
    if (key === '5,2') type = 'foundry';
    if (key === '0,4') type = 'yard';
    this.blocks.push({ i, j, type, ...lot, cx, cz });
    this[`_${type}`](gb, lot, boxes, R);
    this._streetFurniture(gb, sx0, sz0, sx1, sz1, g0, boxes, R, type, i, j);
    this._mesh(gb, `block-${key}`);
    this._coll(`city-${key}`, cx, cz, 40, boxes);
  }
  // building helper: walls + roof + parapet; uv offset keeps window patterns different per building
  _bld(gb, x0, z0, x1, z1, y0, y1, wall, col, R, { roof = M.ROOF, roofCol = 0x8d8a86, parapet = true, shop = 0, boxes = null, front = 15, base = null } = {}) {
    const cell = WIN[wall], fb = y0 + (base ?? (shop ? 1 : 0));
    if (cell) {
      // windowed walls: one quad per face with the window grid centred on it and rows on the floor lines,
      // so the 3D trim (surrounds, fins, pilasters) below lands exactly on the shader's windows
      for (const f of FACES) {
        const L = faceLen(f, x0, z0, x1, z1), m = (L % cell[0]) / 2;
        gb.uo = [-m, -0.5 - (fb - y0)];
        const [ax, az] = facePt(f, 0, x0, z0, x1, z1), [bx, bz] = facePt(f, L, x0, z0, x1, z1);
        gb.quad([ax, y0 - 0.5, az], [bx, y0 - 0.5, bz], [bx, y1, bz], [ax, y1, az], wall, col);
      }
      gb.uo = [0, 0];
      if (!this.low) this._facade(gb, x0, z0, x1, z1, y0, fb, y1, wall, cell, R, front, shop);
    } else {
      gb.uo = [Math.floor(R() * 8) * 12.8, Math.floor(R() * 8) * 13.6];
      gb.box(x0, y0 - 0.5, z0, x1, y1, z1, wall, col, 'py ny');
      gb.uo = [0, 0];
    }
    gb.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], roof, roofCol);
    if (parapet) { const t = 0.3, h = 0.9, pc = 0x9a958e;
      gb.box(x0, y1, z0, x1, y1 + h, z0 + t, M.CONCRETE, pc); gb.box(x0, y1, z1 - t, x1, y1 + h, z1, M.CONCRETE, pc);
      gb.box(x0, y1, z0 + t, x0 + t, y1 + h, z1 - t, M.CONCRETE, pc); gb.box(x1 - t, y1, z0 + t, x1, y1 + h, z1 - t, M.CONCRETE, pc); }
    if (shop) { // lit shopfront band on the street faces (bitmask: 1 n, 2 s, 4 w, 8 e)
      const o = 0.05, h = 4.2, sc = 0x2a2d33;
      if (shop & 1) gb.quad([x1, y0, z0 - o], [x0, y0, z0 - o], [x0, y0 + h, z0 - o], [x1, y0 + h, z0 - o], M.SHOP, sc);
      if (shop & 2) gb.quad([x0, y0, z1 + o], [x1, y0, z1 + o], [x1, y0 + h, z1 + o], [x0, y0 + h, z1 + o], M.SHOP, sc);
      if (shop & 4) gb.quad([x0 - o, y0, z0], [x0 - o, y0, z1], [x0 - o, y0 + h, z1], [x0 - o, y0 + h, z0], M.SHOP, sc);
      if (shop & 8) gb.quad([x1 + o, y0, z1], [x1 + o, y0, z0], [x1 + o, y0 + h, z0], [x1 + o, y0 + h, z1], M.SHOP, sc);
      // sloped canvas awnings with a valance, one per shopfront bay
      const ac = [0x5a1e1e, 0x1e3a5a, 0x2e4a2a, 0x4a3a1e, 0x2a5a48][Math.floor(R() * 5)];
      for (const f of FACES) if (shop & f) {
        const L = faceLen(f, x0, z0, x1, z1), bays = Math.max(1, Math.round(L / 4));
        for (let k = 0; k < bays; k++) {
          if (R() < 0.3) continue;
          const d0 = k * L / bays + 0.3, d1 = (k + 1) * L / bays - 0.3, out = 1.3, yt = y0 + h + 0.55, yb = y0 + h - 0.15;
          const P = (d, o, yy) => { const [px, pz] = facePt(f, d, x0, z0, x1, z1), [nx, nz] = FN[f]; return [px + nx * o, yy, pz + nz * o]; };
          gb.quad(P(d0, out, yb), P(d1, out, yb), P(d1, 0.02, yt), P(d0, 0.02, yt), M.CLOTH, ac);
          gb.quad(P(d1, 0.02, yt), P(d1, out, yb), P(d0, out, yb), P(d0, 0.02, yt), M.CLOTH, ac);   // underside
          gb.quad(P(d0, out, yb - 0.3), P(d1, out, yb - 0.3), P(d1, out, yb), P(d0, out, yb), M.CLOTH, ac);
          gb.quad(P(d1, out, yb - 0.3), P(d0, out, yb - 0.3), P(d0, out, yb), P(d1, out, yb), M.CLOTH, ac);
        }
      }
    }
    if (boxes) boxes.push([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2, 0]);
    // rooftop clutter
    const w = x1 - x0, d = z1 - z0;
    if (w > 8 && d > 8) {
      for (let k = 0, n = 1 + Math.floor(R() * 3); k < n; k++) { const ax = x0 + 2 + R() * (w - 5), az = z0 + 2 + R() * (d - 5); gb.box(ax, y1, az, ax + 1.6, y1 + 1.1, az + 1.2, M.METAL, 0xa8aaa8); }
      if (R() < 0.18) this._waterTank(gb, x0 + 3 + R() * (w - 6), z0 + 3 + R() * (d - 6), y1);
    }
  }
  // Architectural trim on the street faces: stone window surrounds (jambs, sill, lintel, keystone) on brick flats,
  // vertical fins and floor ledges on offices and curtain walls, corner pilasters, a base plinth and string course,
  // a bracketed cornice, and iron fire escapes on some brick fronts.
  _facade(gb, x0, z0, x1, z1, y0, fb, y1, wall, cell, R, front, shop) {
    const [cw, gx0, gx1, gy0, gy1] = cell, fl = Math.round((y1 - fb) / FLOOR);
    const brick = wall === M.FLATS, stone = brick ? [0xd9cfb8, 0xcfc6b2, 0xe2dccb][Math.floor(R() * 3)] : 0xa9aaa8;
    const cor = brick ? [0x5e584e, 0x3e4a44, 0x6a5a48, 0xd9cfb8][Math.floor(R() * 4)] : 0x8a8c8e;
    for (const f of FACES) {
      const L = faceLen(f, x0, z0, x1, z1), m = (L % cw) / 2, n = Math.round((L - 2 * m) / cw), street = !!(front & f);
      const B = (d0, d1, ya, yb, p, mat, c) => faceBox(gb, f, x0, z0, x1, z1, d0, d1, ya, yb, p, mat, c);
      // corner pilasters cover the half cells at each end
      const pw = Math.max(0.55, m + 0.06);
      B(-0.02, pw, y0 - 0.5, y1 - 0.4, 0.1, M.CONCRETE, stone); B(L - pw, L + 0.02, y0 - 0.5, y1 - 0.4, 0.1, M.CONCRETE, stone);
      // plinth (low on shopfronts) and the cornice on every face
      B(-0.02, L + 0.02, y0 - 0.5, shop ? y0 + 0.5 : fb + 0.7, 0.07, M.CONCRETE, brick ? 0x8f8a80 : 0x9a9a98);
      B(-0.12, L + 0.12, y1 - 0.5, y1 - 0.12, 0.14, M.CONCRETE, stone);
      B(-0.75, L + 0.75, y1 - 0.12, y1 + 0.22, 0.75, M.CONCRETE, cor);
      if (!street) continue;
      // string course above the ground floor
      if (fl > 1) B(-0.1, L + 0.1, fb + FLOOR - 0.12, fb + FLOOR + 0.16, 0.16, M.CONCRETE, stone);
      // cornice brackets
      for (let d = 0.9; d < L - 0.6; d += 1.4) B(d - 0.1, d + 0.1, y1 - 0.62, y1 - 0.12, 0.62, M.CONCRETE, cor);
      const r0 = shop ? 1 : 0;
      if (brick) {
        for (let r = r0; r < fl; r++) for (let k = 0; k < n; k++) {
          const c0 = m + k * cw, ya = fb + r * FLOOR + gy0, yb = fb + r * FLOOR + gy1;
          B(c0 + gx0 - 0.16, c0 + gx1 + 0.16, ya - 0.13, ya, 0.17, M.CONCRETE, stone);               // sill
          B(c0 + gx0 - 0.22, c0 + gx1 + 0.22, yb, yb + 0.26, 0.09, M.CONCRETE, stone);               // lintel
          B(c0 + cw / 2 - 0.13, c0 + cw / 2 + 0.13, yb - 0.04, yb + 0.32, 0.13, M.CONCRETE, stone);  // keystone
          B(c0 + gx0 - 0.1, c0 + gx0, ya, yb, 0.06, M.CONCRETE, stone);                               // jambs
          B(c0 + gx1, c0 + gx1 + 0.1, ya, yb, 0.06, M.CONCRETE, stone);
        }
        // fire escape on some fronts
        if (fl >= 3 && n >= 3 && R() < 0.45) {
          const k = 1 + Math.floor(R() * (n - 2)), c0 = m + k * cw - cw * 0.5, c1 = c0 + cw * 2, D = 1.05, ir = 0x23262a;
          for (let r = 1; r < fl; r++) {
            const yy = fb + r * FLOOR + 0.02;
            B(c0, c1, yy - 0.08, yy, D, M.IRON, ir);                                  // grating
            // railings: thin top and mid rails along the front edge, posts, and balusters as a row of bars
            faceBoxAt(gb, f, x0, z0, x1, z1, c0, c1, yy + 0.95, yy + 1.0, D - 0.05, D, M.IRON, ir);
            faceBoxAt(gb, f, x0, z0, x1, z1, c0, c1, yy + 0.45, yy + 0.48, D - 0.04, D, M.IRON, ir);
            for (let d = c0; d <= c1 + 1e-3; d += 0.32) faceBoxAt(gb, f, x0, z0, x1, z1, d, d + 0.03, yy, yy + 0.95, D - 0.04, D - 0.01, M.IRON, ir);
            for (const d of [c0, c1 - 0.04]) faceBoxAt(gb, f, x0, z0, x1, z1, d, d + 0.04, yy, yy + 0.95, 0, D, M.IRON, ir);
            if (r >= 2) {
            // stair flight down to the landing below: two sloped stringers with treads between them
            const sd0 = c0 + 0.2, sd1 = c1 - 0.25, st = 9, P = (d, o, yv) => { const [px, pz] = facePt(f, d, x0, z0, x1, z1), [nx, nz] = FN[f]; return [px + nx * o, yv, pz + nz * o]; };
            for (const o of [0.2, 0.8]) {
              gb.quad(P(sd0, o, yy - 0.02), P(sd1, o, yy - FLOOR - 0.02), P(sd1, o, yy - FLOOR + 0.16), P(sd0, o, yy + 0.16), M.IRON, ir);
              gb.quad(P(sd1, o, yy - FLOOR - 0.02), P(sd0, o, yy - 0.02), P(sd0, o, yy + 0.16), P(sd1, o, yy - FLOOR + 0.16), M.IRON, ir);
              gb.quad(P(sd0, o, yy + 0.85), P(sd1, o, yy - FLOOR + 0.85), P(sd1, o, yy - FLOOR + 0.89), P(sd0, o, yy + 0.89), M.IRON, ir); // handrail
              gb.quad(P(sd1, o, yy - FLOOR + 0.85), P(sd0, o, yy + 0.85), P(sd0, o, yy + 0.89), P(sd1, o, yy - FLOOR + 0.89), M.IRON, ir);
            }
            for (let q = 1; q < st; q++) {
              const a = sd0 + (sd1 - sd0) * q / st, yS = yy - FLOOR * q / st + 0.1;
              faceBoxAt(gb, f, x0, z0, x1, z1, a - 0.12, a + 0.12, yS - 0.03, yS, 0.2, 0.8, M.IRON, ir);
            }
            }
          }
          // drop ladder below the first landing
          const yl = fb + FLOOR;
          for (const d of [c1 - 0.7, c1 - 0.25]) faceBoxAt(gb, f, x0, z0, x1, z1, d, d + 0.04, yl - 2.6, yl, D - 0.15, D - 0.1, M.IRON, ir);
        }
      } else {
        // offices / curtain walls: vertical fins on the cell lines and a ledge at every floor
        const fin = wall === M.CURTAIN ? [0.07, 0.22, 0x5a6068] : [0.1, 0.16, 0xb8b6b0];
        for (let k = 1; k < n; k++) { const d = m + k * cw; B(d - fin[0], d + fin[0], fb, y1 - 0.5, fin[1], M.CONCRETE, fin[2]); }
        for (let r = Math.max(1, r0); r < fl; r++) { const yy = fb + r * FLOOR; B(-0.05, L + 0.05, yy - 0.1, yy + 0.14, fin[1] * 0.8, M.CONCRETE, fin[2]); }
      }
    }
  }
  _cyl(gb, cx, cz, y0, y1, r, seg, mat, col, cap = true, r1 = r) {
    for (let k = 0; k < seg; k++) {
      const a0 = k / seg * Math.PI * 2, a1 = (k + 1) / seg * Math.PI * 2;
      const p = (a, rr, yy) => [cx + Math.cos(a) * rr, yy, cz + Math.sin(a) * rr];
      const arc = 2 * Math.PI * r / seg;
      gb.quad(p(a1, r, y0), p(a0, r, y0), p(a0, r1, y1), p(a1, r1, y1), mat, col, [[k * arc, 0], [(k + 1) * arc, 0], [(k + 1) * arc, y1 - y0], [k * arc, y1 - y0]]);
      if (cap) gb.tri([cx, y1, cz], p(a1, r1, y1), p(a0, r1, y1), mat, col);
    }
  }
  _waterTank(gb, x, z, y) {
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) gb.box(x + dx * 1.3 - 0.1, y, z + dz * 1.3 - 0.1, x + dx * 1.3 + 0.1, y + 3, z + dz * 1.3 + 0.1, M.IRON, 0x3a3a3a);
    this._cyl(gb, x, z, y + 3, y + 6.5, 2.0, 10, M.PLANK, 0x7a5a3e, false);
    this._cyl(gb, x, z, y + 6.5, y + 7.6, 2.05, 10, M.SLATE, 0x4a4a4a, true, 0.2);
  }
  _chimney(gb, x, z, y, h, r = 2.2, bands = false, boxes = null) {
    if (bands) { const n = 6; for (let k = 0; k < n; k++) { const a = y + h * k / n, b = y + h * (k + 1) / n, ra = r * (1 - 0.25 * k / n), rb = r * (1 - 0.25 * (k + 1) / n); this._cyl(gb, x, z, a, b, ra, 14, M.CONCRETE, k % 2 ? 0xd8d4cc : 0xb03a2e, false, rb); } }
    else this._cyl(gb, x, z, y, y + h, r, 12, M.BRICK, 0xa0503a, false, r * 0.75);
    this._cyl(gb, x, z, y + h - 1.2, y + h, r * (bands ? 0.78 : 0.8), 12, M.IRON, 0x2a2a2a, false, r * (bands ? 0.8 : 0.82));
    if (bands) this.stacks.push({ x, y: y + h, z, i: this.smokeSrc.length });
    this.smokeSrc.push([x, y + h, z]);
    if (boxes) boxes.push([x, y + h / 2, z, r * 0.8, h / 2, r * 0.8, 0]);
  }
  _sawtooth(gb, x0, z0, x1, z1, y, h, boxes) {
    gb.box(x0, y - 0.5, z0, x1, y + h, z1, M.BRICK, 0xb06048, 'py ny');
    const n = Math.max(2, Math.round((x1 - x0) / 8)), w = (x1 - x0) / n, th = 3.4;
    for (let k = 0; k < n; k++) {
      const a = x0 + k * w, b = a + w;
      gb.quad([a, y + h, z1], [b, y + h + th, z1], [b, y + h + th, z0], [a, y + h, z0], M.METAL, 0x6a7078); // sloped roof
      gb.quad([b, y + h, z0], [b, y + h, z1], [b, y + h + th, z1], [b, y + h + th, z0], M.GLASS, 0x8aa0b0); // north light
      gb.tri([a, y + h, z1], [b, y + h, z1], [b, y + h + th, z1], M.BRICK, 0xb06048);
      gb.tri([b, y + h, z0], [a, y + h, z0], [b, y + h + th, z0], M.BRICK, 0xb06048);
    }
    boxes.push([(x0 + x1) / 2, y + h / 2 + 1, (z0 + z1) / 2, (x1 - x0) / 2, h / 2 + 1, (z1 - z0) / 2, 0]);
  }
  // ---------- block types ----------
  _tower(gb, L, boxes, R) {
    const { x0, z0, x1, z1, y } = L, w = x1 - x0, d = z1 - z0;
    const ph = FLOOR * 2 + 1;
    this._bld(gb, x0, z0, x1, z1, y, y + ph, M.OFFICE, 0xc8c4bc, R, { shop: 15, boxes });
    const tw = 20 + R() * 8, td = 20 + R() * 8, tx = (x0 + x1) / 2 + (R() - 0.5) * (w - tw - 4), tz = (z0 + z1) / 2 + (R() - 0.5) * (d - td - 4);
    const H = 55 + R() * 70, glass = R() < 0.55, wall = glass ? M.CURTAIN : M.OFFICE, col = glass ? [0x9fb2c2, 0xb8c4cc, 0x8ea6b8][Math.floor(R() * 3)] : [0xd8d2c6, 0xc2c6ca, 0xb8aa96][Math.floor(R() * 3)];
    let yy = y + ph, ww = tw, dd = td; const tiers = [0.62, 0.86, 1.0];
    for (let k = 0; k < tiers.length; k++) {
      const top = y + ph + H * tiers[k];
      this._bld(gb, tx - ww / 2, tz - dd / 2, tx + ww / 2, tz + dd / 2, yy, top, wall, col, R, { boxes, parapet: k === tiers.length - 1 });
      if (k < tiers.length - 1) { yy = top; ww *= 0.78; dd *= 0.78; }
    }
    // lit crown and mast
    const top = y + ph + H, hw = ww / 2, hd = dd / 2, nc = [0xffb060, 0x60d0ff, 0xff60b0][Math.floor(R() * 3)];
    gb.box(tx - hw - 0.1, top - 0.5, tz - hd - 0.1, tx + hw + 0.1, top - 0.2, tz + hd + 0.1, M.NEON, nc, 'ny');
    gb.box(tx - 0.25, top, tz - 0.25, tx + 0.25, top + 14 + R() * 12, tz + 0.25, M.IRON, 0x404040);
    gb.box(tx - 0.3, top + 12, tz - 0.3, tx + 0.3, top + 12.6, tz + 0.3, M.NEON, 0xff3030);
    if (R() < 0.6) this.signs.push({ x: tx, z: tz + dd / 2 + 0.2, y: top - 8, w: Math.min(ww * 0.8, 14), h: Math.min(ww * 0.8, 14) / 2, yaw: 0, k: R() < 0.5 ? 0 : 2 });
  }
  _plaza(gb, L, boxes, R) {
    const { x0, z0, x1, z1, y } = L, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    // Guild Hall on the north half, square with a monument and fountain to the south
    this._bld(gb, x0 + 4, z0, x1 - 4, z0 + 16, y, y + 16, M.STONE, 0xcfc6b4, R, { boxes, roof: M.SLATE, roofCol: 0x4a5058 });
    for (let k = 0; k < 8; k++) { const px = x0 + 7 + k * (x1 - x0 - 14) / 7; this._cyl(gb, px, z0 + 17.2, y, y + 12, 0.55, 10, M.STONE, 0xe0d8c8, false); }
    gb.box(x0 + 5, y + 12, z0 + 16, x1 - 5, y + 13.4, z0 + 18.4, M.STONE, 0xd8cfbc);
    this._cyl(gb, cx, z0 + 8, y + 16, y + 30, 4, 12, M.STONE, 0xcfc6b4, true, 3.2); // clock tower drum
    this._cyl(gb, cx, cz + 8, y, y + 0.7, 7, 20, M.STONE, 0xbab2a2, true); // fountain basin
    this._cyl(gb, cx, cz + 8, y + 0.7, y + 0.8, 6.4, 20, M.GLASS, 0x2a4050, true);
    gb.box(cx - 0.8, y, cz + 7.2, cx + 0.8, y + 9, cz + 8.8, M.STONE, 0x8a8478); // monument: the first anvil of Ironhaven
    gb.box(cx - 1.6, y + 9, cz + 7, cx + 1.6, y + 10.4, cz + 9, M.IRON, 0x2e2e30);
    boxes.push([cx, y + 0.5, cz + 8, 6.5, 0.5, 6.5, 0], [cx, y + 5, cz + 8, 0.9, 5, 0.9, 0]);
    this.pois = this.pois || []; this.pois.push({ id: 'guildhall', name: 'Guild Hall', x: cx, z: z0 + 18, r: 10, type: 'civic' });
  }
  _park(gb, L, boxes, R) {
    const { x0, z0, x1, z1, y } = L;
    gb.quad([x0, y + 0.02, z1], [x1, y + 0.02, z1], [x1, y + 0.02, z0], [x0, y + 0.02, z0], M.THATCH, 0x4f7a32);
    for (let k = 0; k < 14; k++) { const x = x0 + 3 + R() * (x1 - x0 - 6), z = z0 + 3 + R() * (z1 - z0 - 6);
      gb.box(x - 0.2, y, z - 0.2, x + 0.2, y + 2.6, z + 0.2, M.TIMBER, 0x4a3422); this._cyl(gb, x, z, y + 2.4, y + 6.5 + R() * 2, 2.2 + R(), 8, M.THATCH, [0x3d6a2a, 0x4a7a30, 0x5a8a3a][k % 3], true, 0.6); }
    for (let k = 0; k < 6; k++) { const x = x0 + 5 + k * (x1 - x0 - 10) / 5; gb.box(x - 0.9, y, (z0 + z1) / 2 - 0.25, x + 0.9, y + 0.45, (z0 + z1) / 2 + 0.25, M.PLANK, 0x6a4a30); }
    this._cyl(gb, (x0 + x1) / 2, (z0 + z1) / 2 - 9, y, y + 3.6, 4, 12, M.IRON, 0x2e3a30, false); // bandstand
    this._cyl(gb, (x0 + x1) / 2, (z0 + z1) / 2 - 9, y + 3.6, y + 5.2, 4.6, 12, M.SLATE, 0x3a4a40, true, 0.3);
  }
  _construction(gb, L, boxes, R) {
    const { x0, z0, x1, z1, y } = L, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    // half-built tower frame and a tower crane
    const H = 34;
    for (let f = 0; f <= 9; f++) gb.box(cx - 12, y + f * FLOOR, cz - 10, cx + 12, y + f * FLOOR + 0.3, cz + 10, M.CONCRETE, 0xb8b4ac);
    for (const px of [-12, -4, 4, 12]) for (const pz of [-10, 0, 10]) gb.box(cx + px - 0.3, y, cz + pz - 0.3, cx + px + 0.3, y + H, cz + pz + 0.3, M.CONCRETE, 0xa8a49c);
    boxes.push([cx, y + H / 2, cz, 12, H / 2, 10, 0]);
    const mx = x0 + 5, mz = z1 - 5, mh = 62;
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) gb.box(mx + dx * 1.0 - 0.12, y, mz + dz * 1.0 - 0.12, mx + dx * 1.0 + 0.12, y + mh, mz + dz * 1.0 + 0.12, M.HAZARD, 0xffd030);
    for (let k = 0; k < mh; k += 3) gb.box(mx - 1.1, y + k, mz - 1.1, mx + 1.1, y + k + 0.15, mz + 1.1, M.RUST, 0xd8a820);
    gb.box(mx - 1.2, y + mh, mz - 1.2, mx + 46, y + mh + 1.6, mz + 1.2, M.RUST, 0xd8a820); // jib
    gb.box(mx - 14, y + mh, mz - 1.2, mx - 1.2, y + mh + 1.6, mz + 1.2, M.RUST, 0xd8a820);
    gb.box(mx - 13, y + mh - 3, mz - 1.5, mx - 8, y + mh, mz + 1.5, M.CONCRETE, 0x8a8a8a); // counterweight
    gb.box(mx - 1.5, y + mh - 3.5, mz - 1.5, mx + 1.5, y + mh, mz + 1.5, M.GLASS, 0x8aa0b0); // cab
    gb.box(mx + 30 - 0.05, y + 20, mz - 0.05, mx + 30 + 0.05, y + mh, mz + 0.05, M.IRON, 0x202020); // hook line
    gb.box(mx + 28.5, y + 18, mz - 1.2, mx + 31.5, y + 20, mz + 1.2, M.RUST, 0x6a6a6a);
    boxes.push([mx, y + mh / 2, mz, 1.2, mh / 2, 1.2, 0]);
    gb.box(x0, y, z0, x1, y + 2.2, z0 + 0.15, M.PLANK, 0x6a5a40); // hoarding
  }
  _perimeter(gb, L, boxes, R, kind) {
    const { x0, z0, x1, z1, y } = L, D = 13;
    const row = (a, b, along, fixed0, fixed1, face) => {
      let p = a;
      while (b - p > 6) {
        const w = Math.min(b - p, 10 + R() * 9), fl = kind === 'tenement' ? 3 + Math.floor(R() * 3) : kind === 'offices' ? 4 + Math.floor(R() * 6) : 3 + Math.floor(R() * 5);
        const wall = kind === 'offices' ? (R() < 0.5 ? M.OFFICE : M.CURTAIN) : M.FLATS;
        const col = kind === 'offices' ? 0xc8c4bc : [0xb86a4e, 0xa05a42, 0xc07a5a, 0x8a5240, 0xd0a080, 0x9a7a6a][Math.floor(R() * 6)];
        const shop = kind === 'tenement' ? (R() < 0.3 ? face : 0) : (R() < 0.8 ? face : 0);
        if (along === 'x') this._bld(gb, p, fixed0, p + w, fixed1, y, y + fl * FLOOR + (shop ? 1 : 0), wall, col, R, { shop, boxes, front: face });
        else this._bld(gb, fixed0, p, fixed1, p + w, y, y + fl * FLOOR + (shop ? 1 : 0), wall, col, R, { shop, boxes, front: face });
        if (shop && R() < 0.35) { const k = 3 + Math.floor(R() * 9), mid = p + w / 2;
          if (face === 1) this.signs.push({ x: mid, z: fixed0 - 0.6, y: y + 6.2, w: 4.2, h: 2.1, yaw: Math.PI, k });
          if (face === 2) this.signs.push({ x: mid, z: fixed1 + 0.6, y: y + 6.2, w: 4.2, h: 2.1, yaw: 0, k });
          if (face === 4) this.signs.push({ x: fixed0 - 0.6, z: mid, y: y + 6.2, w: 4.2, h: 2.1, yaw: -Math.PI / 2, k });
          if (face === 8) this.signs.push({ x: fixed1 + 0.6, z: mid, y: y + 6.2, w: 4.2, h: 2.1, yaw: Math.PI / 2, k }); }
        p += w + (R() < 0.2 ? 2.5 : 0);
      }
    };
    row(x0, x1, 'x', z0, z0 + D, 1); row(x0, x1, 'x', z1 - D, z1, 2);
    row(z0 + D + 1, z1 - D - 1, 'z', x0, x0 + D, 4); row(z0 + D + 1, z1 - D - 1, 'z', x1 - D, x1, 8);
  }
  _flats(gb, L, boxes, R) { this._perimeter(gb, L, boxes, R, 'flats'); }
  _offices(gb, L, boxes, R) { this._perimeter(gb, L, boxes, R, 'offices'); }
  _tenement(gb, L, boxes, R) { this._perimeter(gb, L, boxes, R, 'tenement'); }
  _foundry(gb, L, boxes, R) {
    const { x0, z0, x1, z1, y } = L;
    this._sawtooth(gb, x0, z0 + 10, x1, z1, y, 11 + R() * 3, boxes);
    this._bld(gb, x0, z0, x0 + 18, z0 + 9, y, y + 3 * FLOOR, M.FLATS, 0xa86048, R, { boxes, shop: 1 });
    gb.box(x0 + 20, y, z0, x0 + 24, y + 2.4, z0 + 0.3, M.BRICK, 0x9a5a44); gb.box(x0 + 28, y, z0, x1, y + 2.4, z0 + 0.3, M.BRICK, 0x9a5a44); // yard wall, night gate gap
    for (let k = 0; k < 9; k++) gb.box(x0 + 24.1 + k * 0.48, y, z0 + 0.05, x0 + 24.2 + k * 0.48, y + 2.6, z0 + 0.15, M.IRON, 0x2a2a2a);
    boxes.push([x0 + 22, y + 1.2, z0 + 0.15, 2, 1.2, 0.15, 0], [(x0 + 28 + x1) / 2, y + 1.2, z0 + 0.15, (x1 - x0 - 28) / 2, 1.2, 0.15, 0]);
    for (let k = 0, n = 1 + Math.floor(R() * 2); k < n; k++) this._chimney(gb, x1 - 6 - k * 9, z0 + 5, y, 38 + R() * 14, 2.0 + R() * 0.5, false, boxes);
    gb.box(x0 + 22, y, z0 + 3, x0 + 30, y + 3, z0 + 8, M.RUST, 0x5a4a3a); // slag heap / skip
    this.signs.push({ x: x0 + 9, z: z0 - 0.6, y: y + 3 * FLOOR + 1.6, w: 6, h: 3, yaw: Math.PI, k: 1 });
  }
  _warehouse(gb, L, boxes, R) {
    const { x0, z0, x1, z1, y } = L, mx = (x0 + x1) / 2;
    for (const [a, b] of [[x0, mx - 2], [mx + 2, x1]]) {
      const h = 9 + R() * 3, col = [0x6a7a8a, 0x8a7a5a, 0x7a8a7a, 0x9a9a92][Math.floor(R() * 4)];
      gb.box(a, y - 0.5, z0 + 6, b, y + h, z1, M.METAL, col, 'py ny');
      const c = (a + b) / 2; // gable roof
      gb.quad([a, y + h, z1], [c, y + h + 3, z1], [c, y + h + 3, z0 + 6], [a, y + h, z0 + 6], M.METAL, 0x5a6066);
      gb.quad([c, y + h + 3, z1], [b, y + h, z1], [b, y + h, z0 + 6], [c, y + h + 3, z0 + 6], M.METAL, 0x5a6066);
      gb.tri([b, y + h, z1], [a, y + h, z1], [c, y + h + 3, z1], M.METAL, col); gb.tri([a, y + h, z0 + 6], [b, y + h, z0 + 6], [c, y + h + 3, z0 + 6], M.METAL, col);
      for (let k = 0, n = Math.floor((b - a) / 7); k < n; k++) { const dx = a + 2 + k * 7; // loading doors
        gb.quad([dx + 4.2, y, z0 + 5.95], [dx, y, z0 + 5.95], [dx, y + 4.2, z0 + 5.95], [dx + 4.2, y + 4.2, z0 + 5.95], M.METAL, 0x3a3e44);
        gb.quad([dx + 4.4, y + 4.2, z0 + 5.94], [dx - 0.2, y + 4.2, z0 + 5.94], [dx - 0.2, y + 4.6, z0 + 5.94], [dx + 4.4, y + 4.6, z0 + 5.94], M.HAZARD, 0xffffff); }
      gb.box(a, y + 4.8, z0 + 3.5, b, y + 5.1, z0 + 6, M.METAL, 0x50565c); // canopy
      boxes.push([(a + b) / 2, y + h / 2, (z0 + 6 + z1) / 2, (b - a) / 2, h / 2 + 1.5, (z1 - z0 - 6) / 2, 0]);
    }
    this._containers(gb, x0 + 2, z0 + 0.5, 3, R, boxes, 'x');
  }
  _containers(gb, x, z, n, R, boxes, axis) {
    const COL = [0xb83a2a, 0x2a5a9a, 0xd8a020, 0x3a7a4a, 0x8a8a8a, 0xd86a20, 0x5a3a7a];
    for (let k = 0; k < n; k++) {
      const h = 1 + Math.floor(R() * 2.5);
      for (let l = 0; l < h; l++) {
        const yy = this.y + 0.17 + l * 2.6, x0 = axis === 'x' ? x + k * 6.6 : x, z0 = axis === 'x' ? z : z + k * 6.6;
        const x1 = axis === 'x' ? x0 + 6.1 : x0 + 2.44, z1 = axis === 'x' ? z0 + 2.44 : z0 + 6.1;
        gb.box(x0, yy, z0, x1, yy + 2.59, z1, M.METAL, COL[Math.floor(R() * COL.length)]);
      }
      const x0 = axis === 'x' ? x + k * 6.6 : x, z0 = axis === 'x' ? z : z + k * 6.6;
      boxes.push(axis === 'x' ? [x0 + 3.05, this.y + h * 1.3, z0 + 1.22, 3.05, h * 1.3, 1.22, 0] : [x0 + 1.22, this.y + h * 1.3, z0 + 3.05, 1.22, h * 1.3, 3.05, 0]);
    }
  }
  _tanks(gb, L, boxes, R) {
    const { x0, z0, x1, z1, y } = L, pts = [];
    for (let k = 0; k < 4; k++) {
      const r = 6 + R() * 3, x = k % 2 ? x1 - r - 3 : x0 + r + 3, z = k < 2 ? z0 + r + 3 : z1 - r - 3, h = 9 + R() * 7;
      const col = [0xd8d4cc, 0xb8b0a0, 0x9a6a4a, 0xc8c0b0][k];
      this._cyl(gb, x, z, y, y + h, r, 18, M.RUST, col, false);
      this._cyl(gb, x, z, y + h, y + h + r * 0.25, r, 18, M.RUST, col, true, r * 0.15);
      gb.box(x - r - 0.2, y + h - 0.1, z - 0.6, x - r + 0.4, y + h + 0.9, z + 0.6, M.HAZARD, 0xffffff);
      boxes.push([x, y + h / 2, z, r * 0.92, h / 2, r * 0.92, 0]); pts.push([x, z]);
    }
    for (let k = 0; k < 4; k++) { const [a, b] = [pts[k], pts[(k + 1) % 4]]; const yy = y + 3 + k * 0.4;
      if (Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1])) gb.box(Math.min(a[0], b[0]), yy, a[1] - 0.25, Math.max(a[0], b[0]), yy + 0.5, a[1] + 0.25, M.RUST, 0x8a5a3a);
      else gb.box(a[0] - 0.25, yy, Math.min(a[1], b[1]), a[0] + 0.25, yy + 0.5, Math.max(a[1], b[1]), M.RUST, 0x8a5a3a); }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    this._bld(gb, cx - 5, cz - 4, cx + 5, cz + 4, y, y + 4, M.CONCRETE, 0xc8c4b8, R, { boxes });
  }
  _yard(gb, L, boxes, R) {
    const { x0, z0, x1, z1, y } = L;
    gb.quad([x0, y + 0.01, z1], [x1, y + 0.01, z1], [x1, y + 0.01, z0], [x0, y + 0.01, z0], M.ASPHALT, 0x8a8a88);
    for (let r = 0; r < 4; r++) this._containers(gb, x0 + 3, z0 + 4 + r * 9.5, 6, R, boxes, 'x');
    // gantry crane spanning the yard
    const gx = x0 + 20 + R() * 8, H = 22;
    for (const zz of [z0 + 1, z1 - 2]) { gb.box(gx - 0.6, y, zz, gx + 0.6, y + H, zz + 1.2, M.RUST, 0xd84a20); gb.box(gx + 11.4, y, zz, gx + 12.6, y + H, zz + 1.2, M.RUST, 0xd84a20); boxes.push([gx, y + H / 2, zz + 0.6, 0.6, H / 2, 0.6, 0], [gx + 12, y + H / 2, zz + 0.6, 0.6, H / 2, 0.6, 0]); }
    gb.box(gx - 1, y + H, z0, gx + 13, y + H + 2, z1, M.RUST, 0xd84a20);
    gb.box(gx + 4, y + H - 2.5, (z0 + z1) / 2 - 2, gx + 8, y + H, (z0 + z1) / 2 + 2, M.METAL, 0x4a4a4a);
  }
  _streetFurniture(gb, x0, z0, x1, z1, y, boxes, R, type, i, j) {
    // street lights every ~22 m along all four kerbs, arms reaching over the road
    const lamp = (x, z, ax, az) => {
      gb.box(x - 0.09, y, z - 0.09, x + 0.09, y + 7.5, z + 0.09, M.IRON, 0x2c2f33);
      gb.box(Math.min(x, x + ax * 2.2) - 0.06, y + 7.4, Math.min(z, z + az * 2.2) - 0.06, Math.max(x, x + ax * 2.2) + 0.06, y + 7.55, Math.max(z, z + az * 2.2) + 0.06, M.IRON, 0x2c2f33);
      const hx = x + ax * 2.2, hz = z + az * 2.2; gb.box(hx - 0.35, y + 7.2, hz - 0.2, hx + 0.35, y + 7.4, hz + 0.2, M.LAMP, 0xffd9a0);
      boxes.push([x, y + 3.75, z, 0.1, 3.75, 0.1, 0]);
    };
    const k0 = 0.45;
    for (let x = x0 + 8; x < x1 - 6; x += 22) { lamp(x, z0 + k0, 0, -1); lamp(x + 11, z1 - k0, 0, 1); }
    for (let z = z0 + 8; z < z1 - 6; z += 22) { lamp(x0 + k0, z + 11, -1, 0); lamp(x1 - k0, z, 1, 0); }
    // street trees in iron-grated pits between the lamps (not in the industrial belt)
    if (['flats', 'offices', 'tower', 'plaza', 'park'].includes(type)) {
      const tree = (x, z) => { gb.box(x - 0.7, y + 0.005, z - 0.7, x + 0.7, y + 0.03, z + 0.7, M.IRON, 0x2a2622); this.treeSpots.push([x, y + 0.03, z]); };
      const ti = 1.15;
      for (let x = x0 + 19; x < x1 - 9; x += 22) tree(x, z0 + ti);
      for (let x = x0 + 30; x < x1 - 9; x += 22) tree(x, z1 - ti);
      for (let z = z0 + 30; z < z1 - 9; z += 22) tree(x0 + ti, z);
      for (let z = z0 + 19; z < z1 - 9; z += 22) tree(x1 - ti, z);
    }
    // benches, bins, hydrants
    for (let k = 0; k < 4; k++) {
      const side = k, t = 0.25 + R() * 0.5;
      const [x, z, yaw] = side === 0 ? [x0 + (x1 - x0) * t, z0 + 1.3, 0] : side === 1 ? [x0 + (x1 - x0) * t, z1 - 1.3, 0] : side === 2 ? [x0 + 1.3, z0 + (z1 - z0) * t, 1] : [x1 - 1.3, z0 + (z1 - z0) * t, 1];
      if (R() < 0.6) { if (yaw) gb.box(x - 0.25, y, z - 0.9, x + 0.25, y + 0.45, z + 0.9, M.PLANK, 0x5a4030); else gb.box(x - 0.9, y, z - 0.25, x + 0.9, y + 0.45, z + 0.25, M.PLANK, 0x5a4030); }
      else this._cyl(gb, x, z, y, y + 0.8, 0.18, 8, M.IRON, 0xb02a20, true);
    }
    // kerbside parking on the quieter streets
    if (type !== 'plaza') for (const [ax, along, line] of [[z0, 'n', j], [z1, 's', j + 1], [x0, 'w', i], [x1, 'e', i + 1]]) {
      if (line === this.mid || this.R() < 0.45) continue;
      const len = along === 'n' || along === 's' ? x1 - x0 : z1 - z0, k = Math.floor(this.R() * (len - 20)) + 10;
      if (along === 'n') this.parking.push({ x: x0 + k, z: ax - 1.25, yaw: Math.PI / 2, owner: 'ironhaven', model: null });
      if (along === 's') this.parking.push({ x: x0 + k, z: ax + 1.25, yaw: -Math.PI / 2, owner: 'ironhaven', model: null });
      if (along === 'w') this.parking.push({ x: ax - 1.25, z: z0 + k, yaw: Math.PI, owner: 'ironhaven', model: null });
      if (along === 'e') this.parking.push({ x: ax + 1.25, z: z0 + k, yaw: 0, owner: 'ironhaven', model: null });
    }
  }
  // ---------- outside the grid: power station, gas holder, scrapyard ----------
  _outskirts() {
    const C = this.C, R = this.R, w = this.world, y = this.y + 0.05;
    const clear = (x0, z0, x1, z1) => { for (let x = x0; x <= x1; x += 4) for (let z = z0; z <= z1; z += 4) if (w.maskAt(x, z, 0) > 0.05 || w.water(x, z) > w.sample(x, z) - 0.3 || Math.abs(w.sample(x, z) - this.y) > 1.5) return false; return true; };
    const gb = new GB(), boxes = [];
    // power station east of the grid: turbine hall + four banded stacks
    { const x0 = C.x + C.half + 22, cx = x0 + 30, cz = C.z + 40;
      if (clear(x0, cz - 30, x0 + 60, cz + 30)) {
        this._bld(gb, x0, cz - 14, x0 + 60, cz + 14, y, y + 24, M.FLATS, 0x9a5a44, R, { boxes, roof: M.METAL, roofCol: 0x5a6066 });
        for (let k = 0; k < 4; k++) this._chimney(gb, x0 + 9 + k * 14, cz + 22, y, 88, 3.6, true, boxes);
        this.pois = this.pois || []; this.pois.push({ id: 'powerstation', name: 'Ironhaven Power', x: cx, z: cz, r: 30, type: 'landmark' });
        this.signs.push({ x: cx, z: cz - 14.3, y: y + 20, w: 16, h: 8, yaw: Math.PI, k: 0 });
      } }
    // gas holder north-east
    { const x = C.x + C.half + 40, z = C.z - C.half + 30;
      if (clear(x - 24, z - 24, x + 24, z + 24)) {
        this._cyl(gb, x, z, y, y + 30, 21, 28, M.METAL, 0x6a7a6a, true, 21);
        for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; const px = x + Math.cos(a) * 22.5, pz = z + Math.sin(a) * 22.5; gb.box(px - 0.4, y, pz - 0.4, px + 0.4, y + 36, pz + 0.4, M.RUST, 0x4a5a4a); }
        this._cyl(gb, x, z, y + 35.5, y + 36.5, 22.9, 28, M.RUST, 0x4a5a4a, false); boxes.push([x, y + 15, z, 21, 15, 21, 0]);
      } }
    // scrapyard south-west
    { const x0 = C.x - C.half - 70, z0 = C.z + 60;
      if (clear(x0, z0, x0 + 50, z0 + 50)) {
        for (let k = 0; k < 40; k++) { const x = x0 + R() * 50, z = z0 + R() * 50, s = 1 + R() * 2.5; gb.box(x, y, z, x + s * 1.6, y + s * (0.5 + R()), z + s, M.RUST, [0x7a4a3a, 0x5a5a5a, 0x8a6a4a][k % 3]); }
        boxes.push([x0 + 25, y + 1.5, z0 + 25, 25, 1.5, 25, 0]);
        this.pois = this.pois || []; this.pois.push({ id: 'scrapyard', name: 'Rustmarch Scrapyard', x: x0 + 25, z: z0 + 25, r: 25, type: 'landmark' });
      } }
    this._mesh(gb, 'outskirts'); this._coll('city-out', C.x, C.z, C.half + 120, boxes);
  }
  _signMeshes() {
    if (!this.signs.length) return;
    const tex = signAtlas(), pos = [], uv = [], idx = [];
    for (const s of this.signs) {
      const c = Math.cos(s.yaw), sn = Math.sin(s.yaw), hw = s.w / 2, hh = s.h / 2, b = pos.length / 3;
      const u0 = (s.k % 2) * 0.5, v1 = 1 - Math.floor(s.k / 2) / 6, v0 = v1 - 1 / 6;
      for (const [lx, ly, u, v] of [[-hw, -hh, u0, v0], [hw, -hh, u0 + 0.5, v0], [hw, hh, u0 + 0.5, v1], [-hw, hh, u0, v1]]) { pos.push(s.x + c * lx, s.y + ly, s.z - sn * lx); uv.push(u, v); }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, color: new THREE.Color(3.2, 3.2, 3.2), fog: false });
    this.signMesh = new THREE.Mesh(g, m); this.signMesh.renderOrder = 3; this.group.add(this.signMesh);
  }
  _smoke() {
    const per = this.low ? 10 : 22, n = this.smokeSrc.length * per; if (!n) return;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const a = new Float32Array(n * 4); let k = 0;
    for (const [x, y, z] of this.smokeSrc) for (let i = 0; i < per; i++, k++) { a[k * 4] = x; a[k * 4 + 1] = y; a[k * 4 + 2] = z; a[k * 4 + 3] = (i + Math.random() * 0.5) / per; }
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = n;
    this.smokeU = { uTime: { value: 0 }, uWind: { value: new THREE.Vector2(0.35, 0.12) }, uCol: { value: new THREE.Color(0.6, 0.6, 0.62) } };
    const m = new THREE.ShaderMaterial({ vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG, uniforms: this.smokeU, transparent: true, depthWrite: false });
    this.smokePer = per; this.smokeAttr = g.attributes.aP;
    this.smoke = new THREE.Mesh(g, m); this.smoke.frustumCulled = false; this.smoke.renderOrder = 5; this.group.add(this.smoke);
  }
  // signal heads: a mast on the near-right corner of every signalled approach, lamps updated from the traffic phases
  _signals() {
    const C = this.C, N = C.n, gb = new GB(), lampPos = [];
    this.heads = [];
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const deg = (i > 0) + (i < N) + (j > 0) + (j < N); if (deg < 3) continue;
      const X = this.gx(i), Z = this.gz(j);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        // approach travelling (dx,dz) into the node; it must come from an existing segment
        const fi = i - dx, fj = j - dz; if (fi < 0 || fi > N || fj < 0 || fj > N) continue;
        const hwOwn = dx ? this.hw(j) : this.hw(i), hwPerp = dx ? this.hw(i) : this.hw(j);
        const rx = -dz, rz = dx; // right of travel
        const px = X - dx * (hwPerp + 1.6) + rx * (hwOwn + 1.3), pz = Z - dz * (hwPerp + 1.6) + rz * (hwOwn + 1.3), y = this.y + 0.17;
        const reach = hwOwn * 0.6 + 1.3, hx = px - rx * reach, hz = pz - rz * reach;
        gb.box(px - 0.12, y, pz - 0.12, px + 0.12, y + 6.2, pz + 0.12, M.IRON, 0x2a2c30);
        gb.box(Math.min(px, hx) - 0.08, y + 6.0, Math.min(pz, hz) - 0.08, Math.max(px, hx) + 0.08, y + 6.2, Math.max(pz, hz) + 0.08, M.IRON, 0x2a2c30);
        gb.box(hx - 0.25 - Math.abs(dz) * 0.0, y + 4.6, hz - 0.25, hx + 0.25, y + 6.0, hz + 0.25, M.IRON, 0x1c1d20);
        const axis = dx ? 'EW' : 'NS';
        for (let l = 0; l < 3; l++) lampPos.push({ x: hx - dx * 0.27, y: y + 5.65 - l * 0.42, z: hz - dz * 0.27, dx, dz, node: `${i},${j}`, axis, l });
      }
    }
    this._mesh(gb, 'signal-masts');
    const n = lampPos.length;
    const im = new THREE.InstancedMesh(new THREE.CircleGeometry(0.16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), n);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), S = new THREE.Vector3(1, 1, 1), P = new THREE.Vector3();
    lampPos.forEach((L, k) => { e.set(0, Math.atan2(-L.dx, -L.dz), 0); q.setFromEuler(e); m4.compose(P.set(L.x, L.y, L.z), q, S); im.setMatrixAt(k, m4); im.setColorAt(k, new THREE.Color(0.05, 0.05, 0.05)); });
    im.instanceColor.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false;
    this.lamps = lampPos; this.lampMesh = im; this.group.add(im);
  }
  killSmoke(i) { const a = this.smokeAttr; if (!a) return; for (let k = i * this.smokePer; k < (i + 1) * this.smokePer; k++) a.array[k * 4 + 1] = -9999; a.needsUpdate = true; }
  // the power station is down: windows, shop lights and street lamps go dark, signals fall back to flashing amber
  blackout() { this.dark = true; }
  // per frame: signal colours (from the traffic phases), smoke, window lighting
  update(t, { signalState, sky, overcast = 0, camPos } = {}) {
    if (this.smokeU) { this.smokeU.uTime.value = t; if (sky) this.smokeU.uCol.value.copy(sky).multiplyScalar(1.0); }
    this.lit.value = this.dark ? 0 : 0.32 + overcast * 0.55;
    if (!this.lampMesh || !signalState) return;
    if (camPos && Math.hypot(camPos.x - this.C.x, camPos.z - this.C.z) > this.C.half + 450) return;
    const OFF = 0.04, col = new THREE.Color();
    for (let k = 0; k < this.lamps.length; k++) {
      const L = this.lamps[k], s = this.dark ? (Math.floor(t * 1.5) % 2 ? 'A' : 'off') : signalState(L.node, L.axis);
      const on = (L.l === 0 && (s === 'R' || s === 'X')) || (L.l === 1 && s === 'A') || (L.l === 2 && s === 'G');
      if (!on) col.setRGB(OFF, OFF, OFF); else if (L.l === 0) col.setRGB(6, 0.25, 0.15); else if (L.l === 1) col.setRGB(6, 3.2, 0.2); else col.setRGB(0.3, 6, 2.2);
      this.lampMesh.setColorAt(k, col);
    }
    this.lampMesh.instanceColor.needsUpdate = true;
  }
}
