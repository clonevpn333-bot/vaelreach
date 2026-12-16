// VAELREACH world generation.
//  1. Base terrain per region (basegen.js, FastNoiseLite), computed in parallel Web Workers.
//  2. Hero landmarks stamped in: towns, the shrine plateau + great falls, the chase gorge, the race track.
//  3. Hydrology (hydro.js): lakes/ponds fill depressions, rain-weighted flow builds river networks,
//     rivers are carved at full resolution and waterfalls detected where they leave cliffs.
//  4. Roads between towns by A* (slope + water cost), with bridges where they cross rivers.
//  5. Terrain3D-style control map (base/overlay/blend per cell) from region, slope, height and wetness.
import { WORLD, SEA, TEX, BIOME, BIOMES, TOWNS, SITES, TRACK_CTRL, GORGE_CTRL, HIGHWAYS, CITY } from './layout.js';
import { macroBand, detailBand, makeNoise, erodeMacro } from './basegen.js';
import { hydrology, chaikin, astar } from './hydro.js';

export { SEA, TEX, SITES, TOWNS, BIOME, BIOMES };
export const W = { size: WORLD.size, res: 2048, cell: 2, half: WORLD.half };
export function configureWorld(preset) {
  if (preset === 'low') { W.res = 1024; W.cell = 4; } else { W.res = 2048; W.cell = 2; }
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const NB = BIOMES.length;

export function catmull(ctrl, closed, step) {
  const out = [], n = ctrl.length;
  const get = (i) => closed ? ctrl[(i + n) % n] : ctrl[Math.max(0, Math.min(n - 1, i))];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const k = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let j = 0; j < k; j++) {
      const t = j / k, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  if (!closed) out.push(ctrl[n - 1].slice());
  return out;
}

// Parallel bands through Web Workers (falls back to the main thread).
async function runBands(total, makeJob, onBand, progress, p0, p1) {
  const n = Math.max(1, Math.min(8, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4));
  const bands = [];
  const per = Math.ceil(total / (n * 2));
  for (let r = 0; r < total; r += per) bands.push([r, Math.min(total, r + per)]);
  let workers = [];
  try {
    if (typeof Worker === 'undefined') throw new Error('no workers');
    // a page served from another origin (the paste-in loader) can only start workers from a same-origin blob
    const wu = new URL('./genworker.js', import.meta.url), same = wu.origin === location.origin;
    const src = same ? wu : URL.createObjectURL(new Blob([`import ${JSON.stringify(wu.href)};`], { type: 'text/javascript' }));
    for (let i = 0; i < n; i++) workers.push(new Worker(src, { type: 'module' }));
  } catch (e) { workers = []; }
  let done = 0;
  if (!workers.length) {
    for (const [a, b] of bands) { onBand(a, b, makeJob(a, b, true)); progress(lerp(p0, p1, ++done / bands.length)); await new Promise(r => setTimeout(r, 0)); }
    return;
  }
  await new Promise((resolve, reject) => {
    let next = 0;
    const feed = (w) => {
      if (next >= bands.length) return;
      const [a, b] = bands[next++];
      const { msg, transfer } = makeJob(a, b, false);
      w.onmessage = (e) => { onBand(a, b, e.data); progress(lerp(p0, p1, ++done / bands.length)); if (done === bands.length) resolve(); else feed(w); };
      w.onerror = (e) => reject(e);
      w.postMessage(msg, transfer || []);
    };
    workers.forEach(feed);
  });
  workers.forEach(w => w.terminate());
}

export class World {
  constructor(seed = 7) {
    this.seed = seed;
    const R = W.res;
    this.h = new Float32Array(R * R);
    this.control = new Uint32Array(R * R);
    this.mask = new Uint8Array(R * R * 4); // r road, g wet, b town/dirt, a no-foliage
    this.waterLevel = new Float32Array(R * R).fill(-1000);
    this.track = catmull(TRACK_CTRL, true, 4);
    this.gorge = catmull(GORGE_CTRL, false, 4);
    this.towns = TOWNS.map(t => ({ ...t }));
    this.roads = []; this.highways = []; this.bridges = []; this.rivers = []; this.lakes = []; this.waterfalls = [];
    this.stats = {};
  }
  idx(x, z) { return z * W.res + x; }
  toGrid(wx) { return (wx + W.half) / W.cell; }
  toWorld(g) { return g * W.cell - W.half; }

  async generate(progress = () => {}) {
    const R = W.res, MR = 512, seed = this.seed; // macro grid is the same on every preset, so all clients share one world
    const T = (k) => { const t = performance.now(); return () => { this.stats[k] = Math.round(performance.now() - t); }; };
    // ---- 1. macro terrain (regions), parallel
    let end = T('macro');
    this.MR = MR;
    this.macroH = new Float32Array(MR * MR);
    this.macroB = new Uint8Array(MR * MR * NB);
    await runBands(MR, (a, b, inline) => inline ? macroBand(seed, MR, a, b) : { msg: { cmd: 'macro', seed, MR, row0: a, row1: b } },
      (a, b, r) => { this.macroH.set(r.h, a * MR); this.macroB.set(r.b, a * MR * NB); }, progress, 0, 0.25);
    end();
    end = T('erode');
    erodeMacro(this.macroH, MR, W.size / MR, seed);
    end(); progress(0.3); await new Promise(r => setTimeout(r, 0));
    // ---- 2. full-resolution detail, parallel
    end = T('detail');
    await runBands(R, (a, b, inline) => inline ? { h: detailBand(seed, this.macroH, MR, R, a, b) } : { msg: { cmd: 'detail', seed, macro: this.macroH, MR, R, row0: a, row1: b } },
      (a, b, r) => this.h.set(r.h, a * R), progress, 0.3, 0.55);
    end();
    this.noise = makeNoise(seed);
    // ---- 3. landmarks
    end = T('stamps');
    for (const t of this.towns) t.y = this._flatten(t.x, t.z, t.r, null, t.r * 0.45 + 25, 3.5);
    this._flatten(SITES.start.x, SITES.start.z, 26, 2.4, 30);
    SITES.hut.y = this._flatten(SITES.hut.x, SITES.hut.z, 14, null, 16, 4);
    this._plateau();
    this._carveTrack();
    this._carveGorge();
    end(); progress(0.6); await new Promise(r => setTimeout(r, 0));
    // ---- 4. hydrology
    end = T('hydro');
    this._hydrology();
    end(); progress(0.75); await new Promise(r => setTimeout(r, 0));
    // ---- 5. roads + bridges
    end = T('roads');
    this._roads();
    end(); progress(0.85); await new Promise(r => setTimeout(r, 0));
    // ---- 6. control map
    end = T('control');
    this._buildControl();
    end(); progress(1);
    return this;
  }

  // ---------- queries ----------
  sample(x, z) {
    const R = W.res;
    let gx = (x + W.half) / W.cell, gz = (z + W.half) / W.cell;
    gx = Math.max(0, Math.min(R - 1.001, gx)); gz = Math.max(0, Math.min(R - 1.001, gz));
    const x0 = gx | 0, z0 = gz | 0, fx = gx - x0, fz = gz - z0;
    const i = z0 * R + x0, h = this.h;
    return (h[i] * (1 - fx) + h[i + 1] * fx) * (1 - fz) + (h[i + R] * (1 - fx) + h[i + R + 1] * fx) * fz;
  }
  normal(x, z, out) {
    const e = W.cell;
    const hx = this.sample(x + e, z) - this.sample(x - e, z), hz = this.sample(x, z + e) - this.sample(x, z - e);
    out.set(-hx, 2 * e, -hz).normalize();
    return out;
  }
  water(x, z) {
    const gx = Math.round(this.toGrid(x)), gz = Math.round(this.toGrid(z));
    if (gx < 0 || gz < 0 || gx >= W.res || gz >= W.res) return SEA;
    return Math.max(SEA, this.waterLevel[gz * W.res + gx]);
  }
  maskAt(x, z, ch) {
    const gx = Math.round(this.toGrid(x)), gz = Math.round(this.toGrid(z));
    if (gx < 0 || gz < 0 || gx >= W.res || gz >= W.res) return 0;
    return this.mask[(gz * W.res + gx) * 4 + ch] / 255;
  }
  biomeWeights(x, z, out = new Float32Array(NB)) {
    const MR = this.MR, c = Math.max(0, Math.min(MR - 1, Math.round((x + W.half) / W.size * MR))), r = Math.max(0, Math.min(MR - 1, Math.round((z + W.half) / W.size * MR)));
    const i = (r * MR + c) * NB;
    for (let k = 0; k < NB; k++) out[k] = this.macroB[i + k] / 255;
    return out;
  }
  biomeAt(x, z) { const w = this.biomeWeights(x, z); let b = 0; for (let k = 1; k < NB; k++) if (w[k] > w[b]) b = k; return b; }

  // ---------- stamping helpers ----------
  _box(x, z, r, fn) {
    const R = W.res;
    const g0x = Math.max(0, Math.floor(this.toGrid(x - r))), g1x = Math.min(R - 1, Math.ceil(this.toGrid(x + r)));
    const g0z = Math.max(0, Math.floor(this.toGrid(z - r))), g1z = Math.min(R - 1, Math.ceil(this.toGrid(z + r)));
    for (let gz = g0z; gz <= g1z; gz++) for (let gx = g0x; gx <= g1x; gx++) fn(gz * R + gx, this.toWorld(gx), this.toWorld(gz));
  }
  _flatten(cx, cz, r, target, fall, minH = -1e9) {
    if (target == null) {
      let s = 0, c = 0;
      this._box(cx, cz, r, (i, x, z) => { if (Math.hypot(x - cx, z - cz) < r) { s += this.h[i]; c++; } });
      target = Math.max(minH, s / Math.max(1, c));
    }
    const e = this.noise.coast;
    this._box(cx, cz, r + fall, (i, x, z) => {
      const d = Math.hypot(x - cx, z - cz) + e.GetNoise(x * 4, z * 4) * r * 0.08;
      this.h[i] = lerp(this.h[i], target, smooth(r + fall, r, d));
      if (d < r + fall * 0.3) this.mask[i * 4 + 2] = Math.max(this.mask[i * 4 + 2], 255 * smooth(r + fall * 0.3, r * 0.7, d));
    });
    return target;
  }
  // segment-wise stamping: cb(i, d, t, segIndex) for cells within r of each segment
  _stampSegments(pts, r, cb) {
    const R = W.res;
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s], b = pts[s + 1];
      const g0x = Math.max(0, Math.floor(this.toGrid(Math.min(a[0], b[0]) - r))), g1x = Math.min(R - 1, Math.ceil(this.toGrid(Math.max(a[0], b[0]) + r)));
      const g0z = Math.max(0, Math.floor(this.toGrid(Math.min(a[1], b[1]) - r))), g1z = Math.min(R - 1, Math.ceil(this.toGrid(Math.max(a[1], b[1]) + r)));
      const dx = b[0] - a[0], dz = b[1] - a[1], ll = dx * dx + dz * dz || 1;
      for (let gz = g0z; gz <= g1z; gz++) {
        const z = this.toWorld(gz);
        for (let gx = g0x; gx <= g1x; gx++) {
          const x = this.toWorld(gx);
          let t = ((x - a[0]) * dx + (z - a[1]) * dz) / ll; t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = x - a[0] - dx * t, ez = z - a[1] - dz * t, d = Math.sqrt(ex * ex + ez * ez);
          if (d <= r) cb(gz * R + gx, d, t, s);
        }
      }
    }
  }
  // nearest-segment stamping for flatten-to-profile operations (roads, track, gorge)
  _stampNearest(pts, r, cb) {
    const best = new Map();
    this._stampSegments(pts, r, (i, d, t, s) => { const p = best.get(i); if (!p || d < p[0]) best.set(i, [d, s + t]); });
    best.forEach((v, i) => cb(i, v[0], v[1]));
  }
  _profile(pts, K, minH, closed) {
    const raw = pts.map(p => Math.max(minH, this.sample(p[0], p[1])));
    const n = raw.length, sm = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let k = -K; k <= K; k++) { const j = closed ? (i + k + n) % n : Math.max(0, Math.min(n - 1, i + k)); s += raw[j]; c++; }
      sm[i] = s / c;
    }
    return sm;
  }

  // ---------- landmarks ----------
  _plateau() {
    const P = SITES.plateau, L = SITES.highLake, pool = SITES.fallsPool, lip = SITES.fallsLip, e = this.noise.coast, c = this.noise.cell;
    // lower apron south of the plateau where the falls land
    this._box(pool.x, pool.z, pool.r + 260, (i, x, z) => {
      const d = Math.hypot(x - pool.x, (z - pool.z) * 0.8);
      const target = lerp(62, this.h[i], smooth(pool.r + 40, pool.r + 260, d));
      this.h[i] = Math.min(this.h[i], target);
    });
    // flat-topped plateau with a rugged cliff rim
    this._box(P.x, P.z, P.r + 60, (i, x, z) => {
      const d = Math.hypot(x - P.x, z - P.z) + e.GetNoise(x * 3, z * 3) * 24 + c.GetNoise(x * 2, z * 2) * 10;
      const t = smooth(P.r, P.r - 22, d);
      const top = P.top + this.noise.hills.GetNoise(x * 0.5, z * 0.5) * 3;
      if (t > 0) this.h[i] = lerp(this.h[i], d < P.r - 40 ? top : Math.max(top, this.h[i]), t);
    });
    // high lake bowl on top
    this._box(L.x, L.z, L.r + 30, (i, x, z) => {
      const d = Math.hypot(x - L.x, z - L.z) + e.GetNoise(x * 5, z * 5) * 10;
      const bowl = lerp(P.top - 1.5, P.top - 10, smooth(L.r, L.r * 0.25, d));
      this.h[i] = Math.min(this.h[i], lerp(this.h[i], bowl, smooth(L.r + 30, L.r, d)));
    });
    // outlet channel from the lake to the lip: guarantees the spill goes over the great falls
    const ch = [[L.x, L.z], [lerp(L.x, lip.x, 0.5) + 25, lerp(L.z, lip.z, 0.5)], [lip.x, lip.z], [lip.x, lip.z + 40]];
    const chp = catmull(ch, false, 4);
    this._stampSegments(chp, 26, (i, d, t, s) => {
      const bed = P.top - 6.5 - (s / chp.length) * 1.5;
      const k = smooth(26, 9, d);
      if (this.h[i] > bed) this.h[i] = lerp(this.h[i], bed, k);
    });
    // shrine terrace
    SITES.shrine.y = this._flatten(SITES.shrine.x, SITES.shrine.z, SITES.shrine.r, P.top, 18);
  }
  _carveTrack() {
    const path = this.track, n = path.length;
    const sm = this._profile(path, 18, 4, true);
    this.trackHeights = sm;
    const halfW = 8, fall = 18;
    this._stampNearest(path.concat([path[0]]), halfW + fall, (i, d, t) => {
      const s = Math.floor(t) % n, f = t - Math.floor(t);
      const rh = lerp(sm[s], sm[(s + 1) % n], f);
      this.h[i] = lerp(this.h[i], rh, smooth(halfW + fall, halfW, d));
      this.mask[i * 4] = Math.max(this.mask[i * 4], 255 * smooth(halfW + 1.5, halfW - 2, d));
      this.mask[i * 4 + 3] = Math.max(this.mask[i * 4 + 3], 255 * smooth(halfW + 4, halfW, d));
    });
  }
  _carveGorge() {
    const path = this.gorge, n = path.length, P = SITES.plateau;
    const h0 = this.sample(path[0][0], path[0][1]);
    const enter = Math.max(1, path.findIndex(p => Math.hypot(p[0] - P.x, p[1] - P.z) < P.r - 30));
    const prof = path.map((p, i) => i <= enter ? lerp(h0, P.top, smooth(0, enter, i)) : P.top);
    this.gorgeHeights = prof;
    const hw = 10, wall = 22;
    this._stampNearest(path, hw + wall, (i, d, t) => {
      const s = Math.min(n - 1, Math.floor(t)), f = t - s;
      const rh = lerp(prof[s], prof[Math.min(n - 1, s + 1)], f);
      const cur = this.h[i];
      if (d < hw) this.h[i] = rh;
      else { const k = smooth(hw + wall, hw, d); this.h[i] = cur < rh ? lerp(cur, rh, k) : lerp(cur, rh, k * k * k); }
      this.mask[i * 4 + 2] = Math.max(this.mask[i * 4 + 2], 255 * smooth(hw + 1, hw - 3, d));
      this.mask[i * 4 + 3] = Math.max(this.mask[i * 4 + 3], 255 * smooth(hw + 2, hw - 1, d));
    });
  }

  // ---------- hydrology ----------
  _hydrology() {
    const R = W.res, G = 512, f = R / G, cellC = W.size / G, h = this.h; // same drainage grid on every preset
    const Hc = new Float32Array(G * G), rain = new Float32Array(G * G);
    const MR = this.MR;
    for (let r = 0; r < G; r++) for (let c = 0; c < G; c++) {
      let m = 1e9;
      for (let dz = 0; dz < f; dz++) for (let dx = 0; dx < f; dx++) m = Math.min(m, h[(r * f + dz) * R + c * f + dx]);
      Hc[r * G + c] = m;
      const mi = ((Math.floor(r * MR / G)) * MR + Math.floor(c * MR / G)) * NB;
      let rr = 0; for (let k = 0; k < NB; k++) rr += this.macroB[mi + k] / 255 * BIOMES[k].rain;
      rain[r * G + c] = rr;
    }
    const T = 140 * (G / 512) * (G / 512); // same catchment area (cells x cell area) at any grid size
    // lake size cap: mostly ponds and tarns, a few big lakes (hash-picked), the story lakes keep their size
    const bigLake = (x, z) => { const k = Math.sin(Math.floor(x / 300) * 12.9898 + Math.floor(z / 300) * 78.233) * 43758.5453; return k - Math.floor(k) < 0.22; };
    const story = [SITES.highLake, SITES.fallsPool];
    const maxArea = (x, z) => story.some(s => Math.hypot(x - s.x, z - s.z) < 250) ? 1e9 : bigLake(x, z) ? 110000 : 26000;
    const hy = hydrology(Hc, G, cellC, W.half, rain, { sea: SEA, riverThreshold: T, lakeMinDepth: 0.8, maxArea, maxLower: 9 });
    this.hydro = { G, cell: cellC, lakeId: hy.lakeId, Hc };
    this.lakes = hy.lakes;
    const hOrig = h.slice();
    // --- lakes & ponds: flat water planes; the real shoreline is where the plane meets the terrain.
    // A blurred, noise-perturbed lake field (from the coarse grid) shapes smooth, organic shores.
    const lakeAt = (c, r) => (c < 0 || r < 0 || c >= G || r >= G) ? -1 : hy.lakeId[r * G + c];
    const B = new Float32Array(G * G), nearId = new Int32Array(G * G).fill(-1);
    for (let r = 0; r < G; r++) for (let c = 0; c < G; c++) {
      let sum = 0, wsum = 0, id = -1;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const wgt = (dr === 0 ? 2 : 1) * (dc === 0 ? 2 : 1), l = lakeAt(c + dc, r + dr);
        if (l >= 0) { sum += wgt; if (id < 0 || (dr === 0 && dc === 0)) id = l; }
        wsum += wgt;
      }
      B[r * G + c] = sum / wsum; nearId[r * G + c] = id;
    }
    const nz = this.noise.detail;
    for (let gz = 0; gz < R; gz++) {
      const cr = Math.min(G - 1.001, Math.max(0, (gz + 0.5) / f - 0.5));
      const r0 = Math.floor(cr), fr = cr - r0;
      for (let gx = 0; gx < R; gx++) {
        const cc = Math.min(G - 1.001, Math.max(0, (gx + 0.5) / f - 0.5));
        const c0 = Math.floor(cc), fc = cc - c0;
        const i00 = r0 * G + c0, i10 = i00 + 1, i01 = i00 + G, i11 = i01 + 1;
        const b = (B[i00] * (1 - fc) + B[i10] * fc) * (1 - fr) + (B[i01] * (1 - fc) + B[i11] * fc) * fr;
        if (b <= 0) continue;
        let id = nearId[fc < 0.5 ? (fr < 0.5 ? i00 : i01) : (fr < 0.5 ? i10 : i11)];
        if (id < 0) id = nearId[i00] >= 0 ? nearId[i00] : nearId[i10] >= 0 ? nearId[i10] : nearId[i01] >= 0 ? nearId[i01] : nearId[i11];
        if (id < 0) continue;
        const wx = gx * W.cell - W.half, wz = gz * W.cell - W.half;
        const s = b + nz.GetNoise(wx * 0.8, wz * 0.8) * 0.14;
        const L = hy.lakes[id].level, i = gz * R + gx;
        // bank above the water at s=0, crosses the waterline at s~0.3, shelves down to ~3 m deep
        const target = L + 1.0 - Math.min(1, s / 0.3) * 1.0 - Math.max(0, s - 0.3) * 4.5;
        if (target < h[i]) h[i] = lerp(h[i], target, smooth(0, 0.12, s));
        if (s > 0.2) this.waterLevel[i] = Math.max(this.waterLevel[i], L);
        this.mask[i * 4 + 1] = Math.max(this.mask[i * 4 + 1], Math.min(255, s * 500));
        if (s > 0.15) this.mask[i * 4 + 3] = 255;
      }
    }
    // --- rivers
    const rivers = [];
    for (const rv of hy.rivers) {
      const widths = rv.acc.map(a => { const L = Math.log2(a / T + 1); return Math.min(62, 2.5 + 2.8 * L + 6 * Math.pow(Math.max(0, L - 6.5), 1.4)); }); // trunk rivers 40–60 m
      const sm = chaikin(rv.pts, [rv.surf, widths], 2);
      const pts = sm.pts, surf = sm.attrs[0], width = sm.attrs[1];
      for (let i = 1; i < surf.length; i++) surf[i] = Math.min(surf[i], surf[i - 1]); // never flows uphill
      rivers.push({ path: pts, surface: Array.from(surf), width: Array.from(width) });
    }
    // carve channels (min) and set water (max): order-independent, so rivers merge cleanly
    for (const rv of rivers) {
      const { path, surface, width } = rv;
      const maxW = Math.max(...width);
      this._stampSegments(path, maxW * 0.5 + 4 + maxW * 0.8, (i, d, t, s) => {
        const hw = lerp(width[s], width[s + 1], t) * 0.5;
        const S = lerp(surface[s], surface[s + 1], t);
        const bank = 4 + hw * 1.6;
        if (d > hw + bank) return;
        const D = 0.9 + hw * 0.22;
        const bed = S - D * (1 - Math.pow(Math.min(1, d / hw), 2)) - 0.3;
        const target = d < hw ? bed : lerp(S + 0.5, hOrig[i], smooth(hw, hw + bank, d));
        if (target < h[i]) h[i] = target;
        if (d < hw * 1.1) this.waterLevel[i] = Math.max(this.waterLevel[i], S);
        this.mask[i * 4 + 1] = Math.max(this.mask[i * 4 + 1], 255 * smooth(hw + bank, hw * 0.6, d));
        if (d < hw + 1.5) this.mask[i * 4 + 3] = 255;
      });
    }
    // waterfalls: steep runs along each river
    const falls = [];
    for (const rv of rivers) {
      const { path, surface, width } = rv;
      let s0 = -1;
      for (let i = 0; i < path.length - 1; i++) {
        const dist = Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]) || 1;
        const steep = (surface[i] - surface[i + 1]) / dist > 0.7;
        if (steep && s0 < 0) s0 = i;
        if ((!steep || i === path.length - 2) && s0 >= 0) {
          const e = steep ? i + 1 : i;
          const drop = surface[s0] - surface[e];
          if (drop > 5) {
            const dx = path[e][0] - path[s0][0], dz = path[e][1] - path[s0][1], l = Math.hypot(dx, dz) || 1;
            falls.push({ top: { x: path[s0][0], z: path[s0][1], y: surface[s0] }, bottom: { x: path[e][0], z: path[e][1], y: surface[e] }, dir: { x: dx / l, z: dz / l }, width: Math.max(4, width[s0] * 1.1), drop });
          }
          s0 = -1;
        }
      }
    }
    falls.sort((a, b) => b.drop - a.drop);
    this.waterfalls = falls;
    const lip = SITES.fallsLip;
    this.greatFalls = falls.slice().sort((a, b) => Math.hypot(a.top.x - lip.x, a.top.z - lip.z) - Math.hypot(b.top.x - lip.x, b.top.z - lip.z))[0] || null;
    this.rivers = rivers;
    this.stats.rivers = rivers.length; this.stats.lakes = this.lakes.length; this.stats.falls = falls.length;
    this.stats.riverKm = Math.round(rivers.reduce((s, r) => s + r.path.reduce((a, p, i) => i ? a + Math.hypot(p[0] - r.path[i - 1][0], p[1] - r.path[i - 1][1]) : 0, 0), 0) / 100) / 10;
  }

  // ---------- roads ----------
  _roads() {
    const RG = 256, cell = W.size / RG;
    const ht = new Float32Array(RG * RG), wet = new Uint8Array(RG * RG);
    for (let r = 0; r < RG; r++) for (let c = 0; c < RG; c++) {
      const x = c * cell - W.half + cell / 2, z = r * cell - W.half + cell / 2;
      const y = this.sample(x, z), wl = this.water(x, z);
      ht[r * RG + c] = y;
      wet[r * RG + c] = y < SEA + 0.8 ? 2 : (wl > y + 0.4 ? 1 : 0);
    }
    const id = (x, z) => Math.max(0, Math.min(RG - 1, Math.round((z + W.half) / cell - 0.5))) * RG + Math.max(0, Math.min(RG - 1, Math.round((x + W.half) / cell - 0.5)));
    const cost = (a, b, len) => {
      if (wet[b] === 2) return Infinity;
      const slope = Math.abs(ht[b] - ht[a]) / (cell * len);
      return len * (1 + slope * slope * 260 + (slope > 0.35 ? 60 : 0)) + (wet[b] === 1 ? 30 : 0);
    };
    // Ironhaven's street grid first; the city joins the network through its gates
    this._cityGrid();
    const gate = (id) => ({ id, x: CITY.gates[id].x, z: CITY.gates[id].z, r: 1, kind: 'gate' });
    // connect towns: minimum spanning tree + a few extra links
    const nodes = [...this.towns.map(t => t.city ? gate(t.id) : t), { id: 'start', x: SITES.start.x, z: SITES.start.z, kind: 'beach' }];
    const edges = [];
    const inTree = new Set([0]);
    while (inTree.size < nodes.length) {
      let best = null;
      for (const a of inTree) for (let b = 0; b < nodes.length; b++) if (!inTree.has(b)) {
        const d = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
        if (!best || d < best[2]) best = [a, b, d];
      }
      inTree.add(best[1]); edges.push(best);
    }
    const extra = [['brightwater', 'ashguard'], ['brightwater', 'dustgate'], ['hollowmere', 'pinegate'], ['saltmere', 'fernhollow']];
    for (const [a, b] of extra) { const ia = nodes.findIndex(n => n.id === a), ib = nodes.findIndex(n => n.id === b); if (ia >= 0 && ib >= 0 && !edges.some(e => (e[0] === ia && e[1] === ib) || (e[0] === ib && e[1] === ia))) edges.push([ia, ib, 0]); }
    const isHw = (A, B) => HIGHWAYS.some(([p, q]) => (p === A.id && q === B.id) || (p === B.id && q === A.id));
    for (const [a, b] of edges) {
      const A = nodes[a], B = nodes[b];
      if (isHw(A, B)) continue;
      const goal = id(B.x, B.z), gx = goal % RG, gz = (goal / RG) | 0;
      const path = astar(RG, id(A.x, A.z), goal, cost, (n) => Math.hypot((n % RG) - gx, ((n / RG) | 0) - gz));
      if (!path) continue;
      let pts = path.map(n => [(n % RG) * cell - W.half + cell / 2, ((n / RG) | 0) * cell - W.half + cell / 2]);
      pts[0] = [A.x, A.z]; pts[pts.length - 1] = [B.x, B.z];
      pts = chaikin(pts, [], 3).pts;
      const major = (A.kind !== 'hamlet' && B.kind !== 'hamlet');
      this._carveRoad(pts, major ? 3.6 : 2.4, A.id, B.id);
    }
    // ---- highways: four-lane, gentle grades, smoothed alignment; town streets at both ends
    const hcost = (a, b, len) => {
      if (wet[b] === 2) return Infinity;
      const slope = Math.abs(ht[b] - ht[a]) / (cell * len);
      return len * (1 + slope * slope * 900 + (slope > 0.2 ? 120 : 0)) + (wet[b] === 1 ? 70 : 0);
    };
    for (const [ia, ib] of HIGHWAYS) {
      const A = nodes.find(n => n.id === ia) || (CITY.gates[ia] && gate(ia)), B = nodes.find(n => n.id === ib) || (CITY.gates[ib] && gate(ib)); if (!A || !B) continue;
      const goal = id(B.x, B.z), gx = goal % RG, gz = (goal / RG) | 0;
      const path = astar(RG, id(A.x, A.z), goal, hcost, (n) => Math.hypot((n % RG) - gx, ((n / RG) | 0) - gz));
      if (!path) continue;
      let pts = path.map(n => [(n % RG) * cell - W.half + cell / 2, ((n / RG) | 0) * cell - W.half + cell / 2]);
      pts[0] = [A.x, A.z]; pts[pts.length - 1] = [B.x, B.z];
      // straighten: Laplacian relaxation that never steps into the sea
      for (let it = 0; it < 40; it++) for (let i = 1; i < pts.length - 1; i++) {
        const nx = (pts[i - 1][0] + pts[i + 1][0]) / 2, nz = (pts[i - 1][1] + pts[i + 1][1]) / 2;
        const x = pts[i][0] + (nx - pts[i][0]) * 0.6, z = pts[i][1] + (nz - pts[i][1]) * 0.6;
        if (ht[id(x, z)] > SEA + 1.2) pts[i] = [x, z];
      }
      pts = chaikin(pts, [], 3).pts;
      const rs = this._resample(pts, 4), prof = this._profile(rs, 20, SEA + 2, false);
      // split: town streets inside each town, highway between
      const rA = (A.r || 40) + 25, rB = (B.r || 40) + 25;
      const i0 = rs.findIndex(p => Math.hypot(p[0] - A.x, p[1] - A.z) > rA);
      let i1 = rs.length - 1; while (i1 > 0 && Math.hypot(rs[i1][0] - B.x, rs[i1][1] - B.z) <= rB) i1--;
      if (i0 < 0 || i1 <= i0 + 10) continue;
      const cut = (a, b) => [rs.slice(a, b + 1), Array.from(prof.slice(a, b + 1))];
      const route = { from: A.id, to: B.id, parts: [] };
      route.parts.push(this._carveRoad(...cut(0, i0), 3.6, A.id, B.id, 'street'));
      route.parts.push(this._carveRoad(...cut(i0, i1), 7.5, A.id, B.id, 'highway'));
      route.parts.push(this._carveRoad(...cut(i1, rs.length - 1), 3.6, A.id, B.id, 'street'));
      this.highways.push(route);
    }
  }
  // grid streets, one road per block edge (node to node), so traffic sees every intersection as a junction
  _cityGrid() {
    const C = CITY, B = C.block, N = C.n, mid = N / 2, x0 = C.x - C.half, z0 = C.z - C.half;
    const t = this.towns.find(q => q.id === C.id); this.city = { ...C, y: t ? t.y : this.sample(C.x, C.z), r0: t ? t.r : 285 };
    const y = this.city.y + 0.05, seg = (a, b, hw) => { const rs = this._resample([a, b], 4); this._carveRoad(rs, rs.map(() => y), hw, C.id, C.id, 'city'); };
    for (let j = 0; j <= N; j++) for (let i = 0; i < N; i++) {
      seg([x0 + i * B, z0 + j * B], [x0 + (i + 1) * B, z0 + j * B], j === mid ? C.avenue : C.street);
      seg([x0 + j * B, z0 + i * B], [x0 + j * B, z0 + (i + 1) * B], j === mid ? C.avenue : C.street);
    }
  }
  _resample(pts, step) {
    const rs = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = rs[rs.length - 1], b = pts[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const k = Math.floor(d / step);
      for (let j = 1; j <= k; j++) rs.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
    }
    return rs;
  }
  // pts: polyline (resampled to 4 m here) or, with `given` heights, an already resampled polyline
  _carveRoad(pts, halfW, from, to, type = 'road', given = null) {
    if (Array.isArray(halfW)) { [pts, given, halfW, from, to, type] = [pts, halfW, from, to, type, given]; } // (rs, heights, halfW, from, to, type)
    const rs = given ? pts : this._resample(pts, 4);
    const n = rs.length;
    // bridges: contiguous runs over fresh water
    const overWater = rs.map(p => { const w = this.water(p[0], p[1]); return w > this.sample(p[0], p[1]) + 0.3 && w > SEA + 0.5; });
    const prof = given ? Float32Array.from(given) : this._profile(rs, 8, SEA + 1.5, false);
    for (let i = 0; i < n; i++) {
      if (!overWater[i] || (i > 0 && overWater[i - 1])) continue;
      let j = i; while (j + 1 < n && overWater[j + 1]) j++;
      const a = Math.max(0, i - 2), b = Math.min(n - 1, j + 2);
      let wmax = -1e9; for (let k = i; k <= j; k++) wmax = Math.max(wmax, this.water(rs[k][0], rs[k][1]));
      const deck = Math.max(wmax + 2.4, prof[a], prof[b]);
      for (let k = a; k <= b; k++) prof[k] = deck;
      this.bridges.push({ a: rs[a], b: rs[b], ia: a, ib: b, road: this.roads.length, y: deck, width: halfW * 2 + 1.2 });
      for (let k = a; k <= b; k++) overWater[k] = true;
      i = b;
    }
    // ramps up to each deck at <= 7 % (the terrain is then carved/filled to the ramp)
    for (let i = 0; i < n; i++) if (overWater[i]) {
      for (let k = i - 1, d = 1; k >= 0 && !overWater[k]; k--, d++) { const r = prof[i] - d * 4 * 0.07; if (r <= prof[k]) break; prof[k] = r; }
      for (let k = i + 1, d = 1; k < n && !overWater[k]; k++, d++) { const r = prof[i] - d * 4 * 0.07; if (r <= prof[k]) break; prof[k] = r; }
    }
    const road = { pts: rs, heights: Array.from(prof), halfW, from, to, type, overWater }; this.roads.push(road);
    const fall = 7 + halfW * 2;
    this._stampNearest(rs, halfW + fall, (i, d, t) => {
      const s = Math.min(n - 1, Math.floor(t));
      if (overWater[s] || overWater[Math.min(n - 1, s + 1)]) return; // leave rivers under bridges alone
      const rh = lerp(prof[s], prof[Math.min(n - 1, s + 1)], t - s);
      if (this.waterLevel[i] > rh) return;
      this.h[i] = lerp(this.h[i], rh, smooth(halfW + fall, halfW + 0.5, d));
      this.mask[i * 4] = Math.max(this.mask[i * 4], 255 * smooth(halfW + 1, halfW - 1.2, d));
      this.mask[i * 4 + 3] = Math.max(this.mask[i * 4 + 3], 255 * smooth(halfW + 3, halfW, d));
    });
    return road;
  }

  // ---------- control map (Terrain3D encoding) ----------
  //   base<<27 | overlay<<22 | blend<<14 | angle<<10 | scale<<7 | hole<<2 | nav<<1 | auto
  _buildControl() {
    const R = W.res, h = this.h, m = this.mask, c = this.control, det = this.noise.detail, MR = this.MR, mb = this.macroB;
    const enc = (base, over, blend, angle) => ((base & 31) << 27 | (over & 31) << 22 | (Math.round(Math.min(1, Math.max(0, blend)) * 255) & 255) << 14 | (angle & 15) << 10) >>> 0;
    const w = new Float32Array(NB);
    const ROCK_FOR = [TEX.ROCK, TEX.ROCK, TEX.REDROCK, TEX.ROCK, TEX.ROCK, TEX.ASH];
    for (let gz = 1; gz < R - 1; gz++) {
      const mr = Math.min(MR - 1, (gz * MR / R) | 0);
      for (let gx = 1; gx < R - 1; gx++) {
        const i = gz * R + gx;
        const hx = h[i + 1] - h[i - 1], hz = h[i + R] - h[i - R];
        const ny = 2 * W.cell / Math.hypot(hx, 2 * W.cell, hz);
        const y = h[i];
        const x = this.toWorld(gx), z = this.toWorld(gz);
        const nz = det.GetNoise(x * 2.3, z * 2.3);
        const ang = Math.abs(Math.floor(nz * 97)) % 16;
        const mi = (mr * MR + Math.min(MR - 1, (gx * MR / R) | 0)) * NB;
        let bi = 0; for (let k = 0; k < NB; k++) { w[k] = mb[mi + k]; if (w[k] > w[bi]) bi = k; }
        let ground, over, blend;
        switch (bi) {
          case BIOME.COAST: ground = TEX.GRASS; over = TEX.SAND; blend = smooth(0.2, 0.9, nz * 0.5 + 0.3); break;
          case BIOME.VALLEY: ground = TEX.GRASS; over = TEX.MOSS; blend = Math.max(0, nz * 0.9); break;
          case BIOME.DESERT: ground = TEX.SAND; over = TEX.DRYGRASS; blend = smooth(-0.2, 0.5, nz); break;
          case BIOME.FOREST: ground = TEX.MOSS; over = TEX.FOREST; blend = smooth(-0.15, 0.45, nz); break;
          case BIOME.ALPINE: ground = TEX.GRASS; over = TEX.ROCK; blend = smooth(140, 240, y + nz * 30); break;
          default: ground = TEX.ASH; over = TEX.DIRT; blend = Math.max(0, nz * 0.7); break;
        }
        if (bi === BIOME.DESERT && w[BIOME.VALLEY] + w[BIOME.COAST] > 60) { over = TEX.DRYGRASS; blend = 0.7; }
        let base = ground;
        if (y > 245 + nz * 35) { base = TEX.SNOW; over = TEX.ROCK; blend = smooth(0.85, 0.6, ny); }
        if (y < 3.4 + nz * 1.6) { base = bi === BIOME.ASH ? TEX.ASH : TEX.SAND; over = TEX.PEBBLE; blend = bi === BIOME.ASH ? 0.4 : Math.max(0, -nz); }
        const rock = ROCK_FOR[bi];
        if (ny < 0.8 && base !== TEX.SNOW) { over = base; base = rock; blend = smooth(0.62, 0.8, ny); }
        const road = m[i * 4] / 255, wet = m[i * 4 + 1] / 255, town = m[i * 4 + 2] / 255;
        if (wet > 0.35 && ny > 0.7) { base = bi === BIOME.DESERT ? TEX.SAND : (wet > 0.8 ? TEX.PEBBLE : TEX.MOSS); over = bi === BIOME.ASH ? TEX.ASH : TEX.SAND; blend = 0.45 - nz * 0.4; }
        if (town > 0.3) { over = TEX.DIRT; blend = Math.min(0.8, Math.max(0, town * 0.3 + nz * 0.45 - 0.12)); }
        if (road > 0.15) { base = bi === BIOME.DESERT ? TEX.SAND : TEX.DIRT; over = TEX.PEBBLE; blend = 0.2 + nz * 0.25; }
        if (road > 0.15 && town > 0.3 && bi !== BIOME.DESERT) { base = TEX.COBBLE; over = TEX.DIRT; blend = Math.max(0, 0.6 - road) * 0.8; }
        c[i] = enc(base, over, blend, ang);
      }
    }
    for (const t of this.towns) {
      const pr = t.kind === 'hamlet' ? 0 : Math.min(24, 10 + t.r * 0.07) + 5; // matches towns.js plaza
      if (!pr) continue;
      this._box(t.x, t.z, pr + 10, (i, x, z) => {
        const d = Math.hypot(x - t.x, z - t.z) + det.GetNoise(x * 3, z * 3) * 6;
        if (d < pr) c[i] = enc(TEX.COBBLE, TEX.DIRT, Math.max(0, (d - pr * 0.7) / (pr * 0.3)), 0);
      });
    }
  }
}
