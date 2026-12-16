// Base terrain synthesis (FastNoiseLite, github.com/Auburn/FastNoiseLite).
// Pure functions so the same code runs inside Web Workers (row bands) or on the main thread.
import FastNoiseLite from '../gen/FastNoiseLite.js';
import { WORLD, BIOMES, SITES } from './layout.js';

const NT = FastNoiseLite.NoiseType, FT = FastNoiseLite.FractalType;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

export function makeNoise(seed) {
  const mk = (s, type, fractal, oct, freq) => { const n = new FastNoiseLite(seed + s); n.SetNoiseType(type); n.SetFractalType(fractal); n.SetFractalOctaves(oct); n.SetFrequency(freq); return n; };
  const warp = new FastNoiseLite(seed + 11);
  warp.SetDomainWarpType(FastNoiseLite.DomainWarpType.OpenSimplex2); warp.SetDomainWarpAmp(260); warp.SetFrequency(0.0007);
  warp.SetFractalType(FT.DomainWarpProgressive); warp.SetFractalOctaves(2);
  const cell = mk(9, NT.Cellular, FT.None, 1, 0.006); cell.SetCellularReturnType(FastNoiseLite.CellularReturnType.Distance2Sub);
  return {
    warp,
    coast: mk(1, NT.OpenSimplex2, FT.FBm, 4, 0.0011),
    hills: mk(2, NT.OpenSimplex2, FT.FBm, 5, 0.0024),
    ridge: mk(3, NT.OpenSimplex2, FT.Ridged, 5, 0.0016),
    valley: mk(4, NT.OpenSimplex2, FT.FBm, 3, 0.0009),
    mesa: mk(5, NT.OpenSimplex2S, FT.FBm, 4, 0.0021),
    dunes: mk(6, NT.OpenSimplex2, FT.FBm, 2, 0.006),
    lava: mk(7, NT.Cellular, FT.FBm, 3, 0.004),
    detail: mk(8, NT.OpenSimplex2, FT.FBm, 3, 0.035),
    cell,
  };
}

const NB = BIOMES.length;
// Returns macro height; writes normalised biome weights into wOut (Float32Array(NB))
export function macroHeight(N, x, z, wOut) {
  const v = { x, y: z };
  N.warp.DomainWarp(v);
  const wx = v.x, wz = v.y;
  // --- island mask with bays and headlands
  const ang = Math.atan2(wz, wx);
  const radius = 1900 + N.coast.GetNoise(Math.cos(ang) * 400, Math.sin(ang) * 400) * 260;
  const d = Math.hypot(wx, wz * 1.02);
  const land = smooth(radius + 80, radius - 120, d);
  // --- soft Voronoi biome weights
  let dmin = 1e9;
  for (let k = 0; k < NB; k++) { const b = BIOMES[k]; const dd = Math.hypot(wx - b.x, wz - b.z); wOut[k] = dd; if (dd < dmin) dmin = dd; }
  let sw = 0;
  for (let k = 0; k < NB; k++) { const w = Math.exp(-(wOut[k] - dmin) / 110); wOut[k] = w; sw += w; }
  for (let k = 0; k < NB; k++) wOut[k] /= sw;
  // --- shared features
  const hills = N.hills.GetNoise(x, z);                      // [-1,1]
  const vn = N.valley.GetNoise(x, z);
  const valleyCarve = Math.pow(1 - Math.min(1, Math.abs(vn) * 2.2), 3); // long river valleys
  let h = 0;
  // COAST: low dunes and grassy bluffs
  if (wOut[0] > 0.002) h += wOut[0] * (6 + hills * 9 + N.dunes.GetNoise(x, z) * 2.5 - valleyCarve * 5);
  // VALLEY: rolling farmland with broad river valleys
  if (wOut[1] > 0.002) h += wOut[1] * (26 + hills * 22 - valleyCarve * 18);
  // DESERT: terraced mesas cut by canyons
  if (wOut[2] > 0.002) {
    const m = N.mesa.GetNoise(x, z) * 0.5 + 0.5;
    const raw = 20 + m * 120;
    const step = 22, k = Math.floor(raw / step), f = raw / step - k;
    const terr = (k + smooth(0.72, 0.95, f)) * step;      // flat tops, steep risers
    const canyon = Math.pow(1 - Math.min(1, Math.abs(vn) * 3.0), 4) * 55;
    h += wOut[2] * (terr - canyon + N.dunes.GetNoise(x * 0.5, z * 0.5) * 3);
  }
  // FOREST: hilly, deeper valleys
  if (wOut[3] > 0.002) h += wOut[3] * (55 + hills * 45 - valleyCarve * 30);
  // ALPINE: ridged peaks
  if (wOut[4] > 0.002) {
    const r = N.ridge.GetNoise(x, z) * 0.5 + 0.5;
    h += wOut[4] * (80 + Math.pow(r, 1.35) * 230 + r * hills * 40 + hills * 22 - valleyCarve * 40);
  }
  // ASH: broken basalt plains around a volcano
  if (wOut[5] > 0.002) {
    const lv = N.lava.GetNoise(x, z);
    const V = SITES.volcano, dv = Math.hypot(x - V.x, z - V.z);
    const cone = smooth(V.r, 0, dv);
    const crater = smooth(70, 30, dv) * 70;
    h += wOut[5] * (30 + lv * 10 + hills * 14 + Math.pow(cone, 1.6) * V.top - crater);
  }
  // inland floor rises away from the coast, so valleys stay above the sea and always drain outward
  const coastDist = radius - d;
  const swell = N.hills.GetNoise(x * 0.45 + 977, z * 0.45 - 311);   // gentle plains relief -> meandering streams
  const floor = 1.2 + Math.min(14, Math.max(0, coastDist) * 0.012) + hills * 1.5 + swell * 6 * smooth(0, 350, coastDist);
  const kk = 8, hh = Math.max(0, kk - Math.abs(h - floor)) / kk;
  h = Math.max(h, floor) + hh * hh * kk * 0.25;            // smooth max (no creases)
  // land / sea floor
  const sea = -26 + hills * 6;
  return lerp(sea, h, land);
}

