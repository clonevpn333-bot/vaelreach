// Procedural settlements: lots along the roads and around each plaza, hollow enterable houses
// (foundation, walls with door gap, windows, timber framing, gable/flat roofs, chimneys, interiors with lootable chests),
// plaza wells, market stalls, lamp posts. Geometry is merged per town (plus a cheap far LOD); doors and chests are
// separate so they can open. Surface detail (stone courses, plaster, timber grain, roof tiles, thatch, planks, glass)
// is procedural in the shader from a per-vertex material id and metre-scale UVs.
import * as THREE from 'three';
import { W } from './heightmap.js';
import { rng } from '../core/geo.js';
import { KIT, rectsOverlap, rectCorners } from './townkit.js';

export const M = { PLASTER: 0, STONE: 1, TIMBER: 2, TILE: 3, THATCH: 4, PLANK: 5, GLASS: 6, DOOR: 7, IRON: 8, CLOTH: 9, SLATE: 10, ADOBE: 11,
  BRICK: 12, CONCRETE: 13, METAL: 14, OFFICE: 15, ROOF: 16, PAVING: 17, HAZARD: 18, RUST: 19, FLATS: 20, CURTAIN: 21, SHOP: 22, NEON: 23, ASPHALT: 24, LAMP: 25 };

const STYLES = {
  port: { wall: [0xe9e4d8, 0xdfe3e6, 0xd8cfc0], base: M.STONE, baseCol: 0x9a958c, roof: M.SLATE, roofCol: [0x4a5866, 0x5a6470, 0x3f4c58], trim: 0x3a5f7d, pitch: 0.75, floors: [1, 2], timber: false },
  market: { wall: [0xe8dcc2, 0xefe3c8, 0xd9c7a2, 0xe3d3b0], base: M.STONE, baseCol: 0x8f877a, roof: M.TILE, roofCol: [0xa24a2c, 0x8e3f27, 0xb25a34], trim: 0x4a3322, pitch: 0.9, floors: [1, 2, 2, 3], timber: true },
  village: { wall: [0xd9cfb8, 0xcfc4ab], base: M.STONE, baseCol: 0x7f7a70, roof: M.THATCH, roofCol: [0xb59a5e, 0xa88e55, 0xc0a668], trim: 0x3e2c1e, pitch: 1.05, floors: [1, 1, 2], timber: true },
  hamlet: { wall: [0xd6ccb4, 0xcbbf9f], base: M.STONE, baseCol: 0x7a7468, roof: M.THATCH, roofCol: [0xb09358, 0xa58b52], trim: 0x3e2c1e, pitch: 1.05, floors: [1], timber: true },
  frontier: { wall: [0xc9a27a, 0xbf9670, 0xd2ae86], base: M.ADOBE, baseCol: 0xb08860, roof: M.PLANK, roofCol: [0x7a5a3c, 0x6b4e33], trim: 0x5a3f28, pitch: 0, floors: [1, 1, 2], timber: false, flat: true },
  citadel: { wall: [0xa8a49c, 0x9c988f, 0xb2ada4], base: M.STONE, baseCol: 0x8a857c, roof: M.SLATE, roofCol: [0x3c4148, 0x454a52], trim: 0x2e2a26, pitch: 1.1, floors: [2, 2, 3], timber: false, stone: true },
};