// Compute a band of macro rows. Returns { h: Float32Array, b: Uint8Array (NB weights per cell, 0..255) }
export function macroBand(seed, MR, row0, row1) {
  const N = makeNoise(seed);
  const cellM = WORLD.size / MR;
  const rows = row1 - row0;
  const h = new Float32Array(rows * MR), b = new Uint8Array(rows * MR * NB);
  const w = new Float32Array(NB);
  for (let r = 0; r < rows; r++) {
    const z = (row0 + r) * cellM - WORLD.half;
    for (let c = 0; c < MR; c++) {
      const x = c * cellM - WORLD.half;
      const i = r * MR + c;
      h[i] = macroHeight(N, x, z, w);
      for (let k = 0; k < NB; k++) b[i * NB + k] = Math.round(w[k] * 255);
    }
  }
  return { h, b };
}

// Upsample (bicubic Catmull-Rom) the macro field to full resolution and add fine detail.
export function detailBand(seed, macro, MR, R, row0, row1) {
  const N = makeNoise(seed);
  const cellF = WORLD.size / R, ratio = MR / R;
  const rows = row1 - row0;
  const out = new Float32Array(rows * R);
  const H = (c, r) => macro[Math.min(MR - 1, Math.max(0, r)) * MR + Math.min(MR - 1, Math.max(0, c))];
  const cr = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  for (let r = 0; r < rows; r++) {
    const gz = row0 + r, z = gz * cellF - WORLD.half;
    const mz = gz * ratio, iz = Math.floor(mz), fz = mz - iz;
    for (let c = 0; c < R; c++) {
      const x = c * cellF - WORLD.half;
      const mx = c * ratio, ix = Math.floor(mx), fx = mx - ix;
      const rowv = (rr) => cr(H(ix - 1, rr), H(ix, rr), H(ix + 1, rr), H(ix + 2, rr), fx);
      let y = cr(rowv(iz - 1), rowv(iz), rowv(iz + 1), rowv(iz + 2), fz);
      // fine detail, stronger on high/rough ground, none under the sea
      const amp = y > 2 ? 0.6 + Math.min(1.4, y / 150) : 0.3;
      y += N.detail.GetNoise(x, z) * amp;
      out[r * R + c] = y;
    }
  }
  return out;
}

// Droplet hydraulic erosion on the macro grid (after Hans Theobald Beyer, "Implementation of a method for
// hydraulic erosion", 2015). Carves gullies and talus fans into mountains so they stop reading as cones.
// Deterministic (seeded) so every client in a multiplayer session gets the same world.
export function erodeMacro(H, MR, cellM, seed, { droplets = MR * MR * 0.45, maxLife = 30, minHeight = 3 } = {}) {
  let s = (seed * 2654435761) >>> 0;
  const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const inv = 1 / cellM;
  for (let i = 0; i < H.length; i++) H[i] *= inv;          // work in cell units (slope is dimensionless)
  const inertia = 0.06, capF = 5, minCap = 0.01, dep = 0.3, ero = 0.35, evap = 0.025, grav = 4;
  // radius-2 brush
  const BR = [], BW = [];
  let bsum = 0;
  for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) { const d = Math.hypot(dx, dz); if (d <= 2) { BR.push([dx, dz]); BW.push(2 - d + 0.1); bsum += 2 - d + 0.1; } }
  for (let k = 0; k < BW.length; k++) BW[k] /= bsum;
  const minH = minHeight * inv;
  const hg = (x, z, out) => { // height + gradient, bilinear
    const ix = x | 0, iz = z | 0, fx = x - ix, fz = z - iz, i = iz * MR + ix;
    const a = H[i], b = H[i + 1], c = H[i + MR], d = H[i + MR + 1];
    out[0] = (b - a) * (1 - fz) + (d - c) * fz; out[1] = (c - a) * (1 - fx) + (d - b) * fx;
    return a * (1 - fx) * (1 - fz) + b * fx * (1 - fz) + c * (1 - fx) * fz + d * fx * fz;
  };
  const g = [0, 0];
  for (let n = 0; n < droplets; n++) {
    let x = 2 + rnd() * (MR - 5), z = 2 + rnd() * (MR - 5);
    if (H[(z | 0) * MR + (x | 0)] < minH) continue;
    let dx = 0, dz = 0, speed = 1, water = 1, sed = 0;
    for (let life = 0; life < maxLife; life++) {
      const ix = x | 0, iz = z | 0, fx = x - ix, fz = z - iz, ci = iz * MR + ix;
      const h0 = hg(x, z, g);
      dx = dx * inertia - g[0] * (1 - inertia); dz = dz * inertia - g[1] * (1 - inertia);
      const l = Math.hypot(dx, dz); if (l < 1e-6) break;
      dx /= l; dz /= l; x += dx; z += dz;
      if (x < 2 || z < 2 || x >= MR - 3 || z >= MR - 3) break;
      const h1 = hg(x, z, g), dh = h1 - h0;
      if (h1 < minH * 0.3) { // reached the sea: drop what it carries
        if (sed > 0) { const d = Math.min(sed, 0.5); H[ci] += d * (1 - fx) * (1 - fz); H[ci + 1] += d * fx * (1 - fz); H[ci + MR] += d * (1 - fx) * fz; H[ci + MR + 1] += d * fx * fz; }
        break;
      }
      const cap = Math.max(-dh * speed * water * capF, minCap);
      if (sed > cap || dh > 0) {
        const d = dh > 0 ? Math.min(dh, sed) : (sed - cap) * dep;
        sed -= d;
        H[ci] += d * (1 - fx) * (1 - fz); H[ci + 1] += d * fx * (1 - fz); H[ci + MR] += d * (1 - fx) * fz; H[ci + MR + 1] += d * fx * fz;
      } else {
        const e = Math.min((cap - sed) * ero, -dh);
        for (let k = 0; k < BR.length; k++) {
          const j = ci + BR[k][1] * MR + BR[k][0];
          const take = Math.min(H[j] - (H[j] < 0 ? H[j] : 0), e * BW[k]);
          H[j] -= take; sed += take;
        }
      }
      speed = Math.sqrt(Math.max(0, speed * speed - dh * grav));
      water *= 1 - evap;
    }
  }
  for (let i = 0; i < H.length; i++) H[i] *= cellM;
}