// ---------- geometry builder (metre UVs, material id, colour) ----------
export class GB {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.m = []; this.i = []; this.mat = new THREE.Matrix4(); this.nm = new THREE.Matrix3(); this.uo = [0, 0]; }
  setXf(m) { this.mat.copy(m); this.nm.getNormalMatrix(m); return this; }
  quad(a, b, c, d, mat, col, uvs = null) {
    // a-b-c-d counter-clockwise seen from outside; uv: metres along a->b and a->d
    const v = [a, b, c, d].map(x => new THREE.Vector3(...x).applyMatrix4(this.mat));
    const nrm = new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[3], v[0])).normalize();
    const lu = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), lv = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const uv = uvs || [[0, 0], [lu, 0], [lu, lv], [0, lv]];
    const cc = new THREE.Color(col), base = this.p.length / 3;
    for (let k = 0; k < 4; k++) { this.p.push(v[k].x, v[k].y, v[k].z); this.n.push(nrm.x, nrm.y, nrm.z); this.u.push(uv[k][0] + this.uo[0], uv[k][1] + this.uo[1]); this.c.push(cc.r, cc.g, cc.b); this.m.push(mat); }
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  tri(a, b, c, mat, col) {
    const v = [a, b, c].map(x => new THREE.Vector3(...x).applyMatrix4(this.mat));
    const nrm = new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[2], v[0])).normalize();
    const cc = new THREE.Color(col), base = this.p.length / 3;
    const ax = new THREE.Vector3().subVectors(v[1], v[0]).normalize(), ay = new THREE.Vector3().crossVectors(nrm, ax);
    for (let k = 0; k < 3; k++) { const d = new THREE.Vector3().subVectors(v[k], v[0]); this.p.push(v[k].x, v[k].y, v[k].z); this.n.push(nrm.x, nrm.y, nrm.z); this.u.push(d.dot(ax), d.dot(ay)); this.c.push(cc.r, cc.g, cc.b); this.m.push(mat); }
    this.i.push(base, base + 1, base + 2);
  }
  // axis-aligned box in local space: [x0,y0,z0]-[x1,y1,z1]; skip: set of faces to omit ('px','nx','py','ny','pz','nz')
  box(x0, y0, z0, x1, y1, z1, mat, col, skip = '') {
    if (!skip.includes('pz')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], mat, col);
    if (!skip.includes('nz')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], mat, col);
    if (!skip.includes('px')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], mat, col);
    if (!skip.includes('nx')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], mat, col);
    if (!skip.includes('py')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], mat, col);
    if (!skip.includes('ny')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], mat, col);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.m, 1));
    g.setIndex(this.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// ---------- material: MeshStandard + procedural surface patterns ----------
export function buildingMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  mat.defines = { TOON_RIM: '' };
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aMat; varying float vMat; varying vec2 vBuv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMat = aMat; vBuv = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying float vMat; varying vec2 vBuv;
float bh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(bh(i), bh(i + vec2(1, 0)), f.x), mix(bh(i + vec2(0, 1)), bh(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ return bn(p) * 0.5 + bn(p * 2.1) * 0.3 + bn(p * 4.3) * 0.2; }
uniform float uLit;
vec3 bEm = vec3(0.0);
// window grid: cell size c, glass rect g (x0, y0, x1, y1 in cell metres); returns glass mask, sets lit in .y
vec2 winCell(vec2 uv, vec2 c, vec4 g) {
  vec2 q = uv / c, f = fract(q) * c, id = floor(q);
  float aa = 0.02;
  float m = smoothstep(g.x - aa, g.x + aa, f.x) * smoothstep(g.z + aa, g.z - aa, f.x) * smoothstep(g.y - aa, g.y + aa, f.y) * smoothstep(g.w + aa, g.w - aa, f.y);
  float r = bh(id + 17.0);
  return vec2(m, step(0.6, r) * (0.2 + 0.8 * bh(id * 1.7 + 3.0)));
}
// world-space view ray and wall frame, filled in main() before surf() runs
vec3 gRd = vec3(0.0, 0.0, -1.0), gT = vec3(1.0, 0.0, 0.0), gN = vec3(0.0, 0.0, 1.0);
// Interior mapping: every window cell is a room behind the glass (back wall, side walls, floor, ceiling, a piece
// of furniture, blinds). The ray from the camera is traced through the room box, so rooms keep their depth and
// parallax as you walk past. lit 0..1 switches the ceiling light on; returns the colour seen through the glass.
vec3 roomOf(vec2 uv, vec2 c, vec4 g, float lit) {
  vec2 id = floor(uv / c), f = fract(uv / c) * c;
  vec3 d = vec3(dot(gRd, gT), gRd.y, -dot(gRd, gN));
  d.z = max(d.z, 0.04);
  d.x = abs(d.x) < 1e-4 ? 1e-4 : d.x; d.y = abs(d.y) < 1e-4 ? 1e-4 : d.y;
  float r = bh(id + 3.0), r2 = bh(id + 11.0), r3 = bh(id + 23.0), r4 = bh(id + 31.0);
  float D = c.x * (1.1 + 0.9 * r4);
  vec3 p = vec3(f, 0.0);
  vec3 tt = vec3(((d.x > 0.0 ? c.x : 0.0) - p.x) / d.x, ((d.y > 0.0 ? c.y : 0.0) - p.y) / d.y, D / d.z);
  float t = min(min(tt.x, tt.y), tt.z); vec3 h = p + d * t;
  vec3 wall = mix(mix(vec3(0.78, 0.7, 0.58), vec3(0.56, 0.63, 0.66), step(0.45, r)), vec3(0.7, 0.52, 0.46), step(0.85, r)) * (0.75 + 0.25 * r2);
  vec3 col;
  if (t == tt.z) {
    col = wall;
    if (c.x > 3.0) { // shop: shelving with goods on the back wall, a counter in front
      float sh = fract(h.y / 0.55), row = floor(h.y / 0.55), slot = floor(h.x / 0.32);
      float goods = step(0.12, sh) * step(sh, 0.8) * step(0.25, bh(vec2(slot, row) + id));
      vec3 gc = vec3(bh(vec2(slot, row) + 1.0), bh(vec2(slot, row) + 2.0), bh(vec2(slot, row) + 3.0)) * 0.7 + 0.15;
      col = h.y < 2.6 ? mix(vec3(0.24, 0.18, 0.13) * (0.7 + 0.3 * step(0.8, sh)), gc, goods) : wall;
    }
    float fx = h.x / c.x;
    if (h.y < c.y * (0.22 + 0.16 * r3) && abs(fx - 0.25 - r2 * 0.5) < 0.14 + r * 0.14) col = mix(vec3(0.16, 0.12, 0.1), vec3(0.3, 0.32, 0.36), r3);   // sofa / desk / shelf
    else if (abs(h.y - c.y * 0.58) < c.y * 0.12 && abs(fx - 0.6 + r * 0.2) < 0.1) col = mix(vec3(0.5, 0.3, 0.2), vec3(0.2, 0.3, 0.45), r4); // picture
  } else if (t == tt.x) col = wall * 0.78;
  else if (d.y < 0.0 && c.x > 3.0 && h.z > D * 0.25 && h.z < D * 0.4) col = vec3(0.2, 0.14, 0.1);
  else if (d.y < 0.0) col = mix(vec3(0.34, 0.22, 0.14), vec3(0.4, 0.4, 0.42), step(0.6, r2)) * (0.8 + 0.25 * fract(h.z * 1.3 + h.x * 0.2));
  else col = vec3(0.86, 0.85, 0.82);
  // a ceiling lamp in the middle of the room
  vec3 lp = vec3(c.x * 0.5, c.y - 0.25, D * 0.45);
  float fall = 1.0 / (1.0 + dot(h - lp, h - lp) * 0.35);
  vec3 lc = mix(vec3(1.0, 0.72, 0.45), vec3(0.78, 0.86, 1.0), step(0.72, r4));
  vec3 day = col * 0.09 * (1.0 - 0.55 * h.z / D);
  vec3 em = mix(day, col * lc * (0.25 + 1.1 * fall) * (1.0 - 0.3 * h.z / D), lit);
  if (t == tt.y && d.y > 0.0) em += lc * lit * smoothstep(0.5, 0.0, length(h.xz - lp.xz) / c.x) * 1.4; // lamp hot spot
  // blinds pulled part-way down in some windows
  float bl = step(0.55, r3) * (0.15 + 0.6 * r2);
  if (f.y > g.w - (g.w - g.y) * bl) {
    float slat = 0.75 + 0.25 * step(0.5, fract(f.y / 0.09));
    em = mix(vec3(0.82, 0.78, 0.7) * 0.07, vec3(0.95, 0.82, 0.6) * 0.5 * lit, lit) * slat;
  }
  // the window is set back into the wall: the reveal shades the top and sides of the pane
  em *= smoothstep(0.0, 0.3, g.w - f.y) * 0.4 + 0.6;
  return em;
}
vec4 glassOf(vec2 uv, vec2 w, float ao) {
  // dark reflective glass with a lit/unlit room behind it
  float tint = bh(floor(uv / 3.0) + 5.0);
  vec3 g = mix(vec3(0.03, 0.035, 0.04), vec3(0.05, 0.06, 0.07), tint);
  bEm = w.x * w.y * uLit * mix(vec3(1.0, 0.7, 0.4), vec3(0.7, 0.82, 1.0), step(0.7, tint)) * 0.95;
  return vec4(g, 0.06);
}
vec4 roomGlass(vec2 uv, vec2 c, vec4 gr, vec2 w) {
  float lit = clamp(w.y * 1.6, 0.0, 1.0) * clamp(uLit * 1.4, 0.0, 1.0);
  bEm = roomOf(uv, c, gr, lit) * w.x * (0.55 + 0.6 * uLit);
  return vec4(vec3(0.035, 0.04, 0.045), 0.05);
}
// returns albedo multiplier (rgb) and roughness in w; also bump-ish shade
vec4 surf(float id, vec2 uv, inout float ao) {
  float m = floor(id + 0.5);
  if (m >= 12.0) {
    if (m == 12.0 || m == 20.0) { // brick (running bond), optionally with sash windows
      vec2 s = vec2(0.24, 0.075); vec2 q = uv / s; q.x += mod(floor(q.y), 2.0) * 0.5;
      vec2 f = fract(q), c = floor(q); float r = bh(c);
      float edge = min(min(f.x, 1.0 - f.x) * s.x, min(f.y, 1.0 - f.y) * s.y);
      float mortar = smoothstep(0.004, 0.011, edge);
      vec3 b = vec3(0.86 + r * 0.28, 0.82 + r * 0.22, 0.8 + r * 0.2) * mix(vec3(1.45, 1.4, 1.3), vec3(1.0), mortar) * (0.85 + fbm(uv * 1.5) * 0.3);
      b *= 1.0 - smoothstep(0.6, 0.0, fract(uv.y / 3.4)) * 0.0;
      ao *= mix(0.7, 1.0, mortar);
      if (m == 20.0) {
        vec2 w = winCell(uv, vec2(2.8, 3.4), vec4(0.7, 0.9, 2.1, 2.7));
        vec2 fw = fract(uv / vec2(2.8, 3.4)) * vec2(2.8, 3.4);
        float sill = step(0.75, fw.y) * step(fw.y, 0.9) * step(0.55, fw.x) * step(fw.x, 2.25);
        float bar = step(abs(fw.x - 1.4), 0.03) + step(abs(fw.y - 1.85), 0.03);
        if (w.x > 0.5) { vec4 g = roomGlass(uv, vec2(2.8, 3.4), vec4(0.7, 0.9, 2.1, 2.7), w); float bb = clamp(bar, 0.0, 1.0); bEm *= 1.0 - bb; return vec4(mix(g.rgb, vec3(0.85), bb), mix(g.w, 0.6, bb)); }
        float frame = step(0.62, fw.x) * step(fw.x, 2.18) * step(0.82, fw.y) * step(fw.y, 2.78); if (frame > 0.5) return vec4(vec3(0.9, 0.88, 0.82), 0.6);
        b = mix(b, vec3(1.25), sill);
      }
      return vec4(b, 0.9);
    }
    if (m == 13.0 || m == 15.0) { // cast concrete panels, optionally with office ribbon windows
      vec2 p = fract(uv / vec2(3.0, 1.7));
      float joint = smoothstep(0.0, 0.012, p.x) * smoothstep(0.0, 0.02, p.y);
      float stain = fbm(uv * vec2(1.2, 0.25)) * smoothstep(0.0, 0.4, fract(uv.y / 3.4)) * 0.22;
      vec3 c = vec3(0.98 + fbm(uv * 3.0) * 0.12 - stain) * mix(0.7, 1.0, joint);
      if (m == 15.0) {
        vec2 w = winCell(uv, vec2(1.6, 3.4), vec4(0.06, 0.95, 1.54, 3.1));
        if (w.x > 0.5) return roomGlass(uv, vec2(1.6, 3.4), vec4(0.06, 0.95, 1.54, 3.1), w);
      }
      return vec4(c, 0.92);
    }
    if (m == 21.0) { // curtain wall: full-height glass with mullions and spandrels
      vec2 f = fract(uv / vec2(1.5, 3.4)) * vec2(1.5, 3.4);
      float mull = step(f.x, 0.06) + step(f.y, 0.1);
      float span = step(2.9, f.y);
      vec2 w = winCell(uv, vec2(1.5, 3.4), vec4(0.06, 0.1, 1.5, 2.9));
      if (mull + span > 0.5) return vec4(vec3(0.42), 0.35);
      return roomGlass(uv, vec2(1.5, 3.4), vec4(0.06, 0.1, 1.5, 2.9), w);
    }
    if (m == 14.0) { // corrugated sheet metal with rust streaks
      float rib = sin(uv.x / 0.076 * 3.14159);
      ao *= 0.8 + 0.2 * rib;
      float rust = smoothstep(0.55, 0.85, fbm(vec2(uv.x * 2.0, uv.y * 0.35))) * 0.6;
      return vec4(mix(vec3(1.0 + rib * 0.05), vec3(0.62, 0.34, 0.2), rust), 0.5 + rust * 0.4);
    }
    if (m == 16.0) { // tar and gravel roof
      return vec4(vec3(0.42 + bn(uv * 40.0) * 0.12 + fbm(uv * 0.5) * 0.12), 0.95);
    }
    if (m == 17.0) { // paving slabs with kerb line
      vec2 f = fract(uv / 1.2); float j = smoothstep(0.0, 0.025, f.x) * smoothstep(0.0, 0.025, f.y) * smoothstep(1.0, 0.975, f.x) * smoothstep(1.0, 0.975, f.y);
      float r = bh(floor(uv / 1.2));
      ao *= mix(0.72, 1.0, j);
      return vec4(vec3(0.9 + r * 0.14) * (0.9 + fbm(uv * 4.0) * 0.18), 0.88);
    }
    if (m == 18.0) { // hazard stripes
      float st = step(0.5, fract((uv.x + uv.y) / 0.6));
      return vec4(mix(vec3(1.1, 0.78, 0.1), vec3(0.08), st), 0.6);
    }
    if (m == 19.0) { // painted steel with rust
      float rust = smoothstep(0.5, 0.8, fbm(uv * vec2(0.8, 0.3) + 4.0)) * 0.8;
      return vec4(mix(vec3(1.0), vec3(0.55, 0.3, 0.18), rust), 0.55 + rust * 0.35);
    }
    if (m == 22.0) { // shopfront: big lit windows, dark frames
      vec2 f = fract(uv / vec2(4.0, 4.0)) * 4.0;
      float glass = step(0.25, f.x) * step(f.x, 3.75) * step(0.45, f.y) * step(f.y, 3.2);
      float door = step(1.6, f.x) * step(f.x, 2.4) * step(f.y, 2.6);
      float mul = step(abs(fract(uv.x / 2.0) - 0.5), 0.012) * step(0.45, f.y) * step(f.y, 3.2) + step(abs(f.y - 2.55), 0.03) * glass;
      if (mul > 0.5 && door < 0.5) return vec4(vec3(0.12), 0.5);
      if (glass > 0.5) { bEm = roomOf(uv, vec2(4.0, 4.0), vec4(0.25, 0.45, 3.75, 3.2), 0.6 + 0.4 * bh(floor(uv / 4.0))) * (0.3 + 0.35 * uLit); return vec4(vec3(0.03, 0.035, 0.04), 0.04); }
      return vec4(vec3(0.3) * (1.0 - door * 0.5), 0.6);
    }
    if (m == 23.0) { // neon: emissive vertex colour
      bEm = vec3(-5.0); return vec4(vec3(0.6), 0.4);
    }
    if (m == 25.0) { // street lamp glass: glows more when it is dark or overcast
      bEm = vec3(-(0.25 + uLit * 4.5)); return vec4(vec3(0.9), 0.4);
    }
    if (m == 24.0) { // asphalt
      return vec4(vec3(0.22 + bn(uv * 30.0) * 0.08 + fbm(uv * 0.4) * 0.08), 0.9);
    }
  }
  if (m == 1.0) { // stone courses
    vec2 s = vec2(0.62, 0.34); vec2 q = uv / s; q.x += mod(floor(q.y), 2.0) * 0.5;
    vec2 f = fract(q), c = floor(q); float r = bh(c);
    float edge = min(min(f.x, 1.0 - f.x) * s.x, min(f.y, 1.0 - f.y) * s.y);
    float mortar = smoothstep(0.012, 0.03, edge);
    ao *= mix(0.55, 1.0, mortar);
    return vec4(vec3(0.78 + r * 0.32) * mix(vec3(0.62, 0.6, 0.56), vec3(1.0), mortar) * (0.88 + fbm(uv * 6.0) * 0.24), 0.95);
  }
  if (m == 0.0 || m == 11.0) { // plaster / adobe
    float n = fbm(uv * 1.3) * 0.6 + fbm(uv * 9.0) * 0.4;
    float stain = smoothstep(0.55, 0.0, uv.y) * 0.18 * fbm(uv * vec2(3.0, 0.6));
    return vec4(vec3(0.9 + n * 0.16 - stain), 0.92);
  }
  if (m == 2.0 || m == 7.0) { // timber / door
    float g = fbm(vec2(uv.x * 1.2, uv.y * 22.0)) * 0.5 + fbm(vec2(uv.x * 0.3, uv.y * 60.0)) * 0.5;
    float planks = m == 7.0 ? smoothstep(0.0, 0.03, abs(fract(uv.x / 0.18) - 0.5) - 0.44) : 0.0;
    ao *= 1.0 - planks * 0.5;
    return vec4(vec3(0.75 + g * 0.45), 0.8);
  }
  if (m == 3.0 || m == 10.0) { // clay tiles / slate: rows along the slope (uv.y), staggered
    vec2 s = m == 3.0 ? vec2(0.26, 0.2) : vec2(0.34, 0.24); vec2 q = uv / s; q.x += mod(floor(q.y), 2.0) * 0.5;
    vec2 f = fract(q), c = floor(q); float r = bh(c);
    float lip = smoothstep(0.0, 0.25, f.y) * smoothstep(1.0, 0.75, f.y);
    float round_ = m == 3.0 ? 0.75 + 0.25 * sin(f.x * 3.14159) : 1.0;
    ao *= mix(0.55, 1.0, lip) * round_;
    return vec4(vec3(0.8 + r * 0.35) * (0.9 + fbm(uv * 5.0) * 0.2), m == 3.0 ? 0.75 : 0.6);
  }
  if (m == 4.0) { // thatch: straw strands + layered rows
    float strands = fbm(vec2(uv.x * 40.0, uv.y * 3.0));
    float rows = smoothstep(0.0, 0.5, fract(uv.y / 0.45));
    ao *= mix(0.6, 1.0, rows);
    return vec4(vec3(0.7 + strands * 0.55), 1.0);
  }
  if (m == 5.0) { // planks
    float p = fract(uv.x / 0.21); float gap = smoothstep(0.0, 0.04, p) * smoothstep(1.0, 0.96, p);
    float r = bh(vec2(floor(uv.x / 0.21), 3.0));
    ao *= mix(0.45, 1.0, gap);
    return vec4(vec3(0.75 + r * 0.3) * (0.85 + fbm(vec2(uv.x * 3.0, uv.y * 25.0)) * 0.3), 0.85);
  }
  if (m == 6.0) { // glass with mullions
    vec2 f = fract(uv / vec2(0.35, 0.4));
    float frame = step(0.06, f.x) * step(f.x, 0.94) * step(0.06, f.y) * step(f.y, 0.94);
    return vec4(mix(vec3(0.35, 0.28, 0.2), vec3(0.5, 0.62, 0.7), frame), mix(0.7, 0.08, frame));
  }
  if (m == 9.0) { // cloth awning stripes
    return vec4(vec3(mix(0.75, 1.05, step(0.5, fract(uv.x / 0.5)))), 0.95);
  }
  return vec4(vec3(1.0), 0.5); // iron
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  gRd = normalize((vec4(-vViewPosition, 0.0) * viewMatrix).xyz);
  gN = normalize((vec4(vNormal, 0.0) * viewMatrix).xyz);
  gT = normalize(cross(vec3(0.0, 1.0, 0.0), gN + vec3(1e-4, 0.0, 0.0)));
  float bAO = 1.0; vec4 S = surf(vMat, vBuv, bAO);
  diffuseColor.rgb *= S.rgb * bAO;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = S.w;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += bEm.x < 0.0 ? -bEm.x * vColor.rgb : bEm;`);
    sh.uniforms.uLit = mat.userData.lit;
  };
  mat.userData.lit = { value: 0.35 };
  mat.customProgramCacheKey = () => 'bld';
  return mat;
}

// ---------- house generator (local space: front door faces +z, ground floor at y=0) ----------
function house(gb, R, st, w, d, floors, opts = {}) {
  const pick = (a) => a[Math.floor(R() * a.length)];
  const wallC = pick(st.wall), roofC = pick(st.roofCol), trim = st.trim, baseC = st.baseCol;
  const T = 0.22, FH = 2.9, H = floors * FH, hw = w / 2, hd = d / 2;
  const wallMat = st.flat ? M.ADOBE : (st.stone ? M.STONE : M.PLASTER);
  const boxes = []; // collision boxes in local space [cx,cy,cz,hx,hy,hz]
  const addB = (x0, y0, z0, x1, y1, z1) => boxes.push([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2]);
  // foundation plinth (goes below ground to hide slopes)
  gb.box(-hw - 0.15, -1.4, -hd - 0.15, hw + 0.15, 0.35, hd + 0.15, st.base, baseC, 'py');
  gb.quad([-hw - 0.15, 0.35, hd + 0.15], [hw + 0.15, 0.35, hd + 0.15], [hw - T, 0.35, hd - T], [-hw + T, 0.35, hd - T], st.base, baseC);
  gb.quad([hw + 0.15, 0.35, -hd - 0.15], [-hw - 0.15, 0.35, -hd - 0.15], [-hw + T, 0.35, -hd + T], [hw - T, 0.35, -hd + T], st.base, baseC);
  gb.quad([hw + 0.15, 0.35, hd + 0.15], [hw + 0.15, 0.35, -hd - 0.15], [hw - T, 0.35, -hd + T], [hw - T, 0.35, hd - T], st.base, baseC);
  gb.quad([-hw - 0.15, 0.35, -hd - 0.15], [-hw - 0.15, 0.35, hd + 0.15], [-hw + T, 0.35, hd - T], [-hw + T, 0.35, -hd + T], st.base, baseC);
  // interior floor (planks) and ceiling
  gb.quad([-hw + T, 0.36, hd - T], [hw - T, 0.36, hd - T], [hw - T, 0.36, -hd + T], [-hw + T, 0.36, -hd + T], M.PLANK, 0x8a6a4a);
  addB(-hw, -1.0, -hd, hw, 0.36, hd);
  const y0 = 0.35, ceil = y0 + FH - 0.1;
  gb.quad([-hw + T, ceil, -hd + T], [hw - T, ceil, -hd + T], [hw - T, ceil, hd - T], [-hw + T, ceil, hd - T], M.PLANK, 0x6e5238);
  // walls: outer faces + inner faces + door gap on the front (ground floor)
  const dw = 1.2, dh = 2.25, dx = opts.doorX ?? 0;
  const wallLow = st.stone ? M.STONE : (st.timber && floors > 1 ? M.STONE : wallMat), lowC = wallLow === M.STONE ? baseC : wallC;
  for (let f = 0; f < floors; f++) {
    const ya = y0 + f * FH, yb = ya + FH, mat = f === 0 ? wallLow : wallMat, col = f === 0 ? lowC : wallC;
    // back, left, right (outer + inner)
    gb.box(-hw, ya, -hd, hw, yb, -hd + T, mat, col, 'pzpyny'); gb.quad([-hw + T, ya, -hd + T], [hw - T, ya, -hd + T], [hw - T, yb, -hd + T], [-hw + T, yb, -hd + T], M.PLASTER, 0xcfc5b0);
    gb.box(hw - T, ya, -hd, hw, yb, hd, mat, col, 'nxpyny'); gb.quad([hw - T, ya, -hd + T], [hw - T, ya, hd - T], [hw - T, yb, hd - T], [hw - T, yb, -hd + T], M.PLASTER, 0xcfc5b0);
    gb.box(-hw, ya, -hd, -hw + T, yb, hd, mat, col, 'pxpyny'); gb.quad([-hw + T, ya, hd - T], [-hw + T, ya, -hd + T], [-hw + T, yb, -hd + T], [-hw + T, yb, hd - T], M.PLASTER, 0xcfc5b0);
    addB(-hw, ya, -hd, hw, yb, -hd + T); addB(hw - T, ya, -hd, hw, yb, hd); addB(-hw, ya, -hd, -hw + T, yb, hd);
    // front
    if (f === 0) {
      const l = dx - dw / 2, r = dx + dw / 2;
      gb.box(-hw, ya, hd - T, l, yb, hd, mat, col, 'pyny'); gb.box(r, ya, hd - T, hw, yb, hd, mat, col, 'pyny');
      gb.box(l, ya + dh, hd - T, r, yb, hd, mat, col, 'nxpxpy');
      addB(-hw, ya, hd - T, l, yb, hd); addB(r, ya, hd - T, hw, yb, hd); addB(l, ya + dh, hd - T, r, yb, hd);
      // door frame
      gb.box(l - 0.12, ya, hd - 0.02, l, ya + dh + 0.12, hd + 0.06, M.TIMBER, trim); gb.box(r, ya, hd - 0.02, r + 0.12, ya + dh + 0.12, hd + 0.06, M.TIMBER, trim);
      gb.box(l - 0.12, ya + dh, hd - 0.02, r + 0.12, ya + dh + 0.14, hd + 0.06, M.TIMBER, trim);
      // step
      gb.box(l - 0.2, -0.3, hd, r + 0.2, 0.2, hd + 0.55, M.STONE, baseC, 'ny');
    } else {
      gb.box(-hw, ya, hd - T, hw, yb, hd, mat, col, 'pyny');
      addB(-hw, ya, hd - T, hw, yb, hd);
    }
    // windows (painted glass panes with frames + sills) on each facade
    const win = (cx, cz, nx, nz, span) => {
      const n = Math.max(1, Math.floor(span / 2.6));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n - 0.5; const ox = cx + (-nz) * t * span, oz = cz + nx * t * span;
        if (f === 0 && nz > 0.5 && Math.abs(ox - dx) < 1.4) continue;
        const ww = 0.8, wh = 1.1, wy = ya + 1.05;
        const px = ox + nx * 0.012, pz = oz + nz * 0.012, tx = nz, tz = -nx;
        gb.quad([px - tx * ww / 2, wy, pz - tz * ww / 2], [px + tx * ww / 2, wy, pz + tz * ww / 2], [px + tx * ww / 2, wy + wh, pz + tz * ww / 2], [px - tx * ww / 2, wy + wh, pz - tz * ww / 2], M.GLASS, 0xffffff);
        // sill + lintel
        const sx = ox + nx * 0.08, sz = oz + nz * 0.08, e = ww / 2 + 0.12;
        gb.box(Math.min(sx - tx * e, sx + tx * e) - Math.abs(nx) * 0.08, wy - 0.12, Math.min(sz - tz * e, sz + tz * e) - Math.abs(nz) * 0.08,
          Math.max(sx - tx * e, sx + tx * e) + Math.abs(nx) * 0.08, wy, Math.max(sz - tz * e, sz + tz * e) + Math.abs(nz) * 0.08, M.TIMBER, trim);
        gb.box(Math.min(sx - tx * e, sx + tx * e) - Math.abs(nx) * 0.05, wy + wh, Math.min(sz - tz * e, sz + tz * e) - Math.abs(nz) * 0.05,
          Math.max(sx - tx * e, sx + tx * e) + Math.abs(nx) * 0.05, wy + wh + 0.12, Math.max(sz - tz * e, sz + tz * e) + Math.abs(nz) * 0.05, M.TIMBER, trim);
      }
    };
    win(0, hd, 0, 1, w - 1.2); win(0, -hd, 0, -1, w - 1.2); win(hw, 0, 1, 0, d - 1.2); win(-hw, 0, -1, 0, d - 1.2);
    // timber framing on plaster upper floors
    if (st.timber && mat === M.PLASTER) {
      const beams = (z, sgn) => {
        const zz = z + sgn * 0.03;
        gb.box(-hw, ya, Math.min(zz, zz + sgn * 0.06), hw, ya + 0.18, Math.max(zz, zz + sgn * 0.06), M.TIMBER, trim);
        gb.box(-hw, yb - 0.18, Math.min(zz, zz + sgn * 0.06), hw, yb, Math.max(zz, zz + sgn * 0.06), M.TIMBER, trim);
        for (const x of [-hw, -hw / 3, hw / 3, hw - 0.18]) gb.box(x, ya, Math.min(zz, zz + sgn * 0.06), x + 0.18, yb, Math.max(zz, zz + sgn * 0.06), M.TIMBER, trim);
      };
      beams(hd, 1); beams(-hd, -1);
    }
  }
  // corner quoins / posts
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) gb.box(sx * hw - (sx > 0 ? 0.28 : -0.0) - (sx < 0 ? 0.06 : 0), 0.35, sz * hd - (sz > 0 ? 0.28 : 0) - (sz < 0 ? 0.06 : 0), sx * hw + (sx > 0 ? 0.06 : 0.28), y0 + H, sz * hd + (sz > 0 ? 0.06 : 0.28), st.timber ? M.TIMBER : M.STONE, st.timber ? trim : baseC, 'ny');
  const top = y0 + H;
  // roof
  if (st.flat) {
    gb.box(-hw - 0.1, top, -hd - 0.1, hw + 0.1, top + 0.25, hd + 0.1, M.PLANK, roofC);
    gb.box(-hw - 0.1, top + 0.25, -hd - 0.1, hw + 0.1, top + 0.7, -hd + 0.15, M.ADOBE, wallC); gb.box(-hw - 0.1, top + 0.25, hd - 0.15, hw + 0.1, top + 0.7, hd + 0.1, M.ADOBE, wallC);
    gb.box(-hw - 0.1, top + 0.25, -hd, -hw + 0.15, top + 0.7, hd, M.ADOBE, wallC); gb.box(hw - 0.15, top + 0.25, -hd, hw + 0.1, top + 0.7, hd, M.ADOBE, wallC);
    // porch with posts
    const pd = 1.8;
    gb.box(-hw, top - 0.35, hd, hw, top - 0.2, hd + pd, M.PLANK, roofC);
    for (const x of [-hw + 0.1, hw - 0.3]) gb.box(x, 0, hd + pd - 0.3, x + 0.2, top - 0.35, hd + pd - 0.1, M.TIMBER, trim);
    gb.box(-hw, 0.05, hd + 0.2, hw, 0.3, hd + pd, M.PLANK, 0x8a6a4a);
  } else {
    const o = 0.45, rh = hd * st.pitch + 0.3, th = st.roof === M.THATCH ? 0.35 : 0.12;
    const L = [-hw - o, top - 0.2, hd + o], Rr = [hw + o, top - 0.2, hd + o], LB = [-hw - o, top - 0.2, -hd - o], RB = [hw + o, top - 0.2, -hd - o];
    const RL = [-hw - o, top + rh, 0], RR = [hw + o, top + rh, 0];
    const slope = Math.hypot(hd + o, rh + 0.2);
    // front and back slopes (uv: x along ridge, y up the slope)
    gb.quad(L, Rr, RR, RL, st.roof, roofC, [[0, 0], [w + 2 * o, 0], [w + 2 * o, slope], [0, slope]]);
    gb.quad(RB, LB, RL, RR, st.roof, roofC, [[0, 0], [w + 2 * o, 0], [w + 2 * o, slope], [0, slope]]);
    // underside and fascia
    gb.quad(RL, RR, [Rr[0], Rr[1] - th, Rr[2]], [L[0], L[1] - th, L[2]], M.PLANK, 0x5e4630);
    gb.quad(RR, RL, [LB[0], LB[1] - th, LB[2]], [RB[0], RB[1] - th, RB[2]], M.PLANK, 0x5e4630);
    gb.quad([L[0], L[1] - th, L[2]], [Rr[0], Rr[1] - th, Rr[2]], Rr, L, M.TIMBER, trim);
    gb.quad([RB[0], RB[1] - th, RB[2]], [LB[0], LB[1] - th, LB[2]], LB, RB, M.TIMBER, trim);
    // gables
    for (const sx of [-1, 1]) {
      const x = sx * hw;
      const a = [x, top, sx > 0 ? hd : -hd], b = [x, top, sx > 0 ? -hd : hd], c = [x, top + rh - 0.15, 0];
      gb.tri(a, b, c, st.timber ? M.PLASTER : wallMat, wallC);
      gb.tri([x - sx * T, top, sx > 0 ? -hd : hd], [x - sx * T, top, sx > 0 ? hd : -hd], [x - sx * T, top + rh - 0.15, 0], M.PLASTER, 0xcfc5b0);
      if (st.timber) { gb.box(x - 0.03 * (sx < 0), top, -0.09, x + 0.03 * (sx > 0) + 0.001, top + rh - 0.15, 0.09, M.TIMBER, trim); }
      // gable edges
      for (const [p0, p1] of [[L, RL], [Rr, RR]]) { /* verge boards drawn by slopes' thickness */ }
    }
    // ridge cap
    gb.box(-hw - o, top + rh - 0.02, -0.12, hw + o, top + rh + 0.12, 0.12, st.roof === M.THATCH ? M.THATCH : st.roof, st.roof === M.THATCH ? 0x8e7848 : roofC);
    // chimney
    if (opts.chimney) { const cx = hw * 0.55; gb.box(cx - 0.35, top - 0.5, -hd * 0.3 - 0.35, cx + 0.35, top + rh + 1.0, -hd * 0.3 + 0.35, M.STONE, baseC); gb.box(cx - 0.42, top + rh + 0.95, -hd * 0.3 - 0.42, cx + 0.42, top + rh + 1.15, -hd * 0.3 + 0.42, M.STONE, baseC); }
  }
  // interior props
  const prop = (x0, y0_, z0, x1, y1, z1, m, c) => gb.box(x0, y0_ + 0.36, z0, x1, y1 + 0.36, z1, m, c);
  const tx = -hw + T + 0.6 + R() * Math.max(0.1, w - 3.2), tz = -hd + T + 1.2 + R() * Math.max(0.1, d - 3.4);
  prop(tx - 0.6, 0.72, tz - 0.4, tx + 0.6, 0.8, tz + 0.4, M.PLANK, 0x8a6440);
  for (const [lx, lz] of [[-0.5, -0.32], [0.5, -0.32], [-0.5, 0.32], [0.5, 0.32]]) prop(tx + lx - 0.04, 0, tz + lz - 0.04, tx + lx + 0.04, 0.72, tz + lz + 0.04, M.TIMBER, 0x5a4028);
  prop(tx - 0.2, 0, tz + 0.55, tx + 0.2, 0.45, tz + 0.9, M.PLANK, 0x7a5638);
  // bed
  prop(hw - T - 1.0, 0, -hd + T + 0.05, hw - T - 0.05, 0.45, -hd + T + 2.0, M.TIMBER, 0x6a4a30);
  prop(hw - T - 0.95, 0.45, -hd + T + 0.1, hw - T - 0.1, 0.6, -hd + T + 1.95, M.CLOTH, 0xb8b0a0);
  // barrels / crates
  prop(-hw + T + 0.1, 0, -hd + T + 0.1, -hw + T + 0.7, 0.8, -hd + T + 0.7, M.PLANK, 0x7a5a38);
  prop(-hw + T + 0.15, 0, -hd + T + 0.8, -hw + T + 0.75, 0.55, -hd + T + 1.4, M.PLANK, 0x8a6a48);
  // hearth
  if (opts.chimney) { prop(hw * 0.55 - 0.6, 0, -hd + T, hw * 0.55 + 0.6, 1.1, -hd + T + 0.5, M.STONE, 0x6c665d); }
  // chest position (separate object) against the left wall
  const chest = { x: -hw + T + 0.45, y: 0.36, z: hd * 0.15, rot: Math.PI / 2 };
  const door = { x: dx - dw / 2, y: y0, z: hd - T / 2, w: dw, h: dh };
  return { boxes, chest, door, height: top + (st.flat ? 0.7 : hd * st.pitch + 0.3) };
}

function well(gb, R) {
  const C = 0x8c867c;
  for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2, b = (k + 1) / 8 * Math.PI * 2, r0 = 0.95, r1 = 1.25;
    const p = (r, a_, y) => [Math.cos(a_) * r, y, Math.sin(a_) * r];
    gb.quad(p(r1, b, 0), p(r1, a, 0), p(r1, a, 0.85), p(r1, b, 0.85), M.STONE, C);
    gb.quad(p(r0, a, 0), p(r0, b, 0), p(r0, b, 0.85), p(r0, a, 0.85), M.STONE, C);
    gb.quad(p(r1, b, 0.85), p(r1, a, 0.85), p(r0, a, 0.85), p(r0, b, 0.85), M.STONE, C); }
  gb.quad([-0.95, 0.3, 0.95], [0.95, 0.3, 0.95], [0.95, 0.3, -0.95], [-0.95, 0.3, -0.95], M.GLASS, 0x335566);
  for (const s of [-1, 1]) gb.box(s * 1.05 - 0.08, 0.8, -0.08, s * 1.05 + 0.08, 2.4, 0.08, M.TIMBER, 0x4a3322);
  gb.box(-1.4, 2.35, -0.9, 1.4, 2.45, 0.0, M.TILE, 0x8e3f27); gb.box(-1.4, 2.35, 0.0, 1.4, 2.45, 0.9, M.TILE, 0x8e3f27);
  return [[0, 0.5, 0, 1.25, 0.5, 1.25]];
}
function stall(gb, R) {
  const C = [0xb8443a, 0x3a6ab8, 0xd0a030, 0x3a9a5a][Math.floor(R() * 4)];
  for (const x of [-1.3, 1.2]) for (const z of [-0.8, 0.7]) gb.box(x, 0, z, x + 0.1, 2.3, z + 0.1, M.TIMBER, 0x5a4028);
  gb.box(-1.3, 0.8, -0.8, 1.3, 0.9, 0.8, M.PLANK, 0x8a6a48);
  gb.quad([-1.5, 2.1, 1.2], [1.5, 2.1, 1.2], [1.5, 2.5, -0.9], [-1.5, 2.5, -0.9], M.CLOTH, C);
  gb.box(-1.1, 0.9, -0.6, -0.3, 1.15, 0.2, M.PLANK, 0x9a7a40); gb.box(0.1, 0.9, -0.5, 0.9, 1.1, 0.3, M.CLOTH, 0xc89050);
  return [[0, 0.45, 0, 1.3, 0.45, 0.8]];
}
function lamp(gb) {
  gb.box(-0.07, 0, -0.07, 0.07, 3.2, 0.07, M.IRON, 0x2a2a2c);
  gb.box(-0.07, 3.1, -0.07, 0.6, 3.18, 0.07, M.IRON, 0x2a2a2c);
  gb.box(0.4, 2.7, -0.13, 0.66, 3.05, 0.13, M.GLASS, 0xfff0c0);
  return [[0, 1.6, 0, 0.1, 1.6, 0.1]];
}

// ---------- settlement layout ----------
export class Towns {
  constructor(ctx, world, preset, kit = null, propKit = null) {
    this.world = world; this.ctx = ctx; this.kit = kit; this.propKit = propKit;
    this.material = buildingMaterial();
    this.group = new THREE.Group(); ctx.scene.add(this.group);
    this.houses = []; this.props = []; this.chests = []; this.doors = []; this.lamps = [];
    this.colliders = []; // {x,z,r, boxes:[world-space [cx,cy,cz,hx,hy,hz,yaw]]}
    this.parking = []; this.pois = [];
    for (const t of world.towns) if (!t.city) this._town(t);
    if (kit && propKit) { this._wayside(); this._caches(); }
    this._streetParking();
    this._doorsAndChests();
    if (kit) kit.build(ctx.scene, { near: preset.name === 'Chromebook' ? 90 : 160, shadows: preset.shadows });
    if (propKit) propKit.build(ctx.scene, { shadows: preset.shadows });
    this.active = new Map();
  }
  _town(t) {
    const w = this.world, R = rng(Math.floor(t.x * 13 + t.z * 7) >>> 0), st = STYLES[t.kind] || STYLES.village;
    const lots = []; const occ = [];
    const free = (x, z, r) => {
      for (const o of occ) if (Math.hypot(o[0] - x, o[1] - z) < o[2] + r) return false;
      if (w.water(x, z) > w.sample(x, z) - 0.5) return false;
      if (w.maskAt(x, z, 0) > 0.3) return false; // on the road itself
      // flat enough?
      const ys = [w.sample(x - r * 0.7, z - r * 0.7), w.sample(x + r * 0.7, z - r * 0.7), w.sample(x - r * 0.7, z + r * 0.7), w.sample(x + r * 0.7, z + r * 0.7)];
      return Math.max(...ys) - Math.min(...ys) < 1.6;
    };
    const plaza = t.kind === 'hamlet' ? 8 : Math.min(24, 10 + t.r * 0.07);
    // plaza furniture (the plaza itself is reserved after these are placed)
    const placeProp = (fn, x, z, yaw, r) => { if (!free(x, z, r)) return; occ.push([x, z, r]); this.props.push({ fn, x, z, yaw, y: w.sample(x, z), town: t.id }); };
    const kitTown = t.kit && this.kit;
    if (!kitTown) placeProp(well, t.x, t.z, 0, 1.6);
    if (t.kind !== 'hamlet' && !kitTown) for (let k = 0; k < (t.kind === 'market' ? 8 : 4); k++) { const a = R() * Math.PI * 2, rr = plaza * (0.45 + R() * 0.35); placeProp(stall, t.x + Math.cos(a) * rr, t.z + Math.sin(a) * rr, -a + Math.PI / 2, 1.8); }
    occ.push([t.x, t.z, plaza]);
    if (t.kit && this.kit) this._kitLots(t, R, plaza, lots, occ);
    // candidate frontages: along roads that touch this town, then rings around the plaza
    const cands = [];
    for (const rd of w.roads) {
      if (rd.from !== t.id && rd.to !== t.id) continue;
      for (let i = 1; i < rd.pts.length - 1; i += 2) {
        const p = rd.pts[i], dc = Math.hypot(p[0] - t.x, p[1] - t.z);
        if (dc > t.r * 1.05 || dc < plaza * 0.8) continue;
        const q = rd.pts[i + 1], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
        for (const s of [-1, 1]) cands.push({ x: p[0], z: p[1], nx: -dz / l * s, nz: dx / l * s, off: rd.halfW + 1.5 });
      }
    }
    for (let ring = 0; ring < 9; ring++) {
      const rr = plaza + 8 + ring * 12.5, n = Math.floor(2 * Math.PI * rr / 9.5);
      if (rr > t.r) break;
      for (let k = 0; k < n; k++) { const a = (k + R() * 0.3) / n * Math.PI * 2; cands.push({ x: t.x + Math.cos(a) * rr, z: t.z + Math.sin(a) * rr, nx: -Math.cos(a), nz: -Math.sin(a), off: 0 }); }
    }
    // shuffle a bit but keep road frontage first
    // compact settlements: fill from the plaza outwards (with a little jitter so the edge is ragged)
    for (const c of cands) { const cx = c.off ? c.x - c.nx * (c.off + 3) : c.x, cz = c.off ? c.z - c.nz * (c.off + 3) : c.z; c.k = Math.hypot(cx - t.x, cz - t.z) * (0.85 + R() * 0.3) - (c.off ? 6 : 0); }
    cands.sort((a, b) => a.k - b.k);
    for (const c of (t.kit && this.kit ? [] : cands)) {
      if (lots.length >= t.houses) break;
      const wd = 6 + R() * 3.5, dp = 5.4 + R() * 2.6, r = Math.max(wd, dp) / 2 + 0.9;
      const x = c.x + c.nx * (c.off + dp / 2 + 0.5) * (c.off ? -1 : 0) - (c.off ? 0 : 0) + (c.off ? 0 : 0), z0 = 0;
      // house centre: behind the frontage, facing it (front = towards road / plaza)
      const cx = c.off ? c.x - c.nx * (c.off + dp / 2) : c.x, cz = c.off ? c.z - c.nz * (c.off + dp / 2) : c.z;
      if (Math.hypot(cx - t.x, cz - t.z) > t.r * 1.15) continue;
      if (!free(cx, cz, r)) continue;
      occ.push([cx, cz, r]);
      const yaw = Math.atan2(c.nx, c.nz);
      lots.push({ x: cx, z: cz, w: wd, d: dp, yaw, floors: st.floors[Math.floor(R() * st.floors.length)] });
    }
    // lamps along the plaza edge
    if (t.kind !== 'hamlet' && !kitTown) for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + 0.3; placeProp(lamp, t.x + Math.cos(a) * plaza * 0.95, t.z + Math.sin(a) * plaza * 0.95, -a, 0.4); }
    // build geometry
    const gb = new GB(), far = new GB(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const coll = [];
    if (kitTown && this.propKit) this._kitPlaza(t, plaza, R, coll);
    for (const L of lots) {
      if (L.model) { this._kitHouse(t, L, R, coll); continue; }
      const y = Math.min(w.sample(L.x - 1, L.z - 1), w.sample(L.x + 1, L.z + 1), w.sample(L.x, L.z)) + 0.05;
      q.setFromAxisAngle(up, L.yaw); m4.compose(new THREE.Vector3(L.x, y, L.z), q, new THREE.Vector3(1, 1, 1));
      gb.setXf(m4);
      const h = house(gb, R, st, L.w, L.d, L.floors, { chimney: R() < 0.6 && !st.flat, doorX: (R() - 0.5) * Math.max(0, L.w - 3.2) });
      // cheap far LOD: walls box + roof prism
      far.setXf(m4);
      const top = 0.35 + L.floors * 2.9; const wc = STYLES[t.kind]?.wall?.[0] ?? 0xdddddd;
      far.box(-L.w / 2, -1, -L.d / 2, L.w / 2, top, L.d / 2, st.flat ? M.ADOBE : M.PLASTER, wc, 'ny');
      if (!st.flat) { const rh = L.d / 2 * st.pitch + 0.3, o = 0.45; far.quad([-L.w / 2 - o, top - 0.2, L.d / 2 + o], [L.w / 2 + o, top - 0.2, L.d / 2 + o], [L.w / 2 + o, top + rh, 0], [-L.w / 2 - o, top + rh, 0], st.roof, st.roofCol[0]); far.quad([L.w / 2 + o, top - 0.2, -L.d / 2 - o], [-L.w / 2 - o, top - 0.2, -L.d / 2 - o], [-L.w / 2 - o, top + rh, 0], [L.w / 2 + o, top + rh, 0], st.roof, st.roofCol[0]); for (const sx of [-1, 1]) far.tri([sx * L.w / 2, top, sx * L.d / 2], [sx * L.w / 2, top, -sx * L.d / 2], [sx * L.w / 2, top + rh - 0.15, 0], M.PLASTER, wc); }
      const toW = (p) => new THREE.Vector3(...p).applyMatrix4(m4);
      for (const b of h.boxes) { const c = toW([b[0], b[1], b[2]]); coll.push([c.x, c.y, c.z, b[3], b[4], b[5], L.yaw]); }
      const cw = toW([h.chest.x, h.chest.y, h.chest.z]);
      this.chests.push({ x: cw.x, y: cw.y, z: cw.z, yaw: L.yaw + h.chest.rot, town: t.id, open: false, loot: 5 + Math.floor(R() * 40) });
      const dwp = toW([h.door.x, h.door.y, h.door.z]);
      this.doors.push({ x: dwp.x, y: dwp.y, z: dwp.z, yaw: L.yaw, w: h.door.w, h: h.door.h, open: 0, target: 0, town: t.id });
      this.houses.push({ x: L.x, y, z: L.z, w: L.w, d: L.d, yaw: L.yaw, town: t.id, door: this.doors.length - 1, chest: this.chests.length - 1 });
    }
    for (const p of this.props.filter(p => p.town === t.id)) {
      q.setFromAxisAngle(up, p.yaw); m4.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(1, 1, 1));
      gb.setXf(m4); const bx = p.fn(gb, R);
      if (p.fn === lamp) this.lamps.push(new THREE.Vector3(0.53, 2.85, 0).applyMatrix4(m4));
      for (const b of bx) { const c = new THREE.Vector3(b[0], b[1], b[2]).applyMatrix4(m4); coll.push([c.x, c.y, c.z, b[3], b[4], b[5], p.yaw]); }
    }
    if (!gb.p.length) return;
    const ty = t.y ?? w.sample(t.x, t.z);
    const ng = gb.geometry(); ng.translate(-t.x, -ty, -t.z); ng.computeBoundingSphere();
    const near = new THREE.Mesh(ng, this.material); near.castShadow = true; near.receiveShadow = true;
    const farM = new THREE.Mesh(far.p.length ? far.geometry().translate(-t.x, -ty, -t.z) : new THREE.BufferGeometry(), this.material); farM.receiveShadow = true;
    const lod = new THREE.LOD(); lod.addLevel(near, 0); lod.addLevel(farM, t.r + 380); lod.position.set(t.x, ty, t.z);
    lod.autoUpdate = true;
    this.group.add(lod);
    this.colliders.push({ id: t.id, x: t.x, z: t.z, r: t.r * 1.3 + 20, boxes: coll });
    t.lots = lots;
  }
  // Intentional street layout: a continuous building line around the plaza and along both sides of every road
  // leaving it, fronts facing the street, real footprints, 0.8–2.4 m gaps (alleys), fixed setback from the kerb.
  _kitLots(t, R, plaza, lots, occ) {
    const w = this.world, rects = [];
    const pick = (dist) => {
      const k = R();
      if (dist < plaza + 30) return k < 0.5 ? 'townhouse' : 'cottage';
      return k < 0.38 ? 'townhouse' : k < 0.75 ? 'cottage' : 'milekhin';
    };
    const roadsHere = w.roads.filter(rd => rd.from === t.id || rd.to === t.id);
    const onRoad = (x, z) => w.maskAt(x, z, 0) > 0.2;
    const tryPlace = (model, x, z, yaw) => {
      const K = KIT[model], r = { x, z, yaw, hw: K.w / 2, hd: K.d / 2 };
      if (Math.hypot(x - t.x, z - t.z) > t.r * 1.02) return false;
      for (const o of rects) if (rectsOverlap(r, o, 0.4)) return false;
      const cs = rectCorners(r, 0.3); const ys = [];
      for (const [cx, cz] of cs) { if (onRoad(cx, cz) || w.water(cx, cz) > w.sample(cx, cz) - 0.6) return false; ys.push(w.sample(cx, cz)); }
      if (Math.max(...ys) - Math.min(...ys) > 1.8) return false;
      for (const o of occ.slice(0, 1 + this.props.filter(p => p.town === t.id).length)) if (Math.hypot(o[0] - x, o[1] - z) < o[2] + Math.min(r.hw, r.hd)) return false;
      rects.push(r);
      lots.push({ x, z, w: K.w, d: K.d, yaw, model, y: Math.min(...ys) });
      return true;
    };
    // 1) plaza ring, the tavern first (landmark facing the square)
    const exits = [];
    for (const rd of roadsHere) {
      const pts = rd.from === t.id ? rd.pts : [...rd.pts].reverse();
      const q = pts.find(p => Math.hypot(p[0] - t.x, p[1] - t.z) > plaza + 6); if (q) exits.push({ a: Math.atan2(q[1] - t.z, q[0] - t.x), hw: rd.halfW });
    }
    const angGap = (a) => exits.some(e => { const d = Math.abs(Math.atan2(Math.sin(a - e.a), Math.cos(a - e.a))); return d < (e.hw + 2.5) / (plaza + 6); });
    let a = (exits[0]?.a ?? 0) + 0.4, placedTavern = false, guard = 0;
    while (a < (exits[0]?.a ?? 0) + 0.4 + Math.PI * 2 - 0.05 && guard++ < 200) {
      const model = !placedTavern ? 'tavern' : (R() < 0.55 ? 'townhouse' : 'cottage'), K = KIT[model];
      const rr = plaza + 1.6 + K.d / 2, span = (K.w + 0.8 + R() * 1.6) / rr, mid = a + span / 2;
      if (angGap(a) || angGap(mid) || angGap(a + span)) { a += 0.05; continue; }
      const x = t.x + Math.cos(mid) * rr, z = t.z + Math.sin(mid) * rr;
      if (tryPlace(model, x, z, Math.atan2(-Math.cos(mid), -Math.sin(mid)))) { if (model === 'tavern') placedTavern = true; a += span; } else a += 0.06;
    }
    // 2) street frontage on both sides of every road leaving the square
    for (const rd of roadsHere) {
      const pts = rd.from === t.id ? rd.pts : [...rd.pts].reverse();
      const seg = []; let acc = 0;
      for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push({ i, s0: acc, l }); acc += l; }
      const at = (s) => { const g = seg.find(g => s <= g.s0 + g.l) || seg[seg.length - 1]; const f = Math.min(1, (s - g.s0) / g.l), A = pts[g.i - 1], B = pts[g.i];
        return { x: A[0] + (B[0] - A[0]) * f, z: A[1] + (B[1] - A[1]) * f, tx: (B[0] - A[0]) / g.l, tz: (B[1] - A[1]) / g.l }; };
      for (const side of [-1, 1]) {
        let s = 0; while (s < acc && Math.hypot(at(s).x - t.x, at(s).z - t.z) < plaza + 8) s += 1;
        let misses = 0;
        while (s < acc && misses < 14 && lots.length < t.houses) {
          const c = at(s); if (Math.hypot(c.x - t.x, c.z - t.z) > t.r) break;
          const model = pick(Math.hypot(c.x - t.x, c.z - t.z)), K = KIT[model];
          const m = at(s + K.w / 2), nx = -m.tz * side, nz = m.tx * side, off = rd.halfW + 1.4 + K.d / 2;
          const x = m.x + nx * off, z = m.z + nz * off, yaw = Math.atan2(-nx, -nz);
          if (tryPlace(model, x, z, yaw)) { s += K.w + 0.8 + R() * 1.6; misses = 0; } else { s += 2; misses++; }
        }
      }
    }
    for (const r of rects) occ.push([r.x, r.z, Math.min(r.hw, r.hd)]);
  }
  _kitHouse(t, L, R, coll) {
    const K = KIT[L.model], y = L.y - 0.04, c = Math.cos(L.yaw), s = Math.sin(L.yaw);
    this.kit.add(L.model, L.x, y, L.z, L.yaw, 0.94 + R() * 0.1);
    coll.push([L.x, y + K.h * 0.35, L.z, K.w / 2 - 0.25, K.h * 0.35, K.d / 2 - 0.25, L.yaw]);
    if (this.propKit) this._dress(L, K, R, coll);
    // loot: a strongbox in the back yard (interiors come later)
    const bx = L.x - s * (K.d / 2 + 0.9), bz = L.z - c * (K.d / 2 + 0.9);
    this.chests.push({ x: bx, y: this.world.sample(bx, bz), z: bz, yaw: L.yaw + Math.PI, town: t.id, open: false, loot: 8 + Math.floor(R() * 40) });
    this.houses.push({ x: L.x, y, z: L.z, w: K.w, d: K.d, yaw: L.yaw, town: t.id, door: -1, chest: this.chests.length - 1, model: L.model });
  }
  // market square: well in the middle, stalls in a ring facing it (gaps where streets enter), lamp posts, benches
  _kitPlaza(t, plaza, R, coll) {
    const w = this.world, PK = this.propKit;
    const put = (name, x, z, yaw, box) => { const y = w.sample(x, z); PK.add(name, x, y, z, yaw, 0.95 + R() * 0.1); if (box) coll.push([x, y + box[1], z, box[0], box[1], box[2], yaw]); };
    put('props/well_wood', t.x, t.z, R() * 6, [1.0, 1.2, 1.0]);
    for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + 0.6, r = 4.2; put('props/painted_wooden_bench', t.x + Math.cos(a) * r, t.z + Math.sin(a) * r, Math.atan2(-Math.cos(a), -Math.sin(a)) + Math.PI, [0.58, 0.45, 0.25]); }
    const exits = this.world.roads.filter(rd => rd.from === t.id || rd.to === t.id).map(rd => { const pts = rd.from === t.id ? rd.pts : [...rd.pts].reverse(); const q = pts.find(p => Math.hypot(p[0] - t.x, p[1] - t.z) > plaza * 0.6) || pts[1]; return Math.atan2(q[1] - t.z, q[0] - t.x); });
    const blocked = (a, half) => exits.some(e => Math.abs(Math.atan2(Math.sin(a - e), Math.cos(a - e))) < half);
    const stalls = ['props/stall_food', 'props/stall_1', 'props/stall_3', 'props/stall_4'];
    const rr = plaza * 0.62, n = Math.floor(2 * Math.PI * rr / 5.2);
    for (let k = 0; k < n; k++) {
      const a = k / n * Math.PI * 2 + 0.15; if (blocked(a, 5.2 / rr)) continue;
      if (R() < 0.12) continue;
      put(stalls[(R() * stalls.length) | 0], t.x + Math.cos(a) * rr, t.z + Math.sin(a) * rr, Math.atan2(-Math.cos(a), -Math.sin(a)), [1.4, 1.2, 0.8]);
      if (R() < 0.5) { const b = a + 2.2 / rr; put(R() < 0.5 ? 'props/wooden_crate_02' : 'props/wooden_barrels_01_a', t.x + Math.cos(b) * (rr + 1.4), t.z + Math.sin(b) * (rr + 1.4), R() * 6); }
    }
    const nl = 8; for (let k = 0; k < nl; k++) { const a = k / nl * Math.PI * 2 + 0.39; if (blocked(a, 4.5 / plaza)) continue; put('props/lamp_post', t.x + Math.cos(a) * (plaza - 0.5), t.z + Math.sin(a) * (plaza - 0.5), Math.atan2(-Math.cos(a), -Math.sin(a)), [0.15, 1.6, 0.15]); }
  }
  // street dressing against the facade, either side of the door: small clusters, never blocking the entrance
  _dress(L, K, R, coll) {
    const w = this.world, PK = this.propKit, c = Math.cos(L.yaw), s = Math.sin(L.yaw);
    const put = (name, lx, lz, yaw = 0, ly = 0, box = null) => {
      const x = L.x + c * lx + s * lz, z = L.z - s * lx + c * lz, y = w.sample(x, z) + ly;
      PK.add(name, x, y, z, L.yaw + yaw, 0.95 + R() * 0.1);
      if (box) coll.push([x, y + box[1], z, box[0], box[1], box[2], L.yaw + yaw]);
    };
    const fz = K.d / 2 + 0.45;
    const clusters = [
      (sx) => { put('props/wooden_barrels_01_a', sx, fz, R() * 6, 0, [0.37, 0.46, 0.37]); put('props/wooden_barrels_01_b', sx + Math.sign(sx) * 0.8, fz + 0.1, R() * 6, 0, [0.37, 0.46, 0.37]); if (R() < 0.6) put('props/wooden_bucket_01', sx - Math.sign(sx) * 0.7, fz + 0.3, R() * 6); },
      (sx) => { put('props/wooden_crate_02', sx, fz + 0.1, Math.PI / 2, 0, [0.58, 0.23, 0.27]); put('props/wooden_crate_01', sx, fz + 0.1, Math.PI / 2 + (R() - 0.5) * 0.3, 0.46); if (R() < 0.5) put('props/wooden_lantern_01', sx + 0.25, fz + 0.1, R() * 6, 0.81); },
      (sx) => { put('props/painted_wooden_bench', sx, fz + 0.05, 0, 0, [0.58, 0.45, 0.25]); },
      (sx) => { put('props/planter_box_01', sx, fz - 0.1, 0); },
      (sx) => { put('props/wine_barrel_01', sx, fz, R() * 6, 0, [0.37, 0.44, 0.37]); put('props/wicker_basket_01', sx - Math.sign(sx) * 0.6, fz + 0.2, R() * 6); },
    ];
    for (const side of [-1, 1]) { if (R() < 0.35) continue; const sx = side * (K.w / 2 - 0.9 - R() * 0.6); clusters[(R() * clusters.length) | 0](sx); }
    if (L.model === 'tavern') for (const sx of [-3.2, 3.2]) put('props/wooden_picnic_table', sx, K.d / 2 + 2.6, Math.PI / 2, 0, [1.5, 0.38, 1.1]);
  }
  // ---------- density: named wayside points of interest between towns (farms, camps, mills, toll posts)
  _poiFits(rects, model, x, z, yaw) {
    const w = this.world, K = KIT[model], r = { x, z, yaw, hw: K.w / 2, hd: K.d / 2 };
    for (const o of rects) if (rectsOverlap(r, o, 1.2)) return null;
    const ys = [];
    for (const [cx, cz] of rectCorners(r, 0.2)) { if (w.maskAt(cx, cz, 0) > 0.08 || w.water(cx, cz) > w.sample(cx, cz) - 0.8) return null; ys.push(w.sample(cx, cz)); }
    if (Math.max(...ys) - Math.min(...ys) > 2.2) return null;
    r.y = Math.min(...ys) - 0.15; return r;
  }
  _wayside() {
    const w = this.world, R = rng(90211), PK = this.propKit;
    const NAMES = {
      farm: ['Barley Croft', 'Oxbow Farm', 'Thistledown', 'Greenacre', 'Hayward Farm', 'Crookfield', 'Applegarth', 'Low Meadow', 'Ewe Hollow', 'Brackenridge', 'Sorrel Farm', 'Wheatstone'],
      mill: ['Windy Rise', 'Sailmill Hill', 'Grinder\'s Knoll', 'Old Mill', 'Flourcrest', 'Turning Hill'],
      camp: ['Drover\'s Camp', 'Tinker\'s Stop', 'Wayfarer\'s Rest', 'Smuggler\'s Bend', 'Peddler\'s Post', 'Ashen Camp', 'Lantern Stop', 'Crossroads Market'],
      post: ['Old Tollgate', 'Warden\'s Gate', 'Corvane\'s Toll', 'Bridgeward', 'Ironbar Post'],
    };
    const used = { farm: 0, mill: 0, camp: 0, post: 0 };
    const name = (t) => { const L = NAMES[t]; return L[used[t]++ % L.length]; };
    const put = (coll, nm, x, z, yaw, box, ly = 0) => { const y = w.sample(x, z) + ly; PK.add('props/' + nm, x, y, z, yaw, 0.95 + R() * 0.1); if (box) coll.push([x, y + box[1], z, box[0], box[1], box[2], yaw]); };
    const chest = (x, z, yaw, loot) => this.chests.push({ x, y: w.sample(x, z), z, yaw, town: 'poi', open: false, loot });
    const cluster = (coll, x, z, yaw) => {
      const k = R(), c = Math.cos(yaw), s = Math.sin(yaw), at = (lx, lz) => [x + c * lx + s * lz, z - s * lx + c * lz];
      if (k < 0.3) { put(coll, 'wooden_barrels_01_a', ...at(0, 0), R() * 6, [0.37, 0.46, 0.37]); put(coll, 'wooden_barrels_01_b', ...at(0.8, 0.1), R() * 6, [0.37, 0.46, 0.37]); put(coll, 'wooden_bucket_01', ...at(-0.7, 0.3), R() * 6); }
      else if (k < 0.6) { put(coll, 'wooden_crate_02', ...at(0, 0), yaw + Math.PI / 2, [0.58, 0.23, 0.27]); put(coll, 'wooden_crate_01', ...at(0, 0), yaw + Math.PI / 2 + (R() - 0.5) * 0.3, null, 0.46); put(coll, 'wooden_crate_01', ...at(1.1, 0.2), R() * 6, [0.3, 0.23, 0.3]); }
      else if (k < 0.8) { put(coll, 'wine_barrel_01', ...at(0, 0), R() * 6, [0.37, 0.44, 0.37]); put(coll, 'wicker_basket_01', ...at(0.7, 0.3), R() * 6); put(coll, 'wooden_lantern_01', ...at(-0.6, 0.2), R() * 6); }
      else { put(coll, 'stone_fire_pit', ...at(0, 0), R() * 6, [0.6, 0.2, 0.6]); for (let q = 0; q < 2; q++) { const a = q * Math.PI + 0.4; put(coll, 'painted_wooden_bench', ...at(Math.cos(a) * 2.2, Math.sin(a) * 2.2), yaw - a + Math.PI / 2, [0.58, 0.45, 0.25]); } }
    };
    const farFromTowns = (x, z, pad) => w.towns.every(t => Math.hypot(x - t.x, z - t.z) > t.r + pad);
    const farFromPois = (x, z, d) => this.pois.every(p => Math.hypot(x - p.x, z - p.z) > d);
    for (const rd of w.roads) {
      let acc = 0, next = 80 + R() * 120;
      for (let i = 1; i < rd.pts.length; i++) {
        const a = rd.pts[i - 1], b = rd.pts[i]; acc += Math.hypot(b[0] - a[0], b[1] - a[1]); if (acc < next) continue;
        acc = 0; next = 150 + R() * 170;
        const dx = b[0] - a[0], dz = b[1] - a[1], dl = Math.hypot(dx, dz) || 1, nx = -dz / dl, nz = dx / dl;
        if (!farFromTowns(b[0], b[1], 70) || !farFromPois(b[0], b[1], 170)) continue;
        const bi = w.biomeAt(b[0], b[1]);
        const k = R(), type = k < 0.42 ? 'farm' : k < 0.62 ? 'camp' : k < 0.8 ? 'mill' : 'post';
        for (let attempt = 0; attempt < 4; attempt++) {
          const side = (attempt % 2 ? -1 : 1) * (R() < 0.5 ? -1 : 1), off = rd.halfW + 9 + attempt * 4 + R() * 6;
          const cx = b[0] + nx * side * off, cz = b[1] + nz * side * off;
          const face = Math.atan2(-nx * side, -nz * side); // front (+z) faces the road
          if (this._placePoi(type, cx, cz, face, R, put, chest, cluster, name, bi)) break;
        }
      }
    }
  }
  _placePoi(type, cx, cz, face, R, put, chest, cluster, name, bi) {
    const w = this.world, rects = [], coll = [];
    const c = Math.cos(face), s = Math.sin(face), at = (lx, lz) => [cx + c * lx + s * lz, cz - s * lx + c * lz];
    const house = (model, lx, lz, dyaw = 0) => { const [x, z] = at(lx, lz); const r = this._poiFits(rects, model, x, z, face + dyaw); if (!r) return null; r.model = model; rects.push(r); return r; };
    let main = null; const plan = [];
    if (type === 'farm') {
      main = house(R() < 0.55 ? 'milekhin' : 'cottage', 0, 0); if (!main) return false; plan.push(['h', main]);
      const barn = house('cottage', R() < 0.5 ? 13 : -13, -4, R() < 0.5 ? Math.PI / 2 : -Math.PI / 2); if (barn) plan.push(['h', barn]);
      if (R() < 0.6) { const m = house('windmill', R() < 0.5 ? 6 : -6, -20, R() * 0.6); if (m) plan.push(['h', m]); }
    } else if (type === 'mill') {
      main = house('windmill', 0, 0); if (!main) return false; plan.push(['h', main]);
      const h = house('cottage', 13, 3, -0.3); if (h) plan.push(['h', h]);
    } else if (type === 'post') {
      main = house('gatehouse', 0, 0); if (!main) return false; plan.push(['h', main]);
    } else { // camp: two or three stalls around a fire
      const [x, z] = at(0, 0); if (w.water(x, z) > w.sample(x, z) - 0.5 || w.maskAt(x, z, 0) > 0.08) return false;
      const ys = [[-6, -6], [6, -6], [-6, 6], [6, 6]].map(([lx, lz]) => w.sample(...at(lx, lz))); if (Math.max(...ys) - Math.min(...ys) > 1.6) return false;
      main = { x, z, yaw: face, hw: 7, hd: 7 };
    }
    const id = 'poi' + this.pois.length, nm = name(type);
    for (const [, r] of plan) {
      const model = r.model;
      const K = KIT[model]; this.kit.add(model, r.x, r.y, r.z, r.yaw, 0.92 + R() * 0.12);
      coll.push([r.x, r.y + K.h * 0.35, r.z, K.w / 2 - 0.3, K.h * 0.35, K.d / 2 - 0.3, r.yaw]);
      if (model !== 'windmill' && model !== 'gatehouse') this._dress({ x: r.x, z: r.z, yaw: r.yaw, model }, K, R, coll);
      const bx = r.x - Math.sin(r.yaw) * (K.d / 2 + 1.0), bz = r.z - Math.cos(r.yaw) * (K.d / 2 + 1.0);
      if (R() < 0.7) chest(bx, bz, r.yaw + Math.PI, 15 + Math.floor(R() * 60));
      this.houses.push({ x: r.x, y: r.y, z: r.z, w: K.w, d: K.d, yaw: r.yaw, town: id, door: -1, chest: -1, model });
    }
    if (type === 'camp') {
      const stalls = ['stall_food', 'stall_1', 'stall_3', 'stall_4'];
      put(coll, 'stone_fire_pit', cx, cz, R() * 6, [0.6, 0.2, 0.6]);
      const ns = 2 + (R() < 0.5 ? 1 : 0);
      for (let q = 0; q < ns; q++) { const a = face + Math.PI + (q - (ns - 1) / 2) * 1.1; const [x, z] = [cx + Math.sin(a) * 5.5, cz + Math.cos(a) * 5.5]; put(coll, stalls[(R() * 4) | 0], x, z, a + Math.PI, [1.4, 1.2, 0.8]); }
      for (let q = 0; q < 2; q++) { const a = face + (q ? 0.9 : -0.9); put(coll, 'painted_wooden_bench', cx + Math.sin(a) * 2.4, cz + Math.cos(a) * 2.4, a + Math.PI / 2, [0.58, 0.45, 0.25]); }
      put(coll, 'lamp_post', ...at(4.5, 5.5), face, [0.15, 1.6, 0.15]);
      chest(...at(-3.5, -5.5), face, 20 + Math.floor(R() * 50));
    }
    // yard clutter and a vehicle by the road
    for (let q = 0; q < 2 + Math.floor(R() * 3); q++) { const a = R() * 6.28, d = Math.max(main.hw, main.hd) + 3 + R() * 4; cluster(coll, main.x + Math.sin(a) * d, main.z + Math.cos(a) * d, R() * 6); }
    if (R() < 0.75) { const [x, z] = at(R() < 0.5 ? -8 : 8, Math.max(main.hd, 4) + 3.5); if (w.maskAt(x, z, 0) < 0.2 && w.water(x, z) < w.sample(x, z) - 0.5) this.parking.push({ x, z, yaw: face + Math.PI / 2 + (R() - 0.5) * 0.4, owner: id, model: null }); }
    const rad = Math.max(30, ...plan.map(([, r]) => Math.hypot(r.x - cx, r.z - cz) + Math.max(r.hw, r.hd) + 6));
    this.pois.push({ id, name: nm, type, x: cx, z: cz, r: rad });
    this.colliders.push({ id, x: cx, z: cz, r: rad + 10, boxes: coll });
    return true;
  }
  // loot caches in the wilds: a chest with crates, in groves and clearings
  _caches() {
    const w = this.world, R = rng(5511), PK = this.propKit, half = W.size / 2;
    let n = 0;
    for (let tries = 0; tries < 3000 && n < 70; tries++) {
      const x = (R() * 2 - 1) * half * 0.92, z = (R() * 2 - 1) * half * 0.92, y = w.sample(x, z);
      if (y < 4 || w.water(x, z) > y - 0.6 || w.maskAt(x, z, 0) > 0.05) continue;
      if (w.towns.some(t => Math.hypot(x - t.x, z - t.z) < t.r + 50) || this.pois.some(p => Math.hypot(x - p.x, z - p.z) < p.r + 40)) continue;
      const n0 = [w.sample(x + 2, z), w.sample(x - 2, z), w.sample(x, z + 2), w.sample(x, z - 2)]; if (Math.max(...n0) - Math.min(...n0) > 1.2) continue;
      const yaw = R() * 6.28, coll = [];
      this.chests.push({ x, y, z, yaw, town: 'cache', open: false, loot: 30 + Math.floor(R() * 90) });
      const c = Math.cos(yaw), s = Math.sin(yaw);
      PK.add('props/wooden_crate_02', x + c * 1.3, w.sample(x + c * 1.3, z - s * 1.3), z - s * 1.3, yaw, 1); coll.push([x + c * 1.3, y + 0.23, z - s * 1.3, 0.58, 0.23, 0.27, yaw]);
      if (R() < 0.6) PK.add('props/wooden_lantern_01', x - c * 0.9, y, z + s * 0.9, R() * 6, 1);
      if (R() < 0.5) PK.add('props/wooden_barrels_01_a', x - s * 1.4, w.sample(x - s * 1.4, z - c * 1.4), z - c * 1.4, R() * 6, 1);
      this.colliders.push({ id: 'cache' + n, x, z, r: 12, boxes: coll });
      this.pois.push({ id: 'cache' + n, name: '', type: 'cache', x, z, r: 6 }); n++;
    }
  }
  // kerbside parking along every road through a town, parallel to the street
  _streetParking() {
    const w = this.world, R = rng(777);
    for (const t of w.towns) {
      if (t.city) continue;
      const plaza = t.kind === 'hamlet' ? 8 : Math.min(24, 10 + t.r * 0.07);
      for (const rd of w.roads.filter(r => r.from === t.id || r.to === t.id)) {
        let acc = 0, next = 14 + R() * 20;
        for (let i = 1; i < rd.pts.length; i++) {
          const a = rd.pts[i - 1], b = rd.pts[i], d = Math.hypot(b[0] - t.x, b[1] - t.z);
          if (d > t.r * 0.95) continue;
          acc += Math.hypot(b[0] - a[0], b[1] - a[1]); if (acc < next || d < plaza + 6) continue;
          acc = 0; next = 16 + R() * 26;
          if (R() < 0.35) continue;
          const dx = b[0] - a[0], dz = b[1] - a[1], dl = Math.hypot(dx, dz) || 1, side = R() < 0.5 ? -1 : 1;
          const off = Math.max(1.4, rd.halfW - 1.2), x = b[0] - dz / dl * off * side, z = b[1] + dx / dl * off * side;
          if (w.water(x, z) > w.sample(x, z) - 0.4) continue;
          if (this.houses.some(h => Math.hypot(h.x - x, h.z - z) < Math.max(h.w, h.d) * 0.55 + 1.2)) continue;
          this.parking.push({ x, z, yaw: Math.atan2(dx, dz) + (side > 0 ? 0 : Math.PI), owner: t.id, model: null });
        }
      }
    }
  }
  // chests were added after the build (the wilds): recreate the door/chest instanced meshes at the new size
  rebuildDynamic() { for (const m of [this.doorMesh, this.chestMesh, this.lidMesh]) { this.group.remove(m); m.dispose(); } this._doorsAndChests(); }
  _doorsAndChests() {
    // doors: one instanced mesh (pivot at the hinge); chests: body + lid instanced meshes
    const dg = new GB(); dg.box(0, 0, -0.04, 1.2, 2.25, 0.04, M.DOOR, 0x6a4a2e); dg.box(0.95, 1.0, 0.04, 1.05, 1.1, 0.1, M.IRON, 0x222222);
    this.doorMesh = new THREE.InstancedMesh(dg.geometry(), this.material, Math.max(1, this.doors.length));
    const cb = new GB(); cb.box(-0.45, 0, -0.28, 0.45, 0.42, 0.28, M.PLANK, 0x7a5430); cb.box(-0.47, 0.1, -0.3, 0.47, 0.16, 0.3, M.IRON, 0x3a3530);
    const cl = new GB(); cl.box(-0.46, 0, -0.56, 0.46, 0.14, 0, M.PLANK, 0x8a6038); cl.box(-0.05, -0.08, -0.6, 0.05, 0.06, -0.54, M.IRON, 0xc8a040);
    this.chestMesh = new THREE.InstancedMesh(cb.geometry(), this.material, Math.max(1, this.chests.length));
    this.lidMesh = new THREE.InstancedMesh(cl.geometry(), this.material, Math.max(1, this.chests.length));
    for (const m of [this.doorMesh, this.chestMesh, this.lidMesh]) { m.castShadow = true; m.receiveShadow = true; this.group.add(m); }
    this._dirty = true; this.updateDynamic(0);
  }
  updateDynamic(dt) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    let any = this._dirty;
    this.doors.forEach((d, i) => {
      if (d.open !== d.target) { d.open += Math.sign(d.target - d.open) * Math.min(Math.abs(d.target - d.open), dt * 2.5); any = true; }
      if (!any) return;
      e.set(0, d.yaw + d.open * 1.75, 0); q.setFromEuler(e);
      m4.compose(p.set(d.x, d.y, d.z), q, one); this.doorMesh.setMatrixAt(i, m4);
    });
    this.chests.forEach((c, i) => {
      if (!any && !(c.anim > 0 && c.anim < 1)) return;
      e.set(0, c.yaw, 0); q.setFromEuler(e); m4.compose(p.set(c.x, c.y, c.z), q, one); this.chestMesh.setMatrixAt(i, m4);
      if (c.open && (c.anim ?? 0) < 1) { c.anim = Math.min(1, (c.anim ?? 0) + dt * 2); any = true; }
      e.set(-(c.anim ?? 0) * 1.9, c.yaw, 0, 'YXZ'); q.setFromEuler(e);
      const hinge = new THREE.Vector3(0, 0.42, 0.28).applyAxisAngle(new THREE.Vector3(0, 1, 0), c.yaw);
      m4.compose(p.set(c.x + hinge.x, c.y + hinge.y, c.z + hinge.z), q, one); this.lidMesh.setMatrixAt(i, m4);
    });
    if (any) { this.doorMesh.instanceMatrix.needsUpdate = true; this.chestMesh.instanceMatrix.needsUpdate = true; this.lidMesh.instanceMatrix.needsUpdate = true; }
    this._dirty = false;
  }
  // stream static colliders for towns near the given point; door bodies follow open state
  syncPhysics(physics, pos) {
    for (const c of this.colliders) {
      const near = Math.hypot(pos.x - c.x, pos.z - c.z) < c.r + 120;
      if (near && !this.active.has(c.id)) this.active.set(c.id, c.boxes.map(b => b[7] ? physics.addBoxR(b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]) : physics.addBox(b[0], b[1], b[2], b[3], b[4], b[5], b[6])));
      else if (!near && this.active.has(c.id)) { for (const b of this.active.get(c.id)) physics.removeBody(b); this.active.delete(c.id); }
    }
    for (const d of this.doors) {
      const near = Math.hypot(pos.x - d.x, pos.z - d.z) < 60 && d.target === 0;
      if (near && !d.body) { const c = new THREE.Vector3(0.6, 1.12, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), d.yaw); d.body = physics.addBox(d.x + c.x, d.y + c.y, d.z + c.z, 0.6, 1.12, 0.06, d.yaw); }
      else if (!near && d.body) { physics.removeBody(d.body); d.body = null; }
    }
  }
  nearestHouse(p) { let b = null, bd = 1e9; for (const h of this.houses) { const d = Math.hypot(h.x - p.x, h.z - p.z); if (d < bd) { bd = d; b = h; } } return b; }
  insideHouse(p) {
    for (const h of this.houses) {
      const dx = p.x - h.x, dz = p.z - h.z, c = Math.cos(-h.yaw), s = Math.sin(-h.yaw);
      const lx = c * dx + s * dz, lz = -s * dx + c * dz;
      if (Math.abs(lx) < h.w / 2 - 0.1 && Math.abs(lz) < h.d / 2 - 0.1 && p.y < h.y + 3.5) return h;
    }
    return null;
  }
}
